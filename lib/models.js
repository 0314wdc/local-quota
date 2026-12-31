/**
 * 模型路由面板的后端：注册「一个归类 = 一个 provider 路由」的适配器，并把面板要的数据算好。
 *
 * 为什么不用 llm-pi-ai：选择器严格按 provider 路由分组，而 pi-ai 一个路由只能配一个
 * apiKeyEnv —— 两个账号想同组就必然变成两个分组。这里改成自己注册适配器，一个路由下
 * 挂「账号1-模型」「账号2-模型」两个条目，`stream()` 时再按条目取对应账号的 Token。
 *
 * 配置改动立刻生效：账号写在 $DSH_HOME/quota-accounts.json，适配器每次调用都重读一次
 * 快照，路由集合变了就调 registration.replace()。
 */
import { appendFileSync, readFileSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  DEFAULT_BASE,
  DEFAULT_GROUP,
  EXPORT_NAME,
  LEVELS,
  LEVEL_LABEL,
  MAX_ACCOUNTS,
  MAX_MODELS,
  VERSION,
  addAccount,
  addModel,
  dataFile,
  exportAccounts,
  groupAccounts,
  groupAll,
  importAccounts,
  packAccounts,
  readAccounts,
  readExportFile,
  removeAccount,
  removeModel,
  setModelTop,
  updateAccount,
} from './store.js'
import { QuotaAdapter, buildSnapshot } from './adapter.js'

export {
  DEFAULT_BASE,
  DEFAULT_GROUP,
  EXPORT_NAME,
  LEVELS,
  LEVEL_LABEL,
  MAX_ACCOUNTS,
  MAX_MODELS,
}

/* ---------- 服务 ---------- */

/** 取 settings / credentials：面板要能在没有这两个服务的宿主上注册得出来，所以按需解析。 */
function service(ctx, name) {
  for (const strict of [false, true]) {
    try {
      const v = ctx.get?.(name, strict)
      if (v !== undefined && v !== null) return v
    } catch {
      /* strict get 在不受管的上下文里会抛，落到下面的属性读法 */
    }
  }
  try {
    return ctx[name]
  } catch {
    /* 属性代理没有 inject 时会抛「cannot get property … without inject」 */
  }
  return undefined
}

/** 面板只依赖账号文件；这两个服务只用来读「当前模型」。 */
export function deps(ctx) {
  return {
    settings: service(ctx, 'settings'),
    credentials: service(ctx, 'credentials'),
  }
}

/* ---------- 当前模型 ---------- */

export const NS_DEFAULT = 'agent-default-model'

function docOf(settings, ns) {
  if (settings === undefined || typeof settings.describe !== 'function') return undefined
  try {
    return settings.describe().find((row) => row.ns === ns)
  } catch {
    return undefined
  }
}

export function readCurrent(settings) {
  const value = docOf(settings, NS_DEFAULT)?.value ?? {}
  return {
    provider: typeof value.provider === 'string' ? value.provider : '',
    model: typeof value.model === 'string' ? value.model : '',
    effort: typeof value.reasoningEffort === 'string' ? value.reasoningEffort : '',
  }
}

/** 每次写都重读 revision；撞上并发写入就重来。 */
async function mutateRetry(settings, ns, buildOps) {
  if (settings === undefined || typeof settings.mutate !== 'function') {
    throw new Error(`宿主没有 settings 服务，改不了 "${ns}"`)
  }
  let last
  for (let attempt = 0; attempt < 3; attempt++) {
    const doc = docOf(settings, ns)
    if (doc === undefined) throw new Error(`配置项 "${ns}" 不可用（引擎里没有这个插件）`)
    try {
      await settings.mutate(ns, buildOps(doc), doc.revision)
      return
    } catch (err) {
      last = err
      if (err?.code !== 'SETTINGS_CONFLICT') throw err
    }
  }
  throw last
}

/** 设成当前模型（写 agent-default-model，选择器与新一轮对话都读它）。 */
export async function setDefault(ctx, provider, model, level) {
  // 只走 ctx.get()：cordis 的属性代理要求先在 inject 里声明，这里不想多要依赖。
  const settings = deps(ctx).settings
  const ops = [
    { op: 'set', path: ['provider'], value: provider },
    { op: 'set', path: ['model'], value: model },
  ]
  if (LEVELS.includes(level)) ops.push({ op: 'set', path: ['reasoningEffort'], value: level })
  await mutateRetry(settings, NS_DEFAULT, () => ops)
  return { provider, model, effort: level }
}

/* ---------- 面板数据 ---------- */

/** 选择器里会长成什么样，面板照着列一遍。 */
export function readRoutes() {
  const accounts = readAccounts()
  return groupAccounts(accounts).map((group) => ({
    route: group.route,
    name: group.name,
    accounts: group.accounts.map((account) => ({
      id: account.id,
      label: account.label,
      base: account.base,
      masked: mask(account.token),
      models: account.models.map((model) => ({
        id: model.id,
        name: `${account.label}-${model.id}`,
        top: model.top,
      })),
    })),
    models: group.accounts.flatMap((account) =>
      account.models.map((model) => ({
        accountId: account.id,
        accountLabel: account.label,
        id: model.id,
        name: `${account.label}-${model.id}`,
        top: model.top,
        entry: `${account.id}#${model.id}`,
      })),
    ),
  }))
}

/** Token 只露头几位；完整值永远不出主机。 */
function mask(token) {
  const text = String(token ?? '')
  return text.length <= 10 ? `${text.slice(0, 3)}…` : `${text.slice(0, 8)}…`
}

/** 面板一次拿全：路由、当前模型、可选档位。 */
export function buildRoutesView() {
  const accounts = readAccounts()
  return {
    routes: readRoutes(),
    accounts: accounts.map((a) => ({
      id: a.id,
      label: a.label,
      group: a.group,
      base: a.base,
      masked: mask(a.token),
      models: a.models.map((m) => ({ id: m.id, name: m.name, top: m.top })),
    })),
    groups: [...new Set(accounts.map((a) => a.group))].sort((a, b) => a.localeCompare(b)),
    levels: LEVELS.map((lv) => ({ value: lv, label: LEVEL_LABEL[lv] ?? lv })),
    max: MAX_ACCOUNTS,
    maxModels: MAX_MODELS,
    defaultGroup: DEFAULT_GROUP,
    defaultBase: DEFAULT_BASE,
    exportName: EXPORT_NAME,
    version: VERSION,
  }
}

/* ---------- 账号动作（面板与 HTTP 共用） ---------- */

export { addAccount, addModel, exportAccounts, groupAll, importAccounts, packAccounts, readExportFile, removeAccount, removeModel, setModelTop, updateAccount }

/* ---------- 注册 ---------- */

/**
 * 一行诊断日志（`$DSH_HOME/local-quota.log`）。
 *
 * 引擎的日志看不到，插件又是顶层注入失败就整片不着陆，出问题只能靠猜；
 * 这里把每次注册的路由和失败原因落到文件，超过 64KB 就滚一份 .1。
 */
export function trace(message) {
  try {
    const file = join(dirname(dataFile()), 'local-quota.log')
    try {
      if (statSync(file).size > 64 * 1024) renameSync(file, `${file}.1`)
    } catch {
      /* 还没有日志文件 */
    }
    appendFileSync(file, `${new Date().toISOString()} ${message}\n`)
  } catch {
    /* 日志写不进去不影响主流程 */
  }
}

/**
 * 注册适配器并把路由集合跟着账号文件走。
 *
 * 路由 id 由归类名决定（lib/store.js: routeIdFor），所以同一个归类永远是同一个路由，
 * 加账号不会让选择器里的分组标题变来变去。
 */
export function applyModels(ctx) {
  const routes = () => [...buildSnapshot(readAccounts()).keys()]
  const adapter = new QuotaAdapter(() => buildSnapshot(readAccounts()), imageResolver(ctx, ctx.logger))
  const PLACEHOLDER = 'local-quota'

  // registerAdapter 要求至少一个 provider，而首次启动时可能一个账号都没有，
  // 所以先挂占位路由；第一次加账号后 follow() 会把它换成真实分组。
  const initial = routes()
  const handle = ctx.llm.registerAdapter(initial.length === 0 ? [PLACEHOLDER] : initial, adapter)
  trace(`registered routes=[${(initial.length === 0 ? [PLACEHOLDER] : initial).join(',')}] accounts=${readAccounts().length} handle=${typeof handle?.replace}`)
  follow(ctx, handle, routes, initial.length === 0 ? PLACEHOLDER : undefined)
}

/**
 * 账号文件变了就换路由集合。
 *
 * 文件是唯一的真相源，没有事件可听，所以这里用「llm 拓扑变化 + 定时比对」两条路：
 * 前者覆盖别的插件改动，后者覆盖面板直接写文件。
 */
function follow(ctx, handle, routes, placeholder) {
  let current = placeholder === undefined ? routes() : [placeholder]
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])
  const sync = () => {
    let next
    try {
      next = routes()
    } catch {
      return
    }
    if (next.length === 0) {
      if (placeholder === undefined) return
      next = [placeholder]
    }
    if (same(current, next)) return
    try {
      handle.replace(next)
      current = next
    } catch (error) {
      ctx.logger?.warn?.(`local-quota: 换路由失败 ${String(error?.message ?? error)}`)
    }
  }
  ctx.on?.('llm/adapters-updated', sync)
  const timer = setInterval(sync, 4000)
  timer.unref?.()
  ctx.effect(() => () => clearInterval(timer), 'local-quota: route sync timer')
}

/**
 * 图片附件 → data URL。附件服务给的是主机路径，不是字节，所以在这里读。
 * 拿不到就当没有（模型只看到文本）。
 */
function imageResolver(ctx, logger) {
  const cache = new Map()
  const MAX_IMAGE_BYTES = 8 * 1024 * 1024
  return (ref) => {
    const attachments = ctx.get?.('attachments')
    if (attachments === undefined || typeof attachments.imageHostPath !== 'function') return undefined
    const id = String(ref?.attachmentId ?? '')
    if (id === '') return undefined
    const hit = cache.get(id)
    if (hit !== undefined) return hit
    try {
      const hostPath = attachments.imageHostPath(ref)
      if (typeof hostPath !== 'string' || hostPath === '') return undefined
      if (statSync(hostPath).size > MAX_IMAGE_BYTES) return undefined
      const media = typeof ref.mediaType === 'string' ? ref.mediaType : 'image/png'
      const url = `data:${media};base64,${readFileSync(hostPath).toString('base64')}`
      if (cache.size > 48) cache.clear()
      cache.set(id, url)
      return url
    } catch (error) {
      logger?.warn?.(`local-quota: 读不到图片 ${id}（${String(error?.message ?? error)}）`)
      return undefined
    }
  }
}
