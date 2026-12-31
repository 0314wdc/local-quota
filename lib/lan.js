/**
 * 局域网分享：临时 HTTP 文件服务 + 「点一下才搜索」的 UDP 发现。
 *
 * 交互按「双方都在场」设计（类似互传）：
 *   - 分享方点「分享」后才起 HTTP 服务和 UDP 应答；停止分享就都关掉，平时不占端口、不发广播。
 *   - 需要的一端点「搜索」，才向局域网发一次探测包；有分享的设备才会应答。
 *     没有回应就是「没有发现」，不会一直轮询或广播。
 *
 * 发现协议（UDP，默认端口 39876）：
 *   探测  { t:'lq-discover', v:1, nonce }
 *   应答  { t:'lq-share', v:1, nonce, instance, token, port, expiresAt, name, platform, device, count }
 *
 * 安全边界：
 *   - 下载地址由**收到的 UDP 源地址** + 应答里的 port/token 组成，不采信应答里自报的 URL/主机名；
 *   - token 32 位 hex、port 只有 1–65535 的整数、expiresAt 必须是未来时间；
 *   - 探测结果只存在内存里，浏览器只拿 instance id，真正下载由主机按 id 去取；
 *   - 分享仍然沿用原有的「15 分钟 / 最多 5 次下载 / 随机 token」。
 *
 * 只用 Node 内置模块，手机（dsh-go 是 Node 运行时）也能跑。
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'

/** 发现用的固定 UDP 端口；PC 和手机必须一致。 */
export const LAN_PORT = 39876
/** 一次搜索等多久收集应答。 */
export const DISCOVER_MS = 1500
/** 分享默认 15 分钟失效。 */
export const SHARE_TTL_MS = 15 * 60_000
/** 同一条链接最多下载 5 次。 */
export const SHARE_MAX_HITS = 5
/** 探测/应答包的上限，超过直接丢，避免被塞大包。 */
const MAX_PACKET = 2048

const TOKEN_RE = /^[0-9a-f]{32}$/

/** 本机的局域网 IPv4 网卡（含广播地址），私有段排前面。 */
export function lanAddresses() {
  const out = []
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const item of list ?? []) {
      if (item.family !== 'IPv4' || item.internal) continue
      const address = item.address
      const priv = /^192\.168\./.test(address) || /^10\./.test(address) || /^172\.(1[6-9]|2\d|3[01])\./.test(address)
      const broadcast = subnetBroadcast(address, item.netmask)
      out.push({ address, netmask: item.netmask, broadcast, name, priv })
    }
  }
  out.sort((a, b) => Number(b.priv) - Number(a.priv))
  return out
}

/**
 * 算子网广播地址；网段不合法（比如 /0 或者拿到个空掩码）时返回 undefined。
 * 只支持 IPv4。
 */
export function subnetBroadcast(address, netmask) {
  const ip = parseIpv4(address)
  const mask = parseIpv4(netmask)
  if (ip === undefined || mask === undefined) return undefined
  // /0 这类掩码不是真实网卡配置；算出来是全局广播，没有意义。
  if (mask === 0) return undefined
  const value = ((ip | (~mask >>> 0)) >>> 0)
  return [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ].join('.')
}

function parseIpv4(text) {
  const parts = String(text ?? '').split('.')
  if (parts.length !== 4) return undefined
  let value = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return undefined
    const n = Number(part)
    if (n > 255) return undefined
    value = (value << 8) | n
  }
  return value >>> 0
}

/** 一次搜索要发给哪些地址：各网卡子网广播 + 255.255.255.255。 */
export function broadcastTargets(addresses = lanAddresses()) {
  const targets = new Set()
  for (const item of addresses) {
    if (item.broadcast !== undefined) targets.add(item.broadcast)
  }
  targets.add('255.255.255.255')
  return [...targets]
}

function parseJsonPacket(buffer) {
  if (buffer.length === 0 || buffer.length > MAX_PACKET) return undefined
  let parsed
  try {
    parsed = JSON.parse(buffer.toString('utf8'))
  } catch {
    return undefined
  }
  if (parsed === null || typeof parsed !== 'object') return undefined
  if (parsed.v !== 1) return undefined
  return parsed
}

/** 校验一条应答；不合法返回 undefined。 */
export function parseShareReply(packet, fromAddress) {
  if (packet === undefined || packet === null || typeof packet !== 'object') return undefined
  if (packet.t !== 'lq-share' || packet.v !== 1) return undefined
  if (typeof packet.nonce !== 'string' || packet.nonce === '' || packet.nonce.length > 64) return undefined
  if (typeof packet.instance !== 'string' || packet.instance === '' || packet.instance.length > 64) return undefined
  if (typeof packet.token !== 'string' || !TOKEN_RE.test(packet.token)) return undefined
  if (!Number.isInteger(packet.port) || packet.port < 1 || packet.port > 65535) return undefined
  if (!Number.isFinite(packet.expiresAt) || packet.expiresAt <= Date.now()) return undefined
  const address = typeof fromAddress === 'string' ? fromAddress : ''
  if (parseIpv4(address) === undefined) return undefined
  return {
    instance: packet.instance,
    // 地址只取 UDP 源，端口/路径只取校验过的字段。
    url: `http://${address}:${packet.port}/${packet.token}`,
    address,
    port: packet.port,
    token: packet.token,
    expiresAt: Number(packet.expiresAt),
    name: typeof packet.name === 'string' ? packet.name.slice(0, 80) : '',
    platform: packet.platform === 'dsh-go' ? 'dsh-go' : 'desktop',
    device: typeof packet.device === 'string' ? packet.device.slice(0, 60) : '',
    count: Number.isInteger(packet.count) && packet.count >= 0 ? packet.count : 0,
  }
}

/**
 * 起一个只服务单个文件的临时 HTTP 监听（绑 0.0.0.0，任何网卡都能访问）。
 * @returns {Promise<{token, port, expiresAt, urls, close, hits}>}
 */
export function startShareServer(options = {}) {
  const token = options.token ?? randomBytes(16).toString('hex')
  if (!TOKEN_RE.test(token)) throw new Error('分享 token 必须是 32 位十六进制')
  const body = String(options.body ?? '')
  const name = String(options.name ?? 'quota-accounts.json')
  const ttl = Number.isFinite(options.ttlMs) ? Number(options.ttlMs) : SHARE_TTL_MS
  const maxHits = Number.isFinite(options.maxHits) ? Number(options.maxHits) : SHARE_MAX_HITS
  const expiresAt = Date.now() + ttl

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
      try {
        server.close()
      } catch {
        /* 已经关了 */
      }
    }
    const timer = setTimeout(close, ttl)
    timer.unref?.()

    server.on('error', (error) => {
      close()
      reject(error)
    })
    server.listen(0, '0.0.0.0', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      const urls = lanAddresses().map((item) => `http://${item.address}:${port}/${token}`)
      if (urls.length === 0) urls.push(`http://127.0.0.1:${port}/${token}`)
      resolve({ token, port, expiresAt, urls, close, hitsOf: () => hits, isClosed: () => closed })
    })
  })
}

/**
 * 分享期间在固定端口上应答探测。
 *
 * 只在这个设备「正在分享」时存在；端口被占用（比如另一个实例已经在分享）时返回
 * `undefined`，调用方继续用 HTTP 链接分享即可，不要因此让面板报错。
 */
export function startResponder(getShare) {
  return new Promise((resolve) => {
    const socket = createSocket({ type: 'udp4', reuseAddr: true })
    const done = (value) => resolve(value)
    socket.once('error', () => {
      try {
        socket.close()
      } catch {
        /* ignore */
      }
      done(undefined)
    })
    socket.bind(LAN_PORT, () => {
      socket.setBroadcast(true)
      socket.on('message', (buffer, rinfo) => {
        const packet = parseJsonPacket(buffer)
        if (packet === undefined || packet.t !== 'lq-discover') return
        if (typeof packet.nonce !== 'string' || packet.nonce.length > 64) return
        const share = getShare()
        if (share === undefined || share === null) return
        const reply = {
          t: 'lq-share',
          v: 1,
          nonce: packet.nonce,
          instance: share.instance,
          token: share.token,
          port: share.port,
          expiresAt: share.expiresAt,
          name: share.name,
          platform: share.platform,
          device: share.device,
          count: share.count,
        }
        const payload = Buffer.from(JSON.stringify(reply))
        try {
          socket.send(payload, rinfo.port, rinfo.address, () => {})
        } catch {
          /* 单个包发不出去不影响别人 */
        }
      })
      done({
        port: LAN_PORT,
        close: () => {
          try {
            socket.close()
          } catch {
            /* 已经关了 */
          }
        },
      })
    })
  })
}

/**
 * 搜索正在分享的设备：发一次探测，收集 `timeoutMs` 内的应答。
 * @returns {Promise<Array>} 已去重、按到期时间排序的分享列表
 */
export function discoverShares(options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? Math.max(200, Number(options.timeoutMs)) : DISCOVER_MS
  const nonce = randomBytes(8).toString('hex')
  const found = new Map()
  const targets = options.targets ?? broadcastTargets()

  return new Promise((resolve) => {
    const socket = createSocket({ type: 'udp4' })
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        socket.close()
      } catch {
        /* 已经关了 */
      }
      const list = [...found.values()].sort((a, b) => a.expiresAt - b.expiresAt)
      resolve(list)
    }
    const timer = setTimeout(finish, timeoutMs)
    timer.unref?.()

    socket.on('message', (buffer, rinfo) => {
      const packet = parseJsonPacket(buffer)
      if (packet === undefined || packet.nonce !== nonce) return
      const hit = parseShareReply(packet, rinfo.address)
      if (hit === undefined) return
      if (options.excludeInstance !== undefined && hit.instance === options.excludeInstance) return
      found.set(`${hit.instance}@${hit.address}`, hit)
    })
    socket.once('error', finish)
    socket.bind(0, () => {
      // 广播本身不保证送达；每个目标发两次，减少丢包造成的「搜不到」。
      const payload = Buffer.from(JSON.stringify({ t: 'lq-discover', v: 1, nonce }))
      const send = () => {
        for (const target of targets) {
          for (const _ of [0, 1]) {
            try {
              socket.send(payload, LAN_PORT, target, () => {})
            } catch {
              /* 某些网卡不允许广播，跳过 */
            }
          }
        }
      }
      try {
        socket.setBroadcast(true)
      } catch {
        /* ignore */
      }
      send()
      setTimeout(send, Math.min(600, Math.floor(timeoutMs / 2))).unref?.()
    })
  })
}

/** 给界面看的设备名：主机名即可，不暴露用户名。 */
export function localDeviceName(hostname) {
  return String(hostname ?? 'device').split('.')[0].slice(0, 40)
}

/** 新的分享实例 id。 */
export function newInstance() {
  return randomUUID()
}
