/**
 * 共享链接池：供应商网站 + 备注 + 可选关联账号。
 *
 * 为什么单独一个文件：账号文件 `quota-accounts.json` 里有明文 Token，而这里只有
 * 用户自己填的网址和备注，分开存可以各自独立读写、也不会因为链接写坏而影响账号。
 *
 * 存 `$DSH_HOME/quota-links.json`，形状：
 *   { "links": [ { "id", "name", "url", "note", "accountIds": [], "at" } ] }
 *
 * `accountIds` 是 `quota-accounts.json` 里的账号 id 列表（一条链接可以关联多个账号，
 * 比如同一个网站上挂了几个 key）。旧版本只写了单个 `accountId`，读的时候自动升级。
 * 账号被删掉后这里只留 id，读的时候由界面决定还显示不显示（不在这里做级联删除）。
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** 最多存多少条；够用又不至于把面板撑爆。 */
export const MAX_LINKS = 40
/** 一条链接最多关联几个账号。 */
export const MAX_LINK_ACCOUNTS = 8

export function linksFile() {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'quota-links.json')
}

function text(value, max) {
  return String(value ?? '').trim().slice(0, max)
}

/** 关联账号：去重、去掉空串、限个数；兼容旧的单个 `accountId`。 */
function shapeAccountIds(row) {
  const raw = Array.isArray(row?.accountIds)
    ? row.accountIds
    : typeof row?.accountId === 'string' && row.accountId !== ''
      ? [row.accountId]
      : []
  const out = []
  for (const item of raw) {
    const id = text(item, 64)
    if (id === '' || out.includes(id)) continue
    out.push(id)
    if (out.length >= MAX_LINK_ACCOUNTS) break
  }
  return out
}

/**
 * 只接受 http(s) 的绝对地址。
 *
 * 面板里这些链接是给用户点开的，所以挡掉 `javascript:` / `data:` 这类地址；
 * 返回 `{ url, host }`，`host` 用作没填名称时的默认标题。
 */
export function normalizeLinkUrl(value) {
  const raw = String(value ?? '').trim()
  if (raw === '') throw new Error('请填网址')
  if (raw.length > 500) throw new Error('网址太长')
  let url
  try {
    url = new URL(raw.includes('://') ? raw : `https://${raw}`)
  } catch {
    throw new Error('网址格式不对')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('只支持 http/https 网址')
  if (url.hostname === '') throw new Error('网址格式不对')
  return { url: url.toString(), host: url.hostname.replace(/^www\./i, '') }
}

/** 归一化一条记录；没有合法网址的一律丢掉。 */
function shapeLink(row, index) {
  if (row === null || typeof row !== 'object') return null
  let normalized
  try {
    normalized = normalizeLinkUrl(row.url)
  } catch {
    return null
  }
  return {
    id: typeof row.id === 'string' && row.id !== '' ? row.id : randomUUID(),
    name: text(row.name, 40) || normalized.host,
    url: normalized.url,
    note: text(row.note, 200),
    accountIds: shapeAccountIds(row),
    at: text(row.at, 40) || new Date().toISOString(),
  }
}

export function readLinks() {
  let parsed
  try {
    parsed = JSON.parse(readFileSync(linksFile(), 'utf8'))
  } catch {
    return []
  }
  const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.links) ? parsed.links : []
  return rows.map((row, i) => shapeLink(row, i)).filter((row) => row !== null).slice(0, MAX_LINKS)
}

/** 原子写（先写临时文件再 rename），权限 600。 */
export function writeLinks(links) {
  const file = linksFile()
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ links: links.slice(0, MAX_LINKS) }, null, 2), { mode: 0o600 })
  try {
    chmodSync(tmp, 0o600)
  } catch {
    /* Windows 上 chmod 基本是空操作 */
  }
  renameSync(tmp, file)
  return file
}

export function addLink(input) {
  const links = readLinks()
  if (links.length >= MAX_LINKS) throw new Error(`最多存 ${MAX_LINKS} 条链接`)
  const normalized = normalizeLinkUrl(input?.url)
  const row = {
    id: randomUUID(),
    name: text(input?.name, 40) || normalized.host,
    url: normalized.url,
    note: text(input?.note, 200),
    accountIds: shapeAccountIds(input),
    at: new Date().toISOString(),
  }
  writeLinks([...links, row])
  return row
}

export function updateLink(id, patch) {
  const links = readLinks()
  const index = links.findIndex((row) => row.id === id)
  if (index < 0) throw new Error('没有这条链接')
  const current = links[index]
  const normalized = patch?.url === undefined || String(patch.url).trim() === ''
    ? { url: current.url }
    : normalizeLinkUrl(patch.url)
  const next = {
    ...current,
    name: patch?.name === undefined ? current.name : text(patch.name, 40) || normalized.host || current.name,
    url: normalized.url,
    note: patch?.note === undefined ? current.note : text(patch.note, 200),
    accountIds: patch?.accountIds === undefined && patch?.accountId === undefined
      ? current.accountIds
      : shapeAccountIds({ accountIds: patch?.accountIds, accountId: patch?.accountId }),
  }
  const out = [...links]
  out[index] = next
  writeLinks(out)
  return next
}

export function removeLink(id) {
  const links = readLinks()
  const kept = links.filter((row) => row.id !== id)
  if (kept.length === links.length) throw new Error('没有这条链接')
  writeLinks(kept)
  return links.find((row) => row.id === id)
}

export function moveLink(id, delta) {
  const links = readLinks()
  const index = links.findIndex((row) => row.id === id)
  if (index < 0) throw new Error('没有这条链接')
  const target = index + (Number(delta) > 0 ? 1 : -1)
  if (target < 0 || target >= links.length) return links[index]
  const out = [...links]
  const [row] = out.splice(index, 1)
  out.splice(target, 0, row)
  writeLinks(out)
  return row
}
