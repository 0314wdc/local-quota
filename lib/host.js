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
import {
  MAX_LINKS,
  addLink,
  moveLink,
  normalizeLinkUrl,
  readLinks,
  removeLink,
  updateLink,
} from './links.js'
import {
  LAN_PORT,
  SHARE_MAX_HITS,
  SHARE_TTL_MS,
  broadcastTargets,
  discoverShares,
  lanAddresses,
  localDeviceName,
  newInstance,
  startResponder,
  startShareServer,
} from './lan.js'
import { hostname } from 'node:os'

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
const SHARE_STOP_PATH = '/quota/share/stop'
const NEARBY_PATH = '/quota/nearby'
const NEARBY_IMPORT_PATH = '/quota/nearby/import'
const LINKS_PATH = '/quota/links'
/** 一次「搜索附近分享」最多显示几台设备。 */
const NEARBY_LIMIT = 10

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

  trace(`host routes registered under ${[
    STATE_PATH,
    ADD_PATH,
    UPDATE_PATH,
    REMOVE_PATH,
    EXPORT_PATH,
    IMPORT_PATH,
    MODELS_PATH,
    LIST_PATH,
    UPGRADE_PATH,
    `${SHARE_PATH}(+)`,
    SHARE_STOP_PATH,
    NEARBY_PATH,
    NEARBY_IMPORT_PATH,
    LINKS_PATH,
  ].join(' ')}`)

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
   * 局域网分享：当前这台机器正在分享什么。
   *
   * 只有用户点了「局域网分享」才有值；停止分享/过期/卸载都会清空。UDP 应答只在
   * 有值时启动，所以平时不占 LAN_PORT，也不会对外广播。
   */
  let active = null

  /** 最近一次「搜索附近分享」的结果：id(instance) → 发现记录（含下载地址，仅主机内存）。 */
  const nearby = new Map()

  const shareStateView = () => {
    if (active === null) return null
    const left = Math.max(0, Math.round((active.expiresAt - Date.now()) / 1000))
    return {
      instance: active.instance,
      url: active.urls[0] ?? '',
      urls: active.urls,
      port: active.port,
      expiresAt: new Date(active.expiresAt).toISOString(),
      secondsLeft: left,
      name: ACCOUNTS_EXPORT,
      maxHits: SHARE_MAX_HITS,
      count: active.count,
    }
  }

  const stopShare = (reason) => {
    if (active === null) return
    const current = active
    active = null
    current.close()
    trace(`share stopped (${reason})`)
  }

  ctx.effect(
    () => () => {
      // 插件卸载/重载时立刻关掉分享端口和 UDP 应答。
      stopShare('dispose')
      nearby.clear()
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
          // 已经分享中就先停掉旧的，避免同时开两个端口/两个应答。
          stopShare('restart')
          const instance = newInstance()
          const body = JSON.stringify(packAccounts(accounts), null, 2)
          let live
          try {
            live = await startShareServer({
              body,
              name: ACCOUNTS_EXPORT,
              ttlMs: SHARE_TTL_MS,
              maxHits: SHARE_MAX_HITS,
            })
          } catch (error) {
            sendJson(res, 500, {
              ok: false,
              error: `起不了分享端口：${String(error?.message ?? error)}`.slice(0, 120),
            })
            return
          }
          const share = {
            instance,
            token: live.token,
            port: live.port,
            urls: live.urls,
            expiresAt: live.expiresAt,
            count: accounts.length,
            close: live.close,
          }
          active = share
          // UDP 应答失败（端口被别的实例占用、网络策略不允许）不影响链接下载。
          const responder = await startResponder(() => shareStateView() === null ? undefined : {
            instance: share.instance,
            token: share.token,
            port: share.port,
            expiresAt: share.expiresAt,
            name: ACCOUNTS_EXPORT,
            platform: 'desktop',
            device: localDeviceName(hostname()),
            count: share.count,
          })
          share.responder = responder
          if (responder !== undefined) {
            share.close = () => {
              responder.close()
              live.close()
            }
          }
          // 到点自动收摊：等 HTTP 服务自己到期后把状态一起清掉。
          const timer = setTimeout(() => {
            if (active !== null && active.instance === instance) stopShare('expired')
          }, SHARE_TTL_MS)
          timer.unref?.()
          trace(`share listening on :${live.port} (udp ${responder === undefined ? 'off' : LAN_PORT}) for ${lanAddresses().length} lan address(es)`)
          sendJson(res, 200, {
            ok: true,
            ...shareStateView(),
            discoverable: responder !== undefined,
            lan: lanAddresses().map((item) => item.address),
          })
        },
      }),
    `quota: POST ${SHARE_PATH}`,
  );

  // 停止分享：关端口、停应答、清状态。
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: SHARE_STOP_PATH,
        handler: (req, res) => {
          if (rejected(req, res)) return
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'method' })
            return
          }
          stopShare('request')
          sendJson(res, 200, { ok: true })
        },
      }),
    `quota: POST ${SHARE_STOP_PATH}`,
  );

  /**
   * 「搜索附近分享」：用户点一下才发一次 UDP 探测，有设备在分享就返回列表。
   *
   * 不做定时广播/轮询；没人分享时就是空列表（界面显示“没有发现”）。
   */
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: NEARBY_PATH,
        handler: async (req, res) => {
          if (rejected(req, res)) return
          if (req.method !== 'GET' && req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'method' })
            return
          }
          if (active !== null) {
            sendJson(res, 409, { ok: false, error: 'sharing' })
            return
          }
          let found = []
          try {
            found = await discoverShares({
              excludeInstance: active?.instance,
              targets: broadcastTargets(),
            })
          } catch (error) {
            sendJson(res, 500, { ok: false, error: String(error?.message ?? error).slice(0, 120) })
            return
          }
          // 只留在内存里：真正的下载地址（含 token）不出主机，界面拿 instance 来请求导入。
          nearby.clear()
          for (const hit of found.slice(0, NEARBY_LIMIT)) nearby.set(hit.instance, hit)
          sendJson(res, 200, {
            ok: true,
            peers: [...nearby.values()].map((hit) => ({
              id: hit.instance,
              device: hit.device,
              platform: hit.platform,
              count: hit.count,
              address: hit.address,
              secondsLeft: Math.max(0, Math.round((hit.expiresAt - Date.now()) / 1000)),
            })),
          })
        },
      }),
    `quota: GET ${NEARBY_PATH}`,
  );

  // 从发现到的设备导入：主机自己去下载，浏览器不接触 token/下载地址。
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: NEARBY_IMPORT_PATH,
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
          const hit = nearby.get(String(body?.id ?? ''))
          if (hit === undefined) {
            sendJson(res, 404, { ok: false, error: 'stale' })
            return
          }
          let text
          try {
            const response = await fetch(hit.url, {
              redirect: 'error',
              signal: AbortSignal.timeout(15_000),
              headers: { accept: 'application/json', 'user-agent': UA },
            })
            if (!response.ok) {
              sendJson(res, 502, { ok: false, error: `http-${response.status}` })
              return
            }
            text = await response.text()
          } catch (error) {
            sendJson(res, 502, { ok: false, error: `download-${String(error?.message ?? error).slice(0, 60)}` })
            return
          }
          if (text.length > 2 * 1024 * 1024) {
            sendJson(res, 413, { ok: false, error: 'too-large' })
            return
          }
          let pack
          try {
            pack = JSON.parse(text)
          } catch {
            sendJson(res, 400, { ok: false, error: 'bad-pack' })
            return
          }
          if (!Array.isArray(pack?.accounts) && !Array.isArray(pack)) {
            sendJson(res, 400, { ok: false, error: 'bad-pack' })
            return
          }
          try {
            const result = importAccounts(pack)
            nearby.delete(hit.instance)
            trace(`nearby import from ${hit.address}:${hit.port} added=${result.added}`)
            sendJson(res, 200, {
              ok: true,
              added: result.added,
              total: result.total,
              ...(await accountState(true)),
            })
          } catch (error) {
            sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
          }
        },
      }),
    `quota: POST ${NEARBY_IMPORT_PATH}`,
  );

  /* ---------- 共享链接池 ---------- */

  const linkView = (row) => ({
    id: row.id,
    name: row.name,
    url: row.url,
    note: row.note,
    accountId: row.accountId,
    at: row.at,
  })

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: LINKS_PATH,
        handler: async (req, res) => {
          if (rejected(req, res)) return
          if (req.method === 'GET') {
            sendJson(res, 200, { ok: true, links: readLinks().map(linkView), max: MAX_LINKS })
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
          const action = String(body?.action ?? '')
          const id = String(body?.id ?? '')
          try {
            if (action === 'add') {
              addLink({ name: body?.name, url: body?.url, note: body?.note, accountId: body?.accountId })
            } else if (action === 'update') {
              updateLink(id, { name: body?.name, url: body?.url, note: body?.note, accountId: body?.accountId })
            } else if (action === 'remove') {
              removeLink(id)
            } else if (action === 'move') {
              moveLink(id, body?.delta)
            } else if (action === 'check') {
              // 只验证网址形状，不联网访问（用户可能在内网/需要登录）
              normalizeLinkUrl(body?.url)
            } else {
              sendJson(res, 400, { ok: false, error: 'bad-action' })
              return
            }
            sendJson(res, 200, { ok: true, links: readLinks().map(linkView), max: MAX_LINKS })
          } catch (error) {
            sendJson(res, 400, { ok: false, error: String(error?.message ?? error) })
          }
        },
      }),
    `quota: ${LINKS_PATH}`,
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
