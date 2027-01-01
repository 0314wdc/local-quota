/**
 * 显示偏好：目前只有「余额页最多显示几个账号」。
 *
 * 存 `$DSH_HOME/quota-prefs.json`，电脑网页和手机共用同一份。
 * 缺省值 / 非法值都回落到 6（账号上限是 8）。
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { MAX_ACCOUNTS } from './store.js'

export const DEFAULT_MAX_VISIBLE = 6

export function prefsFile() {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'quota-prefs.json')
}

function clampVisible(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return DEFAULT_MAX_VISIBLE
  return Math.min(MAX_ACCOUNTS, Math.max(1, Math.round(n)))
}

export function readPrefs() {
  try {
    const parsed = JSON.parse(readFileSync(prefsFile(), 'utf8'))
    if (parsed !== null && typeof parsed === 'object') {
      return { maxVisibleAccounts: clampVisible(parsed.maxVisibleAccounts) }
    }
  } catch {
    /* 没存过或文件坏了：用默认值 */
  }
  return { maxVisibleAccounts: DEFAULT_MAX_VISIBLE }
}

export function writePrefs(patch) {
  const current = readPrefs()
  const next = {
    ...current,
    ...(patch !== null && typeof patch === 'object' && patch.maxVisibleAccounts !== undefined
      ? { maxVisibleAccounts: clampVisible(patch.maxVisibleAccounts) }
      : {}),
  }
  const file = prefsFile()
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
  try {
    chmodSync(tmp, 0o600)
  } catch {
    /* Windows 上 chmod 基本是空操作 */
  }
  renameSync(tmp, file)
  return next
}
