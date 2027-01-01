/**
 * 局域网分享（电脑 / 手机共用）。
 *
 * 按「双方都要动手」设计，类似互传：
 *   - 分享方点「发起分享」才起临时 HTTP 服务，并**只在这时**在固定 UDP 端口上应答搜索。
 *   - 想接收的一端点「搜索附近」才发一次探测；有设备在分享才会应答。
 *     没人在分享就是「没有发现」，平时不广播、不轮询、不占端口。
 *
 * 分享文件仍然只服务 `GET /<token>`：token 128 位随机、15 分钟过期、最多下载 5 次。
 * 收到候选后必须由用户点「导入」才会去拉文件；下载地址由**对方地址 + 校验过的
 * port/token** 拼出来，不采信对方自报的 URL。
 *
 * 只用 Node 内置模块（dgram / http / os / crypto），不引入 Bonjour / mDNS 依赖。
 */
import { createServer } from 'node:http'
import { createSocket } from 'node:dgram'
import { randomBytes, randomUUID } from 'node:crypto'
import { hostname, networkInterfaces } from 'node:os'

/** PC 和手机必须用同一个端口。 */
export const DISCOVERY_PORT = 39876
/** 一次搜索收集应答的时长。 */
export const DISCOVERY_WINDOW_MS = 1500
/** 分享出来的链接多久失效。 */
export const SHARE_TTL_MS = 15 * 60_000
/** 同一条链接最多被下载几次，超了就自动关端口。 */
export const SHARE_MAX_HITS = 5
/** 一条分享最多被几台设备同时看到（只是界面上限）。 */
const MAX_NEARBY = 10
const MAX_SHARE_BYTES = 2 * 1024 * 1024
const MAX_PACKET_BYTES = 2048
const TOKEN_RE = /^[0-9a-f]{32}$/
const PLATFORMS = new Set(['desktop', 'dsh-go'])
/** 探测包与应答包的标记。 */
const PROBE = 'lq-probe'
const AD = 'lq-share'
const STOPPED = 'lq-share-stopped'

/** 正在分享的临时监听（每个 close 一个）。 */
export const shareLives = new Set()
/** instance → 分享信息。 */
const shareInfos = new Map()
/** instance → 收到的候选（含地址，只在内存里）。 */
const received = new Map()
/** 谁在等这些候选：搜索时把结果推给它们。 */
const listeners = new Set()

let searchGeneration = 0
let lastSearchAt = 0
let lastSearchError = ''
let responderStatus = { available: false, error: '' }

export function ipToInt(address) {
  const parts = String(address).split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
  return (((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0)
}

function intToIp(value) {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join('.')
}

/** 本机的局域网 IPv4（优先 192.168 / 10. / 172.16-31 这种私有段）。 */
export function lanAddress() {
  const candidates = []
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const item of list ?? []) {
      if (item.family !== 'IPv4' || item.internal) continue
      const address = item.address
      const priv = /^192\.168\./.test(address) || /^10\./.test(address) || /^172\.(1[6-9]|2\d|3[01])\./.test(address)
      candidates.push({ address, name, priv })
    }
  }
  candidates.sort((a, b) => Number(b.priv) - Number(a.priv))
  return candidates
}

/** 需要广播到的 IPv4 地址：有限广播 + 各网卡的子网广播。 */
export function broadcastTargets() {
  const out = new Set(['255.255.255.255'])
  for (const list of Object.values(networkInterfaces())) {
    for (const item of list ?? []) {
      if (item.family !== 'IPv4' || item.internal) continue
      const address = ipToInt(item.address)
      const mask = ipToInt(item.netmask)
      if (address === null || mask === null || mask === 0) continue
      out.add(intToIp(((address & mask) | (~mask >>> 0)) >>> 0))
    }
  }
  return [...out]
}

export function defaultDevice(platform = 'desktop') {
  const raw = String(hostname() || '').trim()
  if (raw !== '' && raw !== 'localhost' && raw !== '(none)') return raw.slice(0, 40)
  return platform === 'dsh-go' ? 'DSH Go 手机' : 'DSH'
}

/* ---------- 分享服务 ---------- */

/**
 * 一条分享 = 一个只服务这一个文件的临时监听。
 * @param {string} token 32 位十六进制
 * @param {string} body 文件内容
 * @param {string} name 下载文件名
 * @param {{ttlMs?: number, maxHits?: number, onClose?: Function}} [options]
 */
export function startShareServer(token, body, name, options = {}) {
  const ttlMs = Number.isFinite(options.ttlMs) ? options.ttlMs : SHARE_TTL_MS
  const maxHits = Number.isFinite(options.maxHits) ? options.maxHits : SHARE_MAX_HITS
  const onClose = typeof options.onClose === 'function' ? options.onClose : undefined
  return new Promise((resolve, reject) => {
    let hits = 0
    let closed = false
    const server = createServer((req, res) => {
      const pathname = (() => {
        try {
          return new URL(String(req.url), 'http://localhost').pathname
        } catch {
          return ''
        }
      })()
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.statusCode = 405
        res.end()
        return
      }
      if (pathname !== `/${token}`) {
        res.statusCode = 404
        res.setHeader('content-type', 'text/plain; charset=utf-8')
        res.end('not found')
        return
      }
      if (closed) {
        res.statusCode = 410
        res.setHeader('content-type', 'text/plain; charset=utf-8')
        res.end('这条分享链接已用完，重新发起分享再试')
        return
      }
      hits += 1
      res.statusCode = 200
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.setHeader('content-disposition', `attachment; filename="${name}"`)
      res.setHeader('cache-control', 'no-store')
      res.end(req.method === 'HEAD' ? undefined : body)
      if (hits >= maxHits) setTimeout(close, 100)
    })

    const close = () => {
      if (closed) return
      closed = true
      clearTimeout(timer)
      shareLives.delete(close)
      try {
        server.close()
      } catch {
        /* 已经关了 */
      }
      if (onClose !== undefined) {
        try {
          onClose()
        } catch {
          /* 清理失败不能影响关闭端口 */
        }
      }
    }
    const timer = setTimeout(close, ttlMs)
    timer.unref?.()
    shareLives.add(close)

    server.on('error', (error) => {
      close()
      reject(error)
    })
    // 绑 0.0.0.0：本机所有网卡都能访问，别的设备才连得进来。
    server.listen(0, '0.0.0.0', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      const urls = lanAddress().map((c) => `http://${c.address}:${port}/${token}`)
      if (urls.length === 0) urls.push(`http://127.0.0.1:${port}/${token}`)
      resolve({ port, urls, close, isClosed: () => closed, hitsOf: () => hits })
    })
  })
}

/**
 * 在固定 UDP 端口上应答探测包。只有本机正在分享时才需要它。
 * 端口被占用（另一个进程也在分享）或网络策略不允许时返回 undefined，
 * 调用方继续用 HTTP 链接分享即可，不要因此报错。
 */
export function startResponder() {
  return new Promise((resolve) => {
    const socket = createSocket({ type: 'udp4', reuseAddr: true })
    let settled = false
    const done = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    socket.once('error', (error) => {
      responderStatus = { available: false, error: String(error?.code ?? error?.message ?? error).slice(0, 80) }
      try {
        socket.close()
      } catch {
        /* ignore */
      }
      done(undefined)
    })
    socket.on('message', (message, rinfo) => {
      const probe = parsePacket(message)
      if (probe === undefined || probe.t !== PROBE) return
      if (typeof probe.nonce !== 'string' || probe.nonce === '' || probe.nonce.length > 64) return
      const ads = [...shareInfos.values()].filter((info) => info.expiresAt > Date.now())
      for (const info of ads) {
        const reply = {
          t: AD,
          v: 1,
          nonce: probe.nonce,
          instance: info.instance,
          token: info.token,
          port: info.port,
          name: info.name,
          device: info.device,
          platform: info.platform,
          expiresAt: info.expiresAt,
        }
        const payload = Buffer.from(JSON.stringify(reply))
        if (payload.length > MAX_PACKET_BYTES) continue
        try {
          socket.send(payload, rinfo.port, rinfo.address, () => {})
        } catch {
          /* 单个包发不出去不影响别人 */
        }
      }
    })
    socket.bind({ address: '0.0.0.0', port: DISCOVERY_PORT, exclusive: false }, () => {
      try {
        socket.setBroadcast(true)
      } catch {
        /* ignore */
      }
      socket.unref?.()
      responderStatus = { available: true, error: '' }
      done({
        port: DISCOVERY_PORT,
        close: () => {
          try {
            socket.close()
          } catch {
            /* 已经关了 */
          }
          responderStatus = { available: false, error: '' }
        },
      })
    })
  })
}

function parsePacket(message) {
  const text = Buffer.isBuffer(message) ? message.toString('utf8') : String(message ?? '')
  if (text === '' || Buffer.byteLength(text) > MAX_PACKET_BYTES) return undefined
  let data
  try {
    data = JSON.parse(text)
  } catch {
    return undefined
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return undefined
  if (data.v !== 1) return undefined
  return data
}

/* ---------- 发起 / 停止分享 ---------- */

let responder = null

/** 确保本机有 UDP 应答（只在有分享时需要）。 */
async function ensureResponder() {
  if (responder !== null) return responder
  responder = await startResponder()
  return responder
}

function dropResponderIfIdle() {
  if (responder === null) return
  if (shareInfos.size > 0) return
  const current = responder
  responder = null
  try {
    current.close()
  } catch {
    /* ignore */
  }
}

/**
 * 发起一次分享：起临时 HTTP 服务，并让本机开始应答搜索。
 * @returns {Promise<{instance: string, token: string, port: number, urls: string[], device: string,
 *   platform: string, expiresAt: number, maxHits: number, discoverable: boolean, close: Function}>}
 */
export async function startShare({
  body,
  name = 'quota-accounts.json',
  platform = 'desktop',
  device,
  token = randomBytes(16).toString('hex'),
  ttlMs = SHARE_TTL_MS,
} = {}) {
  if (!TOKEN_RE.test(token)) throw new Error('分享 token 必须是 32 位十六进制')
  const expiresAt = Date.now() + ttlMs
  const instance = randomUUID()
  const info = {
    instance,
    token,
    port: 0,
    urls: [],
    name,
    device: String(device ?? defaultDevice(platform)).slice(0, 40),
    platform: PLATFORMS.has(platform) ? platform : 'desktop',
    expiresAt,
    maxHits: SHARE_MAX_HITS,
    close: () => {},
  }
  const live = await startShareServer(token, body, name, {
    ttlMs,
    onClose: () => {
      shareInfos.delete(instance)
      dropResponderIfIdle()
    },
  })
  info.port = live.port
  info.urls = live.urls
  info.close = live.close
  shareInfos.set(instance, info)
  // 应答端口起不来不影响链接分享，只是别人搜不到自动发现。
  const bound = await ensureResponder()
  info.discoverable = bound !== null && bound !== undefined
  return { ...info, urls: [...info.urls] }
}

/** 当前本机正在分享的条目（含链接，仅给本机界面用）。 */
export function activeShares() {
  return [...shareInfos.values()]
    .filter((info) => info.expiresAt > Date.now())
    .map(({ close: _close, ...info }) => ({ ...info, urls: [...info.urls] }))
}

export function stopShare(instance) {
  const info = shareInfos.get(String(instance ?? ''))
  if (info === undefined) return false
  info.close()
  shareInfos.delete(info.instance)
  dropResponderIfIdle()
  // 通知界面：附近列表/本机分享状态都变了。
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch {
      /* ignore */
    }
  }
  return true
}

export function closeAllShares() {
  for (const close of [...shareLives]) {
    try {
      close()
    } catch {
      /* ignore */
    }
  }
  shareInfos.clear()
  received.clear()
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch {
      /* ignore */
    }
  }
  if (responder !== null) {
    const current = responder
    responder = null
    try {
      current.close()
    } catch {
      /* ignore */
    }
  }
}

/* ---------- 搜索 ---------- */

/** 校验一条应答；返回清理后的候选或 null。 */
export function parseAdvertisement(value, now = Date.now()) {
  let data = value
  if (typeof value === 'string') {
    if (Buffer.byteLength(value) > MAX_PACKET_BYTES) return null
    try {
      data = JSON.parse(value)
    } catch {
      return null
    }
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null
  if (data.t !== AD && data.t !== 'local-quota-share') return null
  if (data.v !== 1) return null
  if (typeof data.instance !== 'string' || data.instance === '' || data.instance.length > 64) return null
  if (typeof data.token !== 'string' || !TOKEN_RE.test(data.token)) return null
  if (!Number.isInteger(data.port) || data.port < 1 || data.port > 65535) return null
  if (!Number.isFinite(data.expiresAt) || data.expiresAt <= now) return null
  const platform = PLATFORMS.has(data.platform) ? data.platform : 'desktop'
  return {
    instance: data.instance,
    token: data.token,
    port: data.port,
    expiresAt: Number(data.expiresAt),
    name: typeof data.name === 'string' ? data.name.slice(0, 80) : 'quota-accounts.json',
    device: typeof data.device === 'string' ? data.device.slice(0, 40) : '',
    platform,
  }
}

async function readLimited(response, maxBytes) {
  const length = Number(response.headers.get('content-length') ?? '')
  if (Number.isFinite(length) && length > maxBytes) {
    try {
      await response.body?.cancel?.()
    } catch {
      /* ignore */
    }
    throw new Error('文件太大')
  }
  const reader = response.body?.getReader?.()
  if (reader === undefined || reader === null) {
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength > maxBytes) throw new Error('文件太大')
    return new Uint8Array(buffer)
  }
  const chunks = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      try {
        await reader.cancel()
      } catch {
        /* ignore */
      }
      throw new Error('文件太大')
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.byteLength
  }
  return out
}

/**
 * 发一次探测并收集 `timeoutMs` 内的应答。
 * 只有用户点「搜索附近」才调用；平时不广播。
 */
export function search(options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs)
    ? Math.max(200, Number(options.timeoutMs))
    : DISCOVERY_WINDOW_MS
  const nonce = randomBytes(8).toString('hex')
  const generation = ++searchGeneration
  lastSearchAt = Date.now()
  lastSearchError = ''
  const found = new Map()
  const own = new Set([...shareInfos.keys()])
  const targets = Array.isArray(options.targets) ? options.targets : broadcastTargets()

  return new Promise((resolve) => {
    let settled = false
    let socket
    const finish = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        socket?.close()
      } catch {
        /* ignore */
      }
      if (error !== undefined) lastSearchError = String(error?.code ?? error?.message ?? error).slice(0, 80)
      if (generation !== searchGeneration) {
        // 有更新的搜索开始了，这次结果直接丢掉。
        resolve([...found.values()])
        return
      }
      received.clear()
      for (const hit of found.values()) received.set(hit.instance, hit)
      for (const listener of [...listeners]) {
        try {
          listener()
        } catch {
          /* ignore */
        }
      }
      resolve([...found.values()].sort((a, b) => a.expiresAt - b.expiresAt).slice(0, MAX_NEARBY))
    }
    const timer = setTimeout(finish, timeoutMs)
    timer.unref?.()
    try {
      socket = createSocket({ type: 'udp4' })
    } catch (error) {
      finish(error)
      return
    }
    socket.once('error', (error) => finish(error))
    socket.on('message', (message, rinfo) => {
      const packet = parsePacket(message)
      if (packet === undefined || packet.t !== AD || packet.nonce !== nonce) return
      const ad = parseAdvertisement(packet, Date.now())
      if (ad === null) return
      if (own.has(ad.instance)) return
      const address = String(rinfo?.address ?? '')
      if (ipToInt(address) === null || address === '0.0.0.0') return
      found.set(ad.instance, { ...ad, address })
    })
    socket.bind(0, () => {
      try {
        socket.setBroadcast(true)
      } catch {
        /* ignore */
      }
      const payload = Buffer.from(JSON.stringify({ t: PROBE, v: 1, nonce }))
      const send = () => {
        for (const target of targets) {
          for (const _ of [0, 1]) {
            try {
              socket.send(payload, DISCOVERY_PORT, target, () => {})
            } catch {
              /* 某些网卡不允许广播，跳过 */
            }
          }
        }
      }
      send()
      const again = setTimeout(send, Math.min(600, Math.floor(timeoutMs / 2)))
      again.unref?.()
    })
  })
}

/** 搜到的候选摘要（不暴露 token / 完整 URL）。 */
export function nearbyList() {
  const now = Date.now()
  return [...received.values()]
    .filter((row) => row.expiresAt > now)
    .slice(0, MAX_NEARBY)
    .map((row) => ({
      id: row.instance,
      device: row.device,
      address: row.address,
      name: row.name,
      platform: row.platform,
      expiresAt: row.expiresAt,
    }))
}

/** 按 id 拉取对方的分享文件（只在用户点「导入」时调用）。 */
export async function fetchShare(id, options = {}) {
  const record = received.get(String(id ?? ''))
  if (record === undefined || record.expiresAt <= Date.now()) throw new Error('附近没有这个分享')
  if (ipToInt(record.address) === null || !TOKEN_RE.test(record.token)) throw new Error('分享地址无效')
  const url = `http://${record.address}:${record.port}/${record.token}`
  const deadline = AbortSignal.timeout(10_000)
  const signal = options.signal === undefined ? deadline : AbortSignal.any([options.signal, deadline])
  let response
  try {
    response = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal,
      headers: { accept: 'application/json' },
    })
  } catch {
    throw new Error('连接失败')
  }
  if (response.status !== 200) {
    try {
      await response.body?.cancel?.()
    } catch {
      /* ignore */
    }
    throw new Error(`HTTP ${response.status}`)
  }
  const bytes = await readLimited(response, MAX_SHARE_BYTES)
  let parsed
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new Error('不是合法的 JSON')
  }
  const rows = Array.isArray(parsed) ? parsed : parsed?.accounts
  if (!Array.isArray(rows)) throw new Error('不像是导出包（缺 accounts）')
  return { pack: Array.isArray(parsed) ? { accounts: parsed } : parsed, bytes: bytes.byteLength }
}

/** 分享/候选变化时通知界面（手机面板靠它自动重画）。 */
export function onChange(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 局域网状态：UDP 是否可用、上次搜索时间/错误。 */
export function status() {
  return {
    available: responder !== null || responderStatus.available,
    sharing: shareInfos.size,
    nearby: received.size,
    lastSearchAt,
    error: lastSearchError === '' ? responderStatus.error : lastSearchError,
  }
}

/** 插件进程内共用一份发现状态（电脑和手机两半都指向它）。 */
export function discovery() {
  return { status, nearbyList, fetchShare, onChange, search, start: async () => (await ensureResponder()) !== null }
}
