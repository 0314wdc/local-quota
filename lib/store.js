/**
 * 账号存储：一个账号 = 显示名 + 归类 + 接口 + Token + 模型清单。
 *
 * 手机原生面板（lib/native.js）、网页面板（lib/host.js + client.js）和模型选择器
 * （lib/adapter.js）读写的都是这一份 $DSH_HOME/quota-accounts.json，所以配置只配一次。
 *
 * 记录形状：
 *   { id, label, group, base, token, models: [{ id, name, top }] }
 *
 * 旧版本只写 { label, base, token }：读的时候补 group='XHH'、models=[]，未知字段原样留着，
 * 这样两个界面轮流保存也不会互相抹掉对方的字段。
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** 选择器里的归类名：同一归类下的账号挤进同一个分组。 */
export const DEFAULT_GROUP = 'XHH'
/** 默认接口地址（100 万额度那家的 OpenAI 兼容口）。 */
export const DEFAULT_BASE = 'https://100milionseek.top/v1'
/** 思考档位，从低到高；pi-ai 与网关都认这套词。 */
export const LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
export const LEVEL_LABEL = {
  off: 'off 关',
  minimal: 'minimal 极低',
  low: 'low 低',
  medium: 'medium 中',
  high: 'high 高',
  xhigh: 'xhigh 极高',
  max: 'max 最高',
}
export const MAX_ACCOUNTS = 8
export const MAX_MODELS = 8
export const EXPORT_NAME = 'quota-accounts.json'
/** 插件版本，面板里显示出来，方便确认装的是哪一版。 */
export const VERSION = '1.4.5'

/**
 * 导出 / 导入的候选目录。
 *
 * 手机浏览器下载默认落在 `/sdcard/Download`，所以那里也找；找不到再看 DSH 自己的
 * exports。写文件时按顺序取第一个能写的。
 */
const EXPORT_DIRS = [
  '/sdcard/Download/DSH-Go',
  '/storage/emulated/0/Download/DSH-Go',
  '/sdcard/Download',
  '/storage/emulated/0/Download',
  join(dshHome(), 'exports'),
]

function dshHome() {
  return process.env.DSH_HOME ?? join(homedir(), '.dsh')
}

/** 导入时会自动去找的完整路径清单（提示里给用户看）。 */
export function importCandidates() {
  return EXPORT_DIRS.map((dir) => join(dir, EXPORT_NAME))
}

export function dataFile() {
  return join(dshHome(), 'quota-accounts.json')
}

/** 更早的布局，只在主文件为空时迁移一次。 */
function legacyFiles() {
  return [join(dshHome(), 'quota-plugin', 'accounts.json'), join(dshHome(), 'quota-plugin', 'routes.json')]
}

/** 只认 http(s)，砍掉尾部斜杠；非法值回落到默认接口。 */
export function trimBase(value) {
  const text = String(value ?? '').trim()
  if (text === '') return DEFAULT_BASE
  let url
  try {
    url = new URL(text)
  } catch {
    return DEFAULT_BASE
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return DEFAULT_BASE
  const tail = url.pathname.replace(/\/+$/, '')
  return `${url.origin}${tail === '' ? '/v1' : tail}`
}

/** Token 只校验字符集与长度，具体有效性交给 /models 探测。 */
export function validToken(value) {
  return /^[A-Za-z0-9._:-]{8,200}$/.test(String(value ?? '').trim())
}

function levelOf(value) {
  return LEVELS.includes(value) ? value : 'max'
}

function text(value, max) {
  return String(value ?? '').trim().slice(0, max)
}

/** 一条模型记录；ID 为空的一律丢掉。 */
function shapeModel(m, fallbackTop) {
  if (m === null || typeof m !== 'object') return null
  const id = text(m.id ?? m.modelId ?? m.model, 80)
  if (id === '') return null
  return {
    id,
    name: text(m.name ?? m.modelName, 60) || id,
    top: levelOf(m.top ?? m.effort ?? m.reasoningEffort ?? fallbackTop),
  }
}

/** 归一化一条账号记录；没有 Token 的丢掉（配额探测和模型调用都需要它）。 */
export function shapeAccount(a, index = 0) {
  if (a === null || typeof a !== 'object') return null
  const token = String(a.token ?? a.apiKey ?? a.key ?? '').trim()
  if (token === '') return null
  const models = Array.isArray(a.models) ? a.models.map((m) => shapeModel(m, a.top ?? a.effort)).filter((m) => m !== null) : []
  return {
    id: typeof a.id === 'string' && a.id !== '' ? a.id : randomUUID(),
    label: text(a.label ?? a.name, 40) || `账号 ${index + 1}`,
    group: text(a.group ?? a.category ?? a.displayName, 24) || DEFAULT_GROUP,
    base: trimBase(a.base ?? a.baseURL ?? a.url),
    token,
    models: models.slice(0, MAX_MODELS),
  }
}

function readFileAccounts(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.accounts) ? parsed.accounts : []
    return list.map((a, i) => shapeAccount(a, i)).filter((a) => a !== null)
  } catch {
    return []
  }
}

let migrated = false

/** 读账号；主文件为空时试一次旧布局，顺手迁移过去。 */
export function readAccounts() {
  let list = readFileAccounts(dataFile())
  if (list.length === 0 && !migrated) {
    migrated = true
    for (const file of legacyFiles()) {
      const old = readFileAccounts(file)
      if (old.length > 0) {
        list = old
        try {
          writeAccounts(old)
        } catch {
          /* 迁移失败不影响本次读取 */
        }
        break
      }
    }
  }
  return list.slice(0, MAX_ACCOUNTS)
}

/** 原子写：先写临时文件再 rename，权限 600（里面有明文 Token）。 */
export function writeAccounts(accounts) {
  const file = dataFile()
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ accounts }, null, 2), { mode: 0o600 })
  try {
    chmodSync(tmp, 0o600)
  } catch {
    /* Windows 上 chmod 基本是空操作 */
  }
  renameSync(tmp, file)
  return file
}

/* ---------- 归类 ---------- */

/** 归类的稳定路由 id：英文名直接用它，中文名用摘要，保证同一名字永远同一个 id。 */
export function routeIdFor(name) {
  const raw = String(name ?? '').trim() || DEFAULT_GROUP
  const slug = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (slug !== '' && /^[a-z]/.test(slug)) return `lq-${slug.slice(0, 30)}`
  let hash = 0
  for (const ch of raw) hash = (hash * 33 + ch.codePointAt(0)) % 0xffffffff
  return `lq-${hash.toString(36)}`
}

/** 把账号按归类聚合，路由 id 冲突时加后缀（"XHH" 与 "xhh" 这种）。 */
export function groupAccounts(accounts) {
  const groups = new Map()
  for (const account of accounts) {
    const name = account.group === '' ? DEFAULT_GROUP : account.group
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name).push(account)
  }
  const used = new Set()
  const out = []
  for (const [name, list] of groups) {
    let route = routeIdFor(name)
    if (used.has(route)) {
      for (let i = 2; i < 100; i++) {
        if (!used.has(`${route}-${i}`)) {
          route = `${route}-${i}`
          break
        }
      }
    }
    used.add(route)
    out.push({ name, route, accounts: list })
  }
  out.sort((a, b) => a.name.localeCompare(b.name))
  return out
}

/* ---------- 增删改 ---------- */

/**
 * 从表单字段名里带出来的账号 id 找回真实 id。
 *
 * 手机端会把字段名规范化（去掉 `data.` 前缀、去横线、转小写），所以 `m.<uuid>.label`
 * 拿回来的 uuid 已经没有横线了；这里按「只留字母数字 + 小写」比对。
 */
export function matchAccountId(raw, accounts = readAccounts()) {
  const key = String(raw ?? '').replace(/[^0-9a-z]/gi, '').toLowerCase()
  if (key === '') return ''
  for (const account of accounts) {
    if (account.id === raw) return account.id
    if (account.id.replace(/[^0-9a-z]/gi, '').toLowerCase() === key) return account.id
  }
  return ''
}

/** 加账号：Token 重复直接拒，模型清单至少一条才进选择器。 */
export function addAccount(input) {
  const accounts = readAccounts()
  if (accounts.length >= MAX_ACCOUNTS) throw new Error(`最多 ${MAX_ACCOUNTS} 个账号`)
  const token = String(input?.token ?? '').trim()
  if (!validToken(token)) throw new Error('Token 格式不对')
  if (accounts.some((a) => a.token === token)) throw new Error('这个 Token 已经加过了')
  const account = shapeAccount({
    ...input,
    token,
    id: randomUUID(),
    label: text(input?.label, 40) || `账号 ${accounts.length + 1}`,
    group: input?.group,
    base: input?.base,
    models: input?.models,
  })
  if (account === null) throw new Error('账号记录不完整')
  writeAccounts([...accounts, account])
  return account
}

/** 改一条账号的若干字段，id 不变。 */
export function updateAccount(id, patch) {
  const accounts = readAccounts()
  const index = accounts.findIndex((a) => a.id === id)
  if (index < 0) throw new Error('没有这个账号')
  // 空 Token 视为「不改」，否则会把账号的 Token 清掉。
  const nextToken = typeof patch?.token === 'string' && patch.token.trim() !== '' ? patch.token.trim() : accounts[index].token
  const merged = shapeAccount({ ...accounts[index], ...patch, id, token: nextToken })
  if (merged === null) throw new Error('改完之后 Token 为空')
  const next = [...accounts]
  next[index] = merged
  writeAccounts(next)
  return merged
}

export function removeAccount(id) {
  const accounts = readAccounts()
  const kept = accounts.filter((a) => a.id !== id)
  if (kept.length === accounts.length) throw new Error('没有这个账号')
  writeAccounts(kept)
  return accounts.find((a) => a.id === id)
}

/** 给一个账号加模型（同 ID 覆盖档位）。 */
export function addModel(accountId, input) {
  const accounts = readAccounts()
  const account = accounts.find((a) => a.id === accountId)
  if (account === undefined) throw new Error('没有这个账号')
  const model = shapeModel(input, input?.top)
  if (model === null) throw new Error('模型 ID 不能为空')
  const models = account.models.filter((m) => m.id !== model.id)
  if (models.length >= MAX_MODELS) throw new Error(`每个账号最多 ${MAX_MODELS} 个模型`)
  return updateAccount(accountId, { models: [...models, model] })
}

export function removeModel(accountId, modelId) {
  const accounts = readAccounts()
  const account = accounts.find((a) => a.id === accountId)
  if (account === undefined) throw new Error('没有这个账号')
  return updateAccount(accountId, { models: account.models.filter((m) => m.id !== modelId) })
}

/** 改一个模型的最高档位。 */
export function setModelTop(accountId, modelId, level) {
  if (!LEVELS.includes(level)) throw new Error('档位不认识')
  const accounts = readAccounts()
  const account = accounts.find((a) => a.id === accountId)
  if (account === undefined) throw new Error('没有这个账号')
  if (!account.models.some((m) => m.id === modelId)) throw new Error('这个账号没有该模型')
  const models = account.models.map((m) => (m.id === modelId ? { ...m, top: level } : m))
  return updateAccount(accountId, { models })
}

/** 批量归到一组。 */
export function groupAll(name) {
  const group = text(name, 24) || DEFAULT_GROUP
  const accounts = readAccounts()
  const changed = accounts.filter((a) => a.group !== group).length
  if (changed > 0) writeAccounts(accounts.map((a) => ({ ...a, group })))
  return { group, changed, total: accounts.length }
}

/* ---------- 导出 / 导入 ---------- */

/** 导出包：明文 Token，为了换设备能直接跑。 */
export function packAccounts(accounts) {
  return {
    format: 'dsh-quota-accounts',
    version: 2,
    exportedAt: new Date().toISOString(),
    accounts: accounts.map((a) => ({
      label: a.label,
      group: a.group,
      base: a.base,
      token: a.token,
      models: a.models.map((m) => ({ id: m.id, name: m.name, top: m.top })),
    })),
  }
}

export function exportAccounts(accounts) {
  const body = JSON.stringify(packAccounts(accounts), null, 2)
  for (const dir of EXPORT_DIRS) {
    try {
      mkdirSync(dir, { recursive: true })
      const file = join(dir, EXPORT_NAME)
      const tmp = `${file}.tmp`
      writeFileSync(tmp, body, { mode: 0o600 })
      renameSync(tmp, file)
      return file
    } catch {
      /* 试下一个目录 */
    }
  }
  return null
}

/** 在默认目录里找导出包（手机端「导入」不填路径时走这里）。 */
export function readExportFile() {
  for (const dir of EXPORT_DIRS) {
    const file = join(dir, EXPORT_NAME)
    if (!existsSync(file)) continue
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      if (parsed !== null && typeof parsed === 'object' && Array.isArray(parsed.accounts)) return { pack: parsed, file }
    } catch {
      /* 坏文件当没有 */
    }
  }
  return null
}

/**
 * 读一个指定路径的导出包（手机端手填路径用）。
 *
 * 只接受 `.json`、2MB 以内、能解析且带 `accounts` 的文件；其它情况抛错，由调用方把
 * 原因转成 toast。
 */
export function readExportAt(path) {
  const file = String(path ?? '').trim().replace(/^file:\/\//, '')
  if (file === '') throw new Error('先填文件路径')
  if (!/\.json$/i.test(file)) throw new Error('路径要以 .json 结尾')
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    throw new Error('读不到这个文件')
  }
  if (text.length > 2 * 1024 * 1024) throw new Error('文件太大')
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('不是合法的 JSON')
  }
  const rows = Array.isArray(parsed) ? parsed : parsed?.accounts
  if (!Array.isArray(rows)) throw new Error('不像是导出包（缺 accounts）')
  return { pack: Array.isArray(parsed) ? { accounts: parsed } : parsed, file }
}

/** 导入：按 Token 去重，其它追加。 */
/**
 * 导入账号。
 *
 * `mode`：
 *   - `'merge'`（默认）：按 Token 去重后追加，本地已有的账号一条不动。适合「把另一台设备的账号补过来」。
 *   - `'replace'`：先用导入的账号**替换**本地账号（覆盖导入），导入包里没有的本地账号会被删掉。
 *     这是破坏性操作，调用方（界面/IPC）必须先让用户确认。
 *
 * @returns {{ added: number, total: number, skipped: number, removed: number, mode: string }}
 */
export function importAccounts(pack, options = {}) {
  const mode = options?.mode === 'replace' ? 'replace' : 'merge'
  const rows = Array.isArray(pack?.accounts) ? pack.accounts : []
  if (rows.length === 0) throw new Error('文件里没有账号')
  const current = readAccounts()

  if (mode === 'replace') {
    const next = []
    for (const row of rows) {
      if (next.length >= MAX_ACCOUNTS) break
      const account = shapeAccount(row, next.length)
      if (account === null) continue
      if (next.some((a) => a.token === account.token)) continue
      next.push(account)
    }
    if (next.length === 0) throw new Error('文件里没有可用的账号')
    writeAccounts(next)
    return { added: next.length, total: next.length, skipped: 0, removed: current.length, mode }
  }

  const list = [...current]
  let added = 0
  let skipped = 0
  for (const row of rows) {
    if (list.length >= MAX_ACCOUNTS) break
    const account = shapeAccount(row, list.length)
    if (account === null) continue
    if (list.some((a) => a.token === account.token)) {
      skipped += 1
      continue
    }
    list.push(account)
    added += 1
  }
  if (added > 0) writeAccounts(list)
  return { added, total: list.length, skipped, removed: 0, mode }
}
