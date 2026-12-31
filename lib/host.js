/**
 * 网页版的后端：/quota/* 下的路由。
 *
 * 配额探测在这里做（浏览器不该直连第三方接口，也没有 CORS），Token 也只留在主机上。
 * 模型路由 / 账号动作和 App 走同一份 $DSH_HOME/quota-accounts.json，所以两边配置一致。
 */
import {
  DEFAULT_BASE,
  DEFAULT_GROUP,
  EXPORT_NAME as ACCOUNTS_EXPORT,
  LEVELS,
  LEVEL_LABEL,
  MAX_ACCOUNTS,
  MAX_MODELS,
  VERSION,
  addAccount,
  addModel,
  exportAccounts,
  groupAll,
  importAccounts,
  packAccounts,
  readAccounts,
  readExportAt,
  readExportFile,
  removeAccount,
  removeModel,
  setModelTop,
  trimBase,
  updateAccount,
} from './store.js'
import { buildRoutesView, deps, readCurrent, setDefault, trace } from './models.js'
import { fetchModelIds } from './listing.js'
import { UPDATE_PAGE, onlineUpdate, platformLabel, platformOf } from './update.js'
import { networkInterfaces } from 'node:os'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'

export const name = 'quota'
export const inject = ['webServer', 'connection']

const CACHE_MS = 60_000
const PROBE_TIMEOUT_MS = 15_000
const MAX_BODY_BYTES = 64 * 1024
const STATE_PATH = '/quota/state'
const ADD_PATH = '/quota/add'
const UPDATE_PATH = '/quota/update'
const REMOVE_PATH = '/quota/remove'
const EXPORT_PATH = '/quota/export'
const IMPORT_PATH = '/quota/import'
const MODELS_PATH = '/quota/models'
const LIST_PATH = '/quota/models-list'
const UPGRADE_PATH = '/quota/upgrade'
const SHARE_PATH = '/quota/share'
/** 分享出来的链接多久失效。 */
const SHARE_TTL_MS = 15 * 60_000
/** 同一条链接最多被下载几次，超了就自动关端口。 */
const SHARE_MAX_HITS = 5

/**
 * 一条分享 = 一个只服务这一个文件的临时监听。
 *
 * 引擎自己只绑 `127.0.0.1`，别的设备连不进来；但「分享一个文件」不该受这个限制，
 * 所以这里让插件自己监听一个随机端口（绑 0.0.0.0，任何局域网网卡都能访问），
 * 只认 `GET /<token>`，其它路径一律 404。token 128 位随机、15 分钟过期、
 * 下载满 5 次或插件卸载时立刻关端口 —— 暴露面就只是一个只能用一次的静态文件。
 */
const shareLives = new Set()

/** 本机的局域网 IPv4（优先 192.168 / 10. / 172.16-31 这种私有段）。 */
function lanAddress() {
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

/** 服务绑在哪个地址上；解析失败就当作绑定未知。 */
function boundHost(server) {
  try {
    const origin = typeof server?.getOrigin === 'function' ? server.getOrigin() : ''
    return new URL(origin).hostname
  } catch {
    return ''
  }
}

function isLoopback(host) {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost' || host.endsWith('.localhost')
}

/**
 * 起一个临时 HTTP 监听，把 `body` 作为附件发出去。
 * @returns {Promise<{ port: number, urls: string[], close: () => void }>}
 */
function startShareServer(token, body, name) {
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
      if (closed === true) {
        res.statusCode = 410
        res.setHeader('content-type', 'text/plain; charset=utf-8')
        res.end('这条分享链接已用完，回到面板重新点「局域网分享」')
        return
      }
      hits += 1
      res.statusCode = 200
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.setHeader('content-disposition', `attachment; filename="${name}"`)
      res.setHeader('cache-control', 'no-store')
      res.end(req.method === 'HEAD' ? undefined : body)
      // 用完就给这次响应留点时间发完，然后关端口。
      if (hits >= SHARE_MAX_HITS) setTimeout(close, 100)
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
    }
    const timer = setTimeout(close, SHARE_TTL_MS)
    timer.unref?.()
    shareLives.add(close)

    server.on('error', (error) => {
      close()
      reject(error)
    })
    // 绑 0.0.0.0：本机所有网卡都能访问，手机/其它电脑才连得进来。
    server.listen(0, '0.0.0.0', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      const urls = lanAddress().map((c) => `http://${c.address}:${port}/${token}`)
      // 没有任何局域网网卡时至少给一个本机链接，方便自测。
      if (urls.length === 0) urls.push(`http://127.0.0.1:${port}/${token}`)
      resolve({ port, urls, close })
    })
  })
}

const UA = 'dsh-quota-plugin/1.0'

const cache = new Map()

/** 只露 Token 的头几位；完整值永远不出主机。 */
function mask(token) {
  return token.length <= 10 ? `${token.slice(0, 3)}…` : `${token.slice(0, 8)}…`
}

function num(value) {
  if (value === null || value === undefined) return null
  const n = Number(String(value).trim())
  return Number.isFinite(n) ? n : null
}

/**
 * 读一个 Token 的额度。最便宜的已认证请求是 GET /models：它带配额响应头，不烧 Token。
 * @returns 额度字段，或者被拒时的 `{ error }`。
 */
async function probe(base, token, signal) {
  const deadline = AbortSignal.timeout(PROBE_TIMEOUT_MS)
  const combined = signal === undefined ? deadline : AbortSignal.any([signal, deadline])
  let response
  try {
    response = await fetch(`${base}/models`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'user-agent': UA },
      signal: combined,
    })
  } catch {
    return { error: 'network' }
  }
  if (response.status === 401 || response.status === 403) return { error: 'token-invalid' }
  if (!response.ok) return { error: `http-${response.status}` }
  await response.arrayBuffer().catch(() => undefined)
  const head = response.headers
  const limit = num(head.get('x-quota-limit'))
  const used = num(head.get('x-quota-used'))
  let remaining = num(head.get('x-quota-remaining'))
  // 不夹到 0：超了就该显示负数。
  if (remaining === null && limit !== null && used !== null) remaining = limit - used
  const reset = head.get('x-quota-reset')
  const qos = head.get('x-qos')
  const fastRemaining = num(head.get('x-quota-fast-remaining'))
  if (limit === null && remaining === null) {
    // 没有配额响应头就退到公开状态页：它给的是站点每日总额度，说不了这个 Token 用了多少。
    try {
      const origin = base.replace(/\/v\d+$/, '')
      const status = await fetch(`${origin}/api/status`, {
        headers: { accept: 'application/json', 'user-agent': UA },
        signal: combined,
      })
      if (status.ok) {
        const payload = await status.json()
        const daily = payload?.allowance?.daily_tokens
        if (typeof daily === 'number' && Number.isFinite(daily)) {
          return { limit: daily, used: null, remaining: daily, reset: null, qos: null, fastRemaining: null, approximate: true }
        }
      }
    } catch {
      /* 公开页是可选的 */
    }
  }
  return { limit, used, remaining, reset, qos, fastRemaining, approximate: false }
}

/** 探测每个账号，缓存窗口内复用上次结果。 */
async function snapshot(accounts, fresh) {
  const at = Date.now()
  const rows = await Promise.all(
    accounts.map(async (account) => {
      const hit = cache.get(account.id)
      let quota
      if (fresh !== true && hit !== undefined && at - hit.at < CACHE_MS) {
        quota = hit.quota
      } else {
        quota = await probe(account.base, account.token)
        if (quota.error === undefined) cache.set(account.id, { at, quota })
      }
      return {
        id: account.id,
        label: account.label,
        group: account.group,
        base: account.base,
        masked: mask(account.token),
        models: account.models.map((m) => ({ id: m.id, name: `${account.label}-${m.id}`, top: m.top })),
        quota,
      }
    }),
  )
  const total = rows.reduce((sum, row) => (typeof row.quota.remaining === 'number' ? sum + row.quota.remaining : sum), 0)
  return { accounts: rows, total, count: rows.length, at: new Date(at).toISOString() }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(body)
}

/** 读一个小 JSON 体；超限直接拒，不缓冲。 */
async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('body-too-large')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export function apply(ctx) {
  /** 账号页每次都要这几个默认值，缺了输入框的 placeholder 会退化。 */
  const accountState = async (fresh) => ({
    ...(await snapshot(readAccounts(), fresh === true)),
    defaultBase: DEFAULT_BASE,
    defaultGroup: DEFAULT_GROUP,
    max: MAX_ACCOUNTS,
  })

  /**
   * 浏览器信任栅栏。
   *
   * DSH 0.4 的 WebServer 自己按路由 auth（默认 required）做 Host/Origin/凭据校验，
   * 并移除了 connection.requestRejection。此时跳过旧栅栏；继续调用会抛
   * “requestRejection is not a function”，WebServer 把异常处理为 HTTP 400。
   * 旧版 DSH 仍保留该方法，照原样使用。
   */
  const rejected = (req, res) => {
    const check = ctx.connection?.requestRejection
    if (typeof check !== 'function') return false
    const status = check.call(ctx.connection, req)
    if (status === undefined) return false
    res.statusCode = status
    res.end()
    return true
  }

  trace(`host routes registered under ${[STATE_PATH, ADD_PATH, UPDATE_PATH, REMOVE_PATH, EXPORT_PATH, IMPORT_PATH, MODELS_PATH, LIST_PATH, UPGRADE_PATH, `${SHARE_PATH}(+)`].join(' ')}`)

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: STATE_PATH,
        handler: async (req, res) => {
          if (rejected(req, res)) return
          if (req.method !== 'GET') {
            sendJson(res, 405, { ok: false, error: 'method' })
            return
          }
          const fresh = new URL(String(req.url), 'http://localhost').searchParams.get('fresh') === '1'
          try {
            sendJson(res, 200, { ok: true, ...(await accountState(fresh)) })
          } catch (error) {
            sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
          }
        },
      }),
    `quota: GET ${STATE_PATH}`,
  );

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: ADD_PATH,
        handler: async (req, res) => {
          if (rejected(req, res)) return
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'method' })
            return
          }
          let body
          try {
            body = await readJson(req)
          } catch {
            sendJson(res, 400, { ok: false, error: 'body' })
            return
          }
          const accounts = readAccounts()
          if (accounts.length >= MAX_ACCOUNTS) {
            sendJson(res, 409, { ok: false, error: 'too-many' })
            return
          }
          const base = trimBase(body?.base)
          // 额度是加分项：探不到（供应商没有额度接口、用的是别家协议）也照样添加，
          // 只把探测结果放进 `probe` 让界面提示一句。
          const quota = await probe(base, String(body?.token ?? '').trim())
          let added
          try {
            added = addAccount({
              label: String(body?.label ?? ''),
              group: String(body?.group ?? '') || DEFAULT_GROUP,
              base,
              token: String(body?.token ?? ''),
              models: Array.isArray(body?.models) ? body.models : [],
            })
          } catch (error) {
            sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
            return
          }
          if (quota.error === undefined) cache.set(added.id, { at: Date.now(), quota })
          sendJson(res, 200, { ok: true, probe: quota.error ?? null, account: { id: added.id, label: added.label, group: added.group, base, masked: mask(added.token) }, ...(await accountState()) })
        },
      }),
    `quota: POST ${ADD_PATH}`,
  );

  // 改一条账号：名称 / 归类 / 接口 / Token。换 Token 或换接口先探一次，不合格不落盘。
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: UPDATE_PATH,
        handler: async (req, res) => {
          if (rejected(req, res)) return
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'method' })
            return
          }
          let body
          try {
            body = await readJson(req)
          } catch {
            sendJson(res, 400, { ok: false, error: 'body' })
            return
          }
          const id = String(body?.id ?? '')
          const before = readAccounts().find((a) => a.id === id)
          if (before === undefined) {
            sendJson(res, 404, { ok: false, error: 'no-account' })
            return
          }
          const token = String(body?.token ?? '').trim()
          const base = body?.base === undefined || String(body.base).trim() === '' ? before.base : trimBase(body.base)
          let quota
          if (token !== '' || base !== before.base) {
            quota = await probe(base, token === '' ? before.token : token)
            // 只有「身份被拒」才拦住改配置：401/403 说明这把 Key 对这个口不成立。
            // 其余失败（没额度接口、网络不通）不拦，避免把别的供应商挡在外面。
            if (quota.error === 'token-invalid') {
              sendJson(res, 400, { ok: false, error: quota.error })
              return
            }
          }
          let saved
          try {
            saved = updateAccount(id, {
              ...(typeof body?.label === 'string' ? { label: body.label } : {}),
              ...(typeof body?.group === 'string' ? { group: body.group } : {}),
              base,
              ...(token === '' ? {} : { token }),
            })
          } catch (error) {
            sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
            return
          }
          cache.delete(saved.id)
          if (quota !== undefined && quota.error === undefined) cache.set(saved.id, { at: Date.now(), quota })
          sendJson(res, 200, {
            ok: true,
            probe: quota?.error ?? null,
            account: { id: saved.id, label: saved.label, group: saved.group, base: saved.base, masked: mask(saved.token) },
            ...(await accountState()),
          })
        },
      }),
    `quota: POST ${UPDATE_PATH}`,
  );

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: REMOVE_PATH,
        handler: async (req, res) => {
          if (rejected(req, res)) return
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'method' })
            return
          }
          let body
          try {
            body = await readJson(req)
          } catch {
            sendJson(res, 400, { ok: false, error: 'body' })
            return
          }
          const id = String(body?.id ?? '')
          try {
            removeAccount(id)
          } catch (error) {
            sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
            return
          }
          cache.delete(id)
          sendJson(res, 200, { ok: true, ...(await accountState()) })
        },
      }),
    `quota: POST ${REMOVE_PATH}`,
  );

  // 导出：写一份可搬走的 JSON 到手机下载目录，同时把内容回给页面复制。
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: EXPORT_PATH,
        handler: async (req, res) => {
          if (rejected(req, res)) return
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'method' })
            return
          }
          const accounts = readAccounts()
          if (accounts.length === 0) {
            sendJson(res, 409, { ok: false, error: 'no-account' })
            return
          }
          const file = exportAccounts(accounts)
          if (file === null) {
            sendJson(res, 500, { ok: false, error: 'write-failed' })
            return
          }
          // 连内容一起回给页面：前端复制到剪贴板的就是这份，不用自己再拼一遍。
          sendJson(res, 200, { ok: true, file, count: accounts.length, name: ACCOUNTS_EXPORT, pack: packAccounts(accounts) })
        },
      }),
    `quota: POST ${EXPORT_PATH}`,
  );

  // 导入：接受页面粘贴的 JSON，也能读手机下载目录里的导出包。
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: IMPORT_PATH,
        handler: async (req, res) => {
          if (rejected(req, res)) return
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'method' })
            return
          }
          let body
          try {
            body = await readJson(req)
          } catch {
            sendJson(res, 400, { ok: false, error: 'body' })
            return
          }
          let pack
          if (body?.pack !== undefined) {
            try {
              pack = typeof body.pack === 'string' ? JSON.parse(body.pack) : body.pack
            } catch {
              sendJson(res, 400, { ok: false, error: 'bad-pack' })
              return
            }
          } else if (typeof body?.path === 'string' && body.path.trim() !== '') {
            // 页面里填了路径就读那个文件（桌面/手机都可以指定）。
            try {
              pack = readExportAt(body.path).pack
            } catch (error) {
              sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
              return
            }
          } else {
            const found = readExportFile()
            if (found === null) {
              sendJson(res, 404, { ok: false, error: 'no-file' })
              return
            }
            pack = found.pack
          }
          try {
            const r = importAccounts(pack)
            sendJson(res, 200, { ok: true, added: r.added, ...(await accountState()) })
          } catch (error) {
            sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
          }
        },
      }),
    `quota: POST ${IMPORT_PATH}`,
  );

  /**
   * 局域网一键分享。
   *
   * 关键点：分享文件不该受「引擎绑在哪」的限制。引擎默认只绑 127.0.0.1，别的设备连不进来；
   * 所以这里让插件自己起一个随机端口的临时监听（绑 0.0.0.0），只服务这一个文件，
   * 手机/其它电脑打开链接就直接下载，不需要登录 GUI、也不需要改引擎启动参数。
   */
  ctx.effect(
    () => () => {
      // 插件卸载/重载时立刻关掉所有分享端口。
      for (const close of [...shareLives]) close()
    },
    'quota: share listeners',
  )

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: SHARE_PATH,
        handler: async (req, res) => {
          if (rejected(req, res)) return
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'method' })
            return
          }
          const accounts = readAccounts()
          if (accounts.length === 0) {
            sendJson(res, 409, { ok: false, error: 'no-account' })
            return
          }
          const token = randomBytes(16).toString('hex')
          const body = JSON.stringify(packAccounts(accounts), null, 2)
          const expiresAt = Date.now() + SHARE_TTL_MS
          let live
          try {
            live = await startShareServer(token, body, ACCOUNTS_EXPORT)
          } catch (error) {
            // 端口起不来（被系统策略拦住、防火墙拒绝等）就退回引擎自己的链接（仅本机可用）。
            sendJson(res, 500, {
              ok: false,
              error: `起不了分享端口：${String(error?.message ?? error)}`.slice(0, 120),
            })
            return
          }
          const lan = lanAddress()
          const bound = boundHost(ctx.webServer)
          trace(`share listening on :${live.port} for ${lan.length} lan address(es)`)
          sendJson(res, 200, {
            ok: true,
            url: live.urls[0] ?? '',
            urls: live.urls,
            port: live.port,
            token,
            expiresAt: new Date(expiresAt).toISOString(),
            name: ACCOUNTS_EXPORT,
            maxHits: SHARE_MAX_HITS,
            lan: {
              bound,
              engineLoopback: isLoopback(bound),
              candidates: lan.map((c) => c.address),
              reason: '',
            },
          })
        },
      }),
    `quota: POST ${SHARE_PATH}`,
  );

  /* ---------- 模型分组 ---------- */

  // 问供应商要模型列表：填表格时用，省得手打模型 ID。
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: LIST_PATH,
        handler: async (req, res) => {
          if (rejected(req, res)) return
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'method' })
            return
          }
          let body
          try {
            body = await readJson(req)
          } catch {
            sendJson(res, 400, { ok: false, error: 'body' })
            return
          }
          // 两种来源：表单里现填的 base+token，或者已有账号的 id（用已存的 Token）。
          const account = String(body?.id ?? '') === ''
            ? undefined
            : readAccounts().find((a) => a.id === String(body.id))
          if (String(body?.id ?? '') !== '' && account === undefined) {
            sendJson(res, 404, { ok: false, error: 'no-account' })
            return
          }
          const base = trimBase(body?.base ?? account?.base)
          const token = String(body?.token ?? '').trim() === '' ? String(account?.token ?? '') : String(body.token).trim()
          try {
            const models = await fetchModelIds(base, token)
            sendJson(res, 200, { ok: true, base, models })
          } catch (error) {
            sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
          }
        },
      }),
    `quota: POST ${LIST_PATH}`,
  );

  // 在线更新：下载最新 Release 里「当前平台」的包、校验并覆盖插件目录。
  // 平台由宿主服务判断（dsh-go 有 dshGo，电脑版没有），不靠 UA 猜。
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: UPGRADE_PATH,
        handler: async (req, res) => {
          if (rejected(req, res)) return
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'method' })
            return
          }
          const platform = platformOf(ctx)
          try {
            const result = await onlineUpdate({ platform, currentVersion: VERSION })
            sendJson(res, 200, {
              ok: true,
              ...result,
              platformName: platformLabel(platform),
              releasePage: UPDATE_PAGE,
            })
          } catch (error) {
            sendJson(res, 502, { ok: false, error: String(error?.message ?? error).slice(0, 200) })
          }
        },
      }),
    `quota: POST ${UPGRADE_PATH}`,
  );

  const modelsState = () => ({
    ...buildRoutesView(),
    current: readCurrent(deps(ctx).settings),
    levels: LEVELS.map((lv) => ({ value: lv, label: LEVEL_LABEL[lv] ?? lv })),
    max: MAX_ACCOUNTS,
    maxModels: MAX_MODELS,
    defaultGroup: DEFAULT_GROUP,
    defaultBase: DEFAULT_BASE,
  })

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: MODELS_PATH,
        handler: async (req, res) => {
          if (rejected(req, res)) return

          if (req.method === 'GET') {
            try {
              sendJson(res, 200, { ok: true, ...modelsState() })
            } catch (error) {
              sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
            }
            return
          }

          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'method' })
            return
          }

          let body
          try {
            body = await readJson(req)
          } catch {
            sendJson(res, 400, { ok: false, error: 'body' })
            return
          }

          const action = String(body?.action ?? 'add')
          try {
            if (action === 'addAccount' || action === 'add') {
              const base = trimBase(body?.base)
              const token = String(body?.token ?? '').trim()
              // 额度探测只用来提示：别的供应商没有额度接口也要能加进来。
              const quota = await probe(base, token)
              const saved = addAccount({
                label: String(body?.label ?? ''),
                group: String(body?.group ?? '') || DEFAULT_GROUP,
                base,
                token,
                models: Array.isArray(body?.models)
                  ? body.models
                  : [{ id: String(body?.modelId ?? ''), name: String(body?.modelName ?? ''), top: String(body?.effort ?? '') || 'max' }],
              })
              if (quota.error === undefined) cache.set(saved.id, { at: Date.now(), quota })
              sendJson(res, 200, { ok: true, probe: quota.error ?? null, saved, ...modelsState() })
              return
            }

            if (action === 'addModel') {
              const saved = addModel(String(body?.id ?? ''), {
                id: String(body?.modelId ?? ''),
                name: String(body?.modelName ?? ''),
                top: String(body?.effort ?? '') || 'max',
              })
              sendJson(res, 200, { ok: true, saved, ...modelsState() })
              return
            }

            if (action === 'effort' || action === 'top') {
              const saved = setModelTop(String(body?.id ?? ''), String(body?.modelId ?? ''), String(body?.level ?? ''))
              sendJson(res, 200, { ok: true, saved, ...modelsState() })
              return
            }

            if (action === 'update') {
              const saved = updateAccount(String(body?.id ?? ''), {
                ...(typeof body?.label === 'string' ? { label: body.label } : {}),
                ...(typeof body?.group === 'string' ? { group: body.group } : {}),
                ...(typeof body?.base === 'string' ? { base: body.base } : {}),
                ...(typeof body?.token === 'string' && body.token !== '' ? { token: body.token } : {}),
              })
              cache.delete(saved.id)
              sendJson(res, 200, { ok: true, saved, ...modelsState() })
              return
            }

            if (action === 'removeModel') {
              removeModel(String(body?.id ?? ''), String(body?.modelId ?? ''))
              sendJson(res, 200, { ok: true, ...modelsState() })
              return
            }

            if (action === 'drop' || action === 'remove') {
              const gone = removeAccount(String(body?.id ?? ''))
              cache.delete(gone?.id ?? '')
              sendJson(res, 200, { ok: true, removed: gone?.label ?? '', ...modelsState() })
              return
            }

            if (action === 'use') {
              await setDefault(ctx, String(body?.provider ?? ''), String(body?.model ?? ''), String(body?.level ?? ''))
              sendJson(res, 200, { ok: true, ...modelsState() })
              return
            }

            if (action === 'group') {
              const r = groupAll(String(body?.group ?? ''))
              sendJson(res, 200, { ok: true, grouped: r, ...modelsState() })
              return
            }

            if (action === 'export') {
              const accounts = readAccounts()
              if (accounts.length === 0) {
                sendJson(res, 409, { ok: false, error: 'no-account' })
                return
              }
              const file = exportAccounts(accounts)
              if (file === null) {
                sendJson(res, 500, { ok: false, error: 'write-failed' })
                return
              }
              sendJson(res, 200, { ok: true, file, count: accounts.length, pack: packAccounts(accounts), ...modelsState() })
              return
            }

            if (action === 'import') {
              let pack
              if (body?.pack !== undefined) {
                pack = typeof body.pack === 'string' ? JSON.parse(body.pack) : body.pack
              } else {
                const found = readExportFile()
                if (found === null) {
                  sendJson(res, 404, { ok: false, error: 'no-file' })
                  return
                }
                pack = found.pack
              }
              const r = importAccounts(pack)
              sendJson(res, 200, { ok: true, imported: r, ...modelsState() })
              return
            }

            sendJson(res, 400, { ok: false, error: 'bad-action' })
          } catch (error) {
            sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
          }
        },
      }),
    `quota: ${MODELS_PATH}`,
  );
}
