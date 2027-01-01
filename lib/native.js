// 余量：按账号读 API 站点返回的额度响应头，在 App 里显示剩余额度。
// 账号存在 $DSH_HOME/quota-accounts.json（权限 600），App、网页版、模型选择器共用这一份。
import {
  DEFAULT_BASE,
  DEFAULT_GROUP,
  EXPORT_NAME,
  LEVELS,
  LEVEL_LABEL,
  MAX_ACCOUNTS,
  VERSION,
  addAccount,
  addModel,
  exportAccounts,
  groupAll,
  importAccounts,
  importCandidates,
  matchAccountId,
  packAccounts,
  readAccounts,
  readExportAt,
  readExportFile,
  removeAccount,
  removeModel,
  setModelTop,
  trimBase,
  updateAccount,
  validToken,
} from './store.js'
import { fetchModelIds } from './listing.js'
import { downloadUpdate, installDownloadedUpdate, installWithPluginManager } from './update.js'
import { activeShares, defaultDevice, discovery, search, startShare, stopShare } from './lan.js'
import { readPrefs } from './prefs.js'

export const name = 'local-quota'

const CACHE_MS = 5 * 60 * 1000
const TIMEOUT_MS = 15_000

const cache = new Map()
/** 余额页视图与数据模型必须显示同一批账号：快照算出可见 id，视图按它过滤。 */
let usageVisibleIds = null
let usageReady = false
let lastUsageViewKey = ''

/**
 * 「获取模型列表」拉回来的结果，按接口地址缓存。
 *
 * 面板的 view() 是纯函数、选项必须当场给出来，所以拉完之后存这里，
 * 视图重建时就能把下拉选项填上（动作返回 refresh 触发重建）。
 */
const modelLists = new Map()

/** 某个接口地址已知的模型 id（没有就是空数组）。 */
function modelListFor(base) {
  return modelLists.get(trimBase(base)) ?? []
}

/**
 * 从「添加账号」表单里按现填的 base+token 拉到的那份列表。
 *
 * 添加表单的接口地址是可改的，所以不能只按 DEFAULT_BASE 查；这里记住最近一次
 * 「按表单拉」的结果，新增表单优先用它。
 */
let formList = []

/* ---------- 格式化 ---------- */

const UNITS = ['', 'K', 'M', 'B', 'T']

function fmt(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return '—'
  if (n < 1000) return String(Math.round(n))
  let i = 0
  let v = n
  while (v >= 1000 && i < UNITS.length - 1) { v /= 1000; i += 1 }
  const s = v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)
  return `${s.replace(/\.0+$/, '').replace(/(\.\d)0$/, '$1')}${UNITS[i]}`
}

function mask(token) {
  const t = String(token ?? '')
  if (t.length <= 8) return t === '' ? '—' : `${t.slice(0, 2)}…`
  return `${t.slice(0, 8)}…`
}

function clock(iso) {
  if (typeof iso !== 'string' || iso === '') return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const pad = (x) => String(x).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/* ---------- 联网读取额度 ---------- */

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

async function getJSON(url, token, signal) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  const onAbort = () => ctrl.abort()
  if (signal) signal.addEventListener('abort', onAbort, { once: true })
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        ...(token === '' ? {} : { authorization: `Bearer ${token}` }),
        accept: 'application/json',
        'user-agent': 'dsh-go-local-quota/0.1',
      },
      signal: ctrl.signal,
    })
    const text = await res.text()
    let body = null
    try { body = text === '' ? null : JSON.parse(text) } catch { body = null }
    return { res, headers: res.headers, body, status: res.status }
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onAbort)
  }
}

/** 从响应头 / 公开状态页读出额度。返回 { limit, used, remaining, reset, qos } 或 { error }。 */
async function readQuota(account, signal) {
  const base = trimBase(account.base)
  let out
  try {
    out = await getJSON(`${base}/models`, account.token, signal)
  } catch (error) {
    return { error: error?.name === 'AbortError' ? '超时' : '连接失败' }
  }

  const h = out.headers
  const header = {
    limit: num(h.get('x-quota-limit')),
    used: num(h.get('x-quota-used')),
    remaining: num(h.get('x-quota-remaining')),
    reset: h.get('x-quota-reset') ?? '',
    qos: h.get('x-qos') ?? '',
    fastRemaining: num(h.get('x-quota-fast-remaining')),
  }

  if (header.limit !== null || header.remaining !== null) {
    const limit = header.limit
    const used = header.used
    let remaining = header.remaining
    // 不夹到 0：用量超了就该显示负数，藏着反而看不出被打穿。
    if (remaining === null && limit !== null && used !== null) remaining = limit - used
    return { ...header, limit, used, remaining, source: 'header' }
  }

  if (out.status === 401 || out.status === 403) return { error: 'Token 无效' }

  // 回落：同域公开状态页（只能给出站点总额度，说不了这个 Token 用了多少）
  const origin = base.replace(/\/v\d+$/, '')
  try {
    const pub = await getJSON(`${origin}/api/status`, '', signal)
    const allowance = pub.body?.allowance ?? pub.body?.data?.allowance ?? null
    const limit = num(allowance?.daily_tokens ?? pub.body?.daily_tokens)
    if (limit !== null) return { limit, used: null, remaining: null, reset: '', qos: '', source: 'public' }
  } catch {}

  if (out.status >= 400) return { error: `HTTP ${out.status}` }
  // 请求成功、站点又没配额响应头也没有公开状态页：Token 是好的，只是读不到额度。
  // 这时不能当失败，否则加账号会被无故拒绝（网页端 probe() 在这里也是放行的）。
  return { limit: null, used: null, remaining: null, reset: '', qos: '', fastRemaining: null, source: 'none' }
}

function remember(key, value) {
  cache.set(key, { at: Date.now(), value })
  return value
}

/**
 * 是不是「没有额度可看」而不是「读失败」。
 *
 * 别的供应商可能压根没有额度接口（404）、或者网络没通但 Token 是对的（network）。
 * 这两种都不该标红，也不该拦住添加。
 */
function softQuotaError(code) {
  const text = String(code ?? '')
  if (text === '') return false
  if (text === 'network' || text === 'no-quota' || text === '没有额度信息') return true
  const http = /^HTTP (\d{3})$/.exec(text)
  if (http === null) return false
  const status = Number(http[1])
  return status !== 401 && status !== 402 && status !== 403 && status !== 429
}

async function quotaFor(account, signal, maxAge = CACHE_MS) {
  const key = `${account.base}|${account.token}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < maxAge) return hit.value
  const value = await readQuota(account, signal)
  return remember(key, value)
}

/** 面板 / 状态条共用的数据模型。 */
async function snapshot(signal, maxAge) {
  const accounts = readAccounts()
  const rows = await Promise.all(accounts.map(async (a, i) => {
    const quota = accounts.length === 0 ? { error: '未配置' } : await quotaFor(a, signal, maxAge)
    const pct = quota.limit && quota.limit > 0 && typeof quota.remaining === 'number'
      ? Math.max(0, Math.min(100, (quota.remaining / quota.limit) * 100))
      : null
    return { account: a, quota, pct, index: i }
  }))

  const totalRemaining = rows.reduce((sum, r) => sum + (typeof r.quota.remaining === 'number' ? r.quota.remaining : 0), 0)
  const totalKnown = rows.some((r) => typeof r.quota.remaining === 'number')
  const errors = rows.filter((r) => r.quota.error && !softQuotaError(r.quota.error)).length

  // 只把「查得到余额」的账号放进用户界面，并按显示上限截断。
  const maxVisible = readPrefs().maxVisibleAccounts
  const visibleRows = rows
    .filter((r) => r.quota !== null && typeof r.quota === 'object'
      && r.quota.error === undefined
      && typeof r.quota.remaining === 'number' && Number.isFinite(r.quota.remaining))
    .slice(0, maxVisible)
  usageVisibleIds = visibleRows.map((r) => r.account.id)
  usageReady = true

  const model = {
    a: visibleRows.map((r) => {
      // 没有额度接口的供应商：中性展示，不当故障。
      const soft = softQuotaError(r.quota.error)
      const failed = r.quota.error !== undefined && !soft
      return {
        title: r.account.label || `账号 ${r.index + 1}`,
        sub: `${mask(r.account.token)} · ${r.account.group}`,
        // 查不到余额就一句「未查询到余额」，别把原始错误码摊在账号页。
        remain: failed ? '未查询到余额' : soft ? '未查询到余额' : fmt(r.quota.remaining),
        limit: r.quota.limit === null || r.quota.limit === undefined ? '—' : fmt(r.quota.limit),
        used: r.quota.used === null || r.quota.used === undefined ? '—' : fmt(r.quota.used),
        reset: clock(r.quota.reset),
        pct: r.pct === null ? 0 : Math.round(r.pct * 10) / 10,
        tone: failed ? 'bad' : soft ? 'good' : r.pct !== null && r.pct < 15 ? 'warn' : 'good',
        caption: failed ? '未查询到余额' : soft ? '未查询到余额' : `剩 ${fmt(r.quota.remaining)} / ${fmt(r.quota.limit)}`,
        models: r.account.models.length,
      }
    }),
    total: totalKnown ? fmt(totalRemaining) : '—',
    stale: errors === rows.length && rows.length > 0 ? 'bad' : errors > 0 ? 'warn' : 'good',
    accounts: rows.length,
    hidden: Math.max(0, rows.length - visibleRows.length),
  }
  return model
}

function stripText(model, zh) {
  const n = model.a.length
  if (n === 0) {
    if (model.accounts > 0) return { text: zh ? '余量 未查到' : 'Quota: —', tone: 'muted' }
    return { text: zh ? '余量 未配置' : 'Quota: none', tone: 'muted' }
  }
  if (n === 1) {
    const row = model.a[0]
    return {
      text: (zh ? '余量 ' : 'Left ') + model.total,
      tone: row.tone === 'bad' ? 'bad' : row.tone === 'warn' ? 'warn' : undefined,
    }
  }
  return {
    text: (zh ? '余量 ' : 'Left ') + (model.total === '—' ? '—' : model.total) + (zh ? ` · ${n}个` : ` · ${n}`),
    tone: model.stale === 'bad' ? 'bad' : undefined,
  }
}

/* ---------- 视图 ---------- */

/** 手机上「正在编辑哪个账号的哪一块」：`{ id, mode }`，mode 是 'edit' 或 'model'。 */
let target = { id: '', mode: '' }

/**
 * 「在线更新」的界面状态。更新在后台跑，状态只存在本进程内；结果同时由
 * 面板里的 callout 显示，不依赖 3 秒/60 秒的 pending 效果窗口。
 */
const updateUi = { prompt: false, busy: false, notice: undefined }

function buildView(accounts, caps) {
  const zh = !String(caps?.locale ?? 'zh').startsWith('en')
  const t = (z, e) => (zh ? z : e)
  const children = []

  children.push({
    type: 'row',
    children: [
      { type: 'metric', label: t('合计剩余', 'Total left'), value: { $: 'data.total' }, tone: { $: 'data.stale' } },
      { type: 'metric', label: t('账号', 'Accounts'), value: { $: 'data.count' } },
    ],
  })

  if (updateUi.busy || updateUi.notice !== undefined) {
    const notice = updateUi.notice ?? { tone: 'info', text: t('正在检查并更新…', 'Checking & updating…') }
    children.push({ type: 'callout', tone: notice.tone ?? 'info', text: notice.text })
  }
  if (updateUi.prompt && !updateUi.busy) {
    children.push({
      type: 'callout',
      tone: 'warn',
      text: t(
        '确认在线更新吗？将下载并校验最新版本，安装完成后需要重启 App。',
        'Update online? The newest release will be downloaded and verified. Restart the app after installation.',
      ),
    })
    children.push({
      type: 'confirm',
      id: 'updatePlugin',
      confirmLabel: t('确认更新', 'Update'),
      cancelLabel: t('取消', 'Cancel'),
    })
  }

  if (accounts.length === 0) {
    children.push({
      type: 'emptyState',
      title: t('还没有账号', 'No account yet'),
      message: t(
        '到「模型路由」面板里添加账号：填 Token 和模型 ID，加完这里就能看到额度。',
        'Add an account in the Model routes panel: fill a token and a model id, then its quota shows up here.',
      ),
    })
  }

  // 只展示查得到余额的账号，并按显示上限截断；索引必须与快照里的 data.a 一致。
  let visibleAccounts = []
  if (accounts.length > 0) {
    if (!usageReady || !Array.isArray(usageVisibleIds)) {
      children.push({ type: 'text', tone: 'muted', text: t('正在读取余额…', 'Loading quota…') })
    } else {
      const order = new Map(usageVisibleIds.map((id, idx) => [id, idx]))
      visibleAccounts = accounts
        .filter((a) => order.has(a.id))
        .sort((a, b) => order.get(a.id) - order.get(b.id))
        .slice(0, readPrefs().maxVisibleAccounts)
      if (visibleAccounts.length === 0) {
        children.push({
          type: 'text',
          tone: 'muted',
          text: t('当前没有查到余额的账号。', 'No account is showing a quota right now.'),
        })
      }
    }
  }

  visibleAccounts.forEach((a, i) => {
    // 这一页只看额度：所有表单都在「模型路由」面板里，这里连按钮都不放。
    const modelPairs = a.models.map((m) => [`${a.label}-${m.id}`, LEVEL_LABEL[m.top] ?? m.top])
    children.push({
      type: 'collapsible',
      label: { $: `data.a[${i}].title` },
      // 默认收起：账号多时不用一路往下滑才能看到别的区块。
      expanded: visibleAccounts.length <= 2,
      children: [
        { type: 'progress', value: { $: `data.a[${i}].pct` }, max: 100, tone: { $: `data.a[${i}].tone` }, caption: { $: `data.a[${i}].caption` } },
        { type: 'keyValue', items: [
          [t('归类', 'Group'), a.group],
          [t('剩余', 'Left'), { $: `data.a[${i}].remain` }],
        ] },
        ...(modelPairs.length > 0 ? [{ type: 'keyValue', items: modelPairs }] : [{ type: 'text', tone: 'muted', text: t('这个账号还没加模型', 'No model on this account yet') }]),
      ],
    })
  })

  // 只读页：一行刷新 + 一行指路，其余全部在「模型路由」面板。
  // 等待确认/更新期间不再重复放「在线更新」按钮；确认按钮本身也走 updatePlugin。
  const actionItems = [{ label: t('刷新额度', 'Refresh'), icon: 'refresh', style: 'primary', action: { id: 'refreshAll' } }]
  if (!updateUi.prompt && !updateUi.busy) {
    actionItems.push({ label: t('在线更新', 'Update online'), icon: 'download', action: { id: 'updatePlugin' } })
  }
  children.push({
    type: 'actions',
    items: actionItems,
  })
  // 说明只留一句，别让账号页被大段文字撑长。
  children.push({
    type: 'text',
    tone: 'muted',
    text: t(
      '改账号、换 Token、加模型请到「模型路由」。',
      'Edit accounts, tokens and models in Model routes.',
    ),
  })

  return { v: 2, type: 'stack', title: t(`剩余额度 · v${VERSION}`, `Quota · v${VERSION}`), children }
}

/** 手机端「局域网分享」面板：发起/停止分享 + 发现附近设备并手动导入。 */
function buildLanView(caps) {
  const zh = !String(caps?.locale ?? 'zh').startsWith('en')
  const t = (z, e) => (zh ? z : e)
  const lan = discovery()
  const status = lan.status()
  const shares = activeShares()
  const nearby = lan.nearbyList()
  const children = []
  children.push({
    type: 'row',
    children: [
      { type: 'metric', label: t('本机分享', 'Sharing'), value: String(shares.length) },
      { type: 'metric', label: t('附近设备', 'Nearby'), value: String(nearby.length) },
    ],
  })
  if (!status.available && status.error !== '') {
    children.push({
      type: 'callout',
      tone: 'warn',
      text: t(
        `局域网发现不可用：${status.error}。可以继续用手动链接。`,
        `LAN discovery unavailable: ${status.error}. Manual links still work.`,
      ),
    })
  }
  for (const share of shares) {
    const link = share.urls[0] ?? ''
    const localOnly = /^http:\/\/127\./.test(link)
    children.push({
      type: 'collapsible',
      label: t('本机正在分享', 'Sharing from this device'),
      expanded: true,
      children: [
        {
          type: 'keyValue',
          items: [
            [t('链接', 'Link'), link],
            [t('到期', 'Expires'), clock(new Date(share.expiresAt).toISOString())],
            [t('设备', 'Device'), share.device],
          ],
        },
        ...(localOnly
          ? [{ type: 'text', tone: 'muted', text: t('没找到局域网地址，只能本机访问。', 'No LAN address; local only.') }]
          : []),
        {
          type: 'actions',
          items: [
            { label: t('复制链接', 'Copy link'), icon: 'copy', action: { id: 'copyShare', args: { url: link } } },
            { label: t('停止分享', 'Stop'), icon: 'stop', action: { id: 'stopShare', args: { instance: share.instance } } },
          ],
        },
      ],
    })
  }
  if (shares.length === 0) {
    children.push({
      type: 'text',
      tone: 'muted',
      text: t('还没有分享。点「发起分享」后，别的设备点「搜索附近」才能找到你。', 'Not sharing. Tap Start share first; other devices find you by tapping Search nearby.'),
    })
  }
  if (nearby.length === 0) {
    children.push({
      type: 'text',
      tone: 'muted',
      text: t('还没有搜索。点「搜索附近」看看谁在分享。', 'Not searched yet. Tap Search nearby to look for shares.'),
    })
  }
  for (const item of nearby) {
    const minutes = Math.max(0, Math.ceil((item.expiresAt - Date.now()) / 60_000))
    children.push({
      type: 'collapsible',
      label: item.device === '' ? item.address : item.device,
      expanded: true,
      children: [
        {
          type: 'keyValue',
          items: [
            [t('地址', 'Address'), item.address],
            [t('平台', 'Platform'), item.platform === 'dsh-go' ? t('手机', 'Phone') : t('电脑', 'Desktop')],
            [t('剩余', 'Left'), t(`${minutes} 分钟`, `${minutes} min`)],
          ],
        },
        {
          type: 'actions',
          items: [
            { label: t('导入这个分享', 'Import'), icon: 'download', action: { id: 'importNearby', args: { id: item.id } } },
          ],
        },
      ],
    })
  }
  children.push({
    type: 'actions',
    items: [
      { label: t('发起分享', 'Start share'), icon: 'share', style: 'primary', action: { id: 'startShare' } },
      { label: t('搜索附近', 'Search nearby'), icon: 'refresh', action: { id: 'refreshNearby' } },
      { label: t('停止全部分享', 'Stop all'), icon: 'stop', action: { id: 'stopAll' } },
    ],
  })
  children.push({
    type: 'text',
    tone: 'muted',
    text: t(
      '双方都要动手：这边点「发起分享」，对方点「搜索附近」才会互相看到；导入前不会读取任何文件。分享 15 分钟或下载 5 次后自动停止。',
        'Nothing is discovered until you search, and nothing is fetched until you tap Import. A share stops after 15 minutes or 5 downloads.',
    ),
  })
  return { v: 2, type: 'stack', title: t(`局域网分享 · v${VERSION}`, `LAN sharing · v${VERSION}`), children }
}

/* ---------- 处理 ---------- */

/**
 * 表单提交的载荷形状由 App 决定，这里按已知形态全都兼容一遍：
 * 扁平 `{newToken}`、`{data:{newToken}}`、`{fields|values:{…}}`、
 * `[{name,value}]` / `[[key,value]]`、以及带 `data.` 前缀的键。
 */
function collectForm(value, out, depth = 0) {
  if (depth > 4 || value === null || value === undefined) return out
  if (Array.isArray(value)) {
    for (const item of value) {
      if (Array.isArray(item) && item.length === 2) collectForm({ [String(item[0])]: item[1] }, out, depth + 1)
      else collectForm(item, out, depth + 1)
    }
    return out
  }
  if (typeof value !== 'object') return out
  // { name: 'newToken', value: '…' } 这种成对描述：整条当成一次赋值，别拆开。
  const alias = value.name ?? value.key ?? value.field ?? value.id
  if (typeof alias === 'string' && typeof value.value !== 'object') {
    const key = alias.replace(/^data\./, '').replace(/[_\s-]/g, '').toLowerCase()
    const v = value.value
    if ((typeof v === 'string' || typeof v === 'number') && out[key] === undefined) {
      out[key] = String(v)
      return out
    }
  }
  for (const [rawKey, v] of Object.entries(value)) {
    const key = String(rawKey).replace(/^data\./, '').replace(/[_\s-]/g, '').toLowerCase()
    if (typeof v === 'string' || typeof v === 'number') {
      if (out[key] === undefined) out[key] = String(v)
      continue
    }
    if (v && typeof v === 'object' && typeof v.value !== 'undefined') {
      const inner = String(v.name ?? v.key ?? v.field ?? v.id ?? '')
        .replace(/^data\./, '').replace(/[_\s-]/g, '').toLowerCase()
      const target = inner !== '' ? inner : key
      if (typeof v.value !== 'object' && out[target] === undefined) out[target] = String(v.value)
    }
    collectForm(v, out, depth + 1)
  }
  return out
}

function readForm(event) {
  const map = collectForm(event?.value, {})
  // 兜底：App 只把 token 当一个裸字符串回传时也能用。
  if (map.newtoken === undefined && typeof event?.value === 'string' && event.value.trim() !== '') {
    map.newtoken = event.value.trim()
  }
  const pick = (...names) => {
    for (const n of names) {
      const v = map[n]
      if (typeof v === 'string' && v.trim() !== '') return v.trim()
    }
    return ''
  }
  return {
    label: pick('newlabel', 'label', 'name', 'title').slice(0, 24),
    group: pick('newgroup', 'group', 'category').slice(0, 16),
    base: pick('newbase', 'base', 'baseurl', 'address', 'url'),
    token: pick('newtoken', 'token', 'apikey', 'key'),
    modelId: pick('newmodel', 'modelid', 'model'),
    top: pick('newtop', 'top', 'effort'),
    path: pick('path', 'file', 'filepath', 'filename'),
  }
}

function idOf(event) {
  const v = event?.value
  if (typeof v === 'string') return v
  if (v && typeof v === 'object') return typeof v.id === 'string' ? v.id : null
  return null
}

/** 账号表单的字段名里带了账号 id（`data.m.<uuid>.label`）；从中取出 id 和字段值。 */
function accountFields(event) {
  const map = collectForm(event?.value, {})
  const accounts = readAccounts()
  const out = new Map()
  for (const [key, value] of Object.entries(map)) {
    // collectForm 会把 key 规整成小写并去掉横线，所以这里按 `m.<id>.<field>` 松匹配。
    const m = /(?:^|\.)m\.([^.]+)\.(label|group|base|token|model|modelid|top)$/i.exec(key)
    if (m === null) continue
    const id = matchAccountId(m[1], accounts)
    if (id === '') continue
    const row = out.get(id) ?? {}
    row[m[2].toLowerCase()] = value
    out.set(id, row)
  }
  return out
}

export function apply(ctx) {
  ctx.inject(['dshGo'], (ctx) => {
    // 附近设备变化时让面板自动重画；后台广播本身不会触发导入。
    const lan = discovery()
    let lanTimer
    const offLan = lan.onChange(() => {
      if (lanTimer !== undefined) return
      lanTimer = setTimeout(() => {
        lanTimer = undefined
        try { ctx.dshGo.refresh('lan') } catch {}
      }, 300)
      lanTimer.unref?.()
    })
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => () => {
        offLan()
        if (lanTimer !== undefined) clearTimeout(lanTimer)
      }, 'local-quota: lan refresh')
    }

    // 状态条：一行剩余额度
    ctx.dshGo.strip('quota', (scope, emit, caps) => {
      const zh = !String(caps?.locale ?? 'zh').startsWith('en')
      let stopped = false
      const tick = async () => {
        try {
          const model = await snapshot()
          if (!stopped) emit(stripText(model, zh))
        } catch {
          if (!stopped) emit({ text: zh ? '余量 读取失败' : 'Quota: error', tone: 'bad' })
        }
      }
      tick()
      const timer = setInterval(tick, 60_000)
      return () => { stopped = true; clearInterval(timer) }
    })

    const refreshUsage = () => {
      try { ctx.dshGo.refresh('usage') } catch { /* 插件正在被卸载时无法刷新 */ }
    }

    /** 直接覆盖插件文件（只在宿主没有插件管理器时使用）。 */
    const installDirect = async (plan) => {
      const hmr = typeof ctx.get === 'function' ? ctx.get('hmr') : undefined
      const applyPlan = () => installDownloadedUpdate(plan)
      if (hmr !== undefined && hmr !== null && typeof hmr.runExclusive === 'function') {
        // 避免写到一半时自动重载读到混合版本。
        return hmr.runExclusive(applyPlan)
      }
      return applyPlan()
    }

    /**
     * 后台执行更新，不占用 native invoke 的 pending 窗口。
     * 状态通过 updateUi -> buildView() -> refresh('usage') 推回面板。
     */
    const runUpdate = async (zh) => {
      try {
        const plan = await downloadUpdate({ platform: 'dsh-go' })
        if (!plan.updated) {
          updateUi.notice = { tone: 'good', text: zh ? `已是最新版本 v${plan.current}` : `Already on v${plan.current}` }
          return
        }
        const manager = typeof ctx.get === 'function' ? ctx.get('pluginManager') : undefined
        let result
        if (typeof manager?.installBundle === 'function') {
          try {
            const installed = await installWithPluginManager(manager, plan)
            result = {
              updated: true,
              current: plan.current,
              latest: plan.latest,
              platform: plan.platform,
              restartRequired: true,
              asset: plan.entry.asset,
              ...installed,
            }
          } catch (error) {
            const message = String(error?.message ?? error)
            if (!/already-installed/i.test(message)) throw error
            // 有 HMR 的宿主会拒绝安装到已存在的同名依赖；才回退到旧的直接写文件方式。
            result = await installDirect(plan)
          }
        } else {
          result = await installDirect(plan)
        }
        updateUi.notice = {
          tone: 'good',
          text: result.updated
            ? (zh ? `已更新到 v${result.latest}，请重启 App 后生效` : `Updated to v${result.latest}; restart the app`)
            : (zh ? `已是最新版本 v${result.current}` : `Already on v${result.current}`),
        }
      } catch (error) {
        const reason = String(error?.message ?? error).slice(0, 160)
        ctx.logger?.warn?.(`local-quota: 在线更新失败 ${reason}`)
        updateUi.notice = { tone: 'bad', text: (zh ? '更新失败：' : 'Update failed: ') + reason }
      } finally {
        updateUi.busy = false
        refreshUsage()
      }
    }

    // 面板
    ctx.dshGo.panel('usage', {
      view: (scope, caps) => buildView(readAccounts(), caps),
      data: (scope, emit, caps) => {
        let stopped = false
        const zh = !String(caps?.locale ?? 'zh').startsWith('en')
        const push = async (maxAge) => {
          try {
                const model = await snapshot(undefined, maxAge)
                if (stopped) return
                emit({ ...model, count: String(model.a.length) })
                // 可见账号变了（首次读取/余额回来了/上限设置变了）就刷新一次视图。
                const key = model.a.map((item) => `${item.title}|${item.remain}|${item.caption}`).join('\n')
                if (key !== lastUsageViewKey) {
                  lastUsageViewKey = key
                  refreshUsage()
                }
          } catch {
            if (!stopped) emit({ error: zh ? '读取失败' : 'Failed' })
          }
        }
        push(30_000)
        const timer = setInterval(() => push(CACHE_MS), 60_000)
        return () => { stopped = true; clearInterval(timer) }
      },
      actions: {
        /** 重新探测所有账号的额度。 */
        refreshAll(scope, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          return {
            pending: { label: zh ? '正在刷新' : 'Refreshing', timeoutMs: 30_000 },
            result: async (signal) => {
                const model = await snapshot(signal, 0)
                refreshUsage()
                return {
                toast: zh ? '已刷新' : 'Refreshed',
                patch: { ...model, count: String(model.a.length) },
              }
            },
          }
        },

        /**
         * 在线更新：先出确认视图；确认后下载、校验、安装，结果写回面板。
         * 不返回 pending，避免 60 秒的延后结果窗口（手机网络/插件管理器都可能更慢）。
         */
        updatePlugin(scope, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const confirmed = event?.value?.confirmed
          if (confirmed === false) {
            if (updateUi.busy) return undefined
            updateUi.prompt = false
            updateUi.notice = undefined
            return { refresh: true }
          }
          if (confirmed !== true) {
            if (updateUi.busy) return undefined
            updateUi.prompt = true
            updateUi.notice = undefined
            return { refresh: true }
          }
          if (updateUi.busy) return undefined
          updateUi.prompt = false
          updateUi.busy = true
          updateUi.notice = { tone: 'info', text: zh ? '正在检查并更新…' : 'Checking & updating…' }
          void runUpdate(zh)
          return {
            refresh: true,
            toast: zh ? '正在检查更新' : 'Checking for updates',
          }
        },
      },
    })

    /** 局域网分享：手机也能发起，也能发现电脑/手机发起的分享并手动导入。 */
    ctx.dshGo.panel('lan', {
      view: (scope, caps) => buildLanView(caps),
      actions: {
        startShare: async (scope, event) => {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const t = (z, e) => (zh ? z : e)
          const accounts = readAccounts()
          if (accounts.length === 0) return { toast: t('还没有账号可分享', 'No account to share') }
          try {
            const live = await startShare({
              body: JSON.stringify(packAccounts(accounts), null, 2),
              name: EXPORT_NAME,
              platform: 'dsh-go',
              device: defaultDevice('dsh-go'),
            })
            const localOnly = /^http:\/\/127\./.test(live.urls[0] ?? '')
            return {
              toast: localOnly ? t('已开始分享（仅本机）', 'Sharing (local only)') : t('已开始分享，附近设备可发现', 'Sharing; nearby devices can find you'),
              refresh: true,
            }
          } catch (error) {
            return { toast: t('分享失败：', 'Share failed: ') + String(error?.message ?? error).slice(0, 20) }
          }
        },

        /** 搜索附近：只有点这一下才发探测，不常驻广播。 */
        refreshNearby: (scope, event) => {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const t = (z, e) => (zh ? z : e)
          return {
            pending: { label: t('正在搜索', 'Searching'), timeoutMs: 10_000 },
            result: async (signal) => {
              try {
                const found = await search({ signal })
                try { ctx.dshGo.refresh('lan') } catch {}
                return {
                  toast: found.length === 0
                    ? t('没有发现在分享的设备', 'No sharing device found')
                    : t(`发现 ${found.length} 台在分享`, `${found.length} sharing device(s)`),
                }
              } catch (error) {
                return { toast: t('搜索失败：', 'Search failed: ') + String(error?.message ?? error).slice(0, 20) }
              }
            },
          }
        },

        stopShare: (scope, event) => {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const id = String(event?.value?.instance ?? '')
          if (stopShare(id)) return { toast: zh ? '已停止分享' : 'Sharing stopped', refresh: true }
          return { toast: zh ? '没找到这次分享' : 'No such share' }
        },

        stopAll: (scope, event) => {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          let count = 0
          for (const share of activeShares()) if (stopShare(share.instance)) count += 1
          return { toast: zh ? `已停止 ${count} 个分享` : `Stopped ${count} share(s)`, refresh: true }
        },

        copyShare: (scope, event) => {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const url = String(event?.value?.url ?? '')
          if (url === '') return { toast: zh ? '没有链接' : 'No link' }
          return { copy: url, toast: zh ? '已复制链接' : 'Link copied' }
        },

        importNearby: (scope, event) => {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const t = (z, e) => (zh ? z : e)
          const id = String(event?.value?.id ?? '')
          if (id === '') return { toast: t('没找到这个分享', 'No such share') }
          return {
            pending: { label: zh ? '正在导入' : 'Importing', timeoutMs: 15_000 },
            result: async (signal) => {
              try {
                const found = await discovery().fetchShare(id, { signal })
                const r = importAccounts(found.pack)
                try { ctx.dshGo.refresh('lan') } catch {}
                try { ctx.dshGo.refresh('routes') } catch {}
                return {
                  toast: r.added > 0
                    ? t(`导入 ${r.added} 个，共 ${r.total} 个`, `${r.added} added, ${r.total} total`)
                    : t('账号都已在列表里', 'All accounts already present'),
                }
              } catch (error) {
                return { toast: (zh ? '导入失败：' : 'Import failed: ') + String(error?.message ?? error).slice(0, 20) }
              }
            },
          }
        },
      },
    })
  })
}
