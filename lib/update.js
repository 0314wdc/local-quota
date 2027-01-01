/**
 * 在线更新：从 GitHub Release 取「最新版本 → 当前平台资产」，校验后装进插件目录。
 *
 * 为什么不让用户自己选附件：手机 dsh-go 只认 `.tgz`（npm tarball），电脑手动安装用
 * `-desktop.zip`。所以流程是：
 *   1. GET /repos/<repo>/releases/latest
 *   2. 找到并下载 `<...>-manifest.json`，manifest.version 必须等于 release tag
 *   3. 平台 → manifest.platforms['dsh-go' | 'desktop'] → 资产名 + sha256
 *   4. 下载该资产、校验长度与 sha256、解包、校验包名/版本
 *   5. 备份当前插件目录 → 用新文件覆盖 → 重启后生效
 *
 * 只使用 Node 内置模块，不依赖 git / npm / zip / tar 命令（手机端也能跑）。
 * 下载地址只允许 GitHub 的官方主机（测试可传 fetchImpl/allowedHosts）。
 */
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, inflateRawSync } from 'node:zlib'
import { VERSION, dataFile } from './store.js'

export const UPDATE_REPO = '0314wdc/local-quota'
export const UPDATE_API_BASE = 'https://api.github.com'
export const UPDATE_PAGE = `https://github.com/${UPDATE_REPO}/releases/latest`

const UA = 'local-quota-updater/1.0'
const API_TIMEOUT_MS = 30_000
const DOWNLOAD_TIMEOUT_MS = 120_000
const MAX_ASSET_BYTES = 8 * 1024 * 1024
const MAX_FILES = 500
const MAX_TOTAL_BYTES = 20 * 1024 * 1024
const GITHUB_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
])

/** 当前是哪种宿主：手机 dsh-go 有 dshGo 桥接服务，电脑 Harness 没有。 */
export function platformOf(ctx) {
  try {
    const bridge = ctx?.get?.('dshGo')
    return bridge !== undefined && bridge !== null ? 'dsh-go' : 'desktop'
  } catch {
    return 'desktop'
  }
}

/** 给用户看的平台名。 */
export function platformLabel(platform) {
  return platform === 'dsh-go' ? '手机 dsh-go' : '电脑 DeepSeek Harness'
}

/* ---------- semver（只处理 x.y.z[-pre]） ---------- */

function parsedVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(value ?? '').trim())
  if (match === null) return undefined
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), pre: match[4] ?? '' }
}

/** a > b → 1；相等 → 0；a < b → -1。 */
export function compareVersions(a, b) {
  const left = parsedVersion(a)
  const right = parsedVersion(b)
  if (left === undefined || right === undefined) throw new Error(`版本号无法比较：${a} / ${b}`)
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1
  }
  if (left.pre === right.pre) return 0
  if (left.pre === '') return 1
  if (right.pre === '') return -1
  const lp = left.pre.split('.')
  const rp = right.pre.split('.')
  for (let i = 0; i < Math.max(lp.length, rp.length); i++) {
    if (lp[i] === undefined) return -1
    if (rp[i] === undefined) return 1
    if (lp[i] === rp[i]) continue
    const ln = /^\d+$/.test(lp[i])
    const rn = /^\d+$/.test(rp[i])
    if (ln && rn) return Number(lp[i]) > Number(rp[i]) ? 1 : -1
    return lp[i] > rp[i] ? 1 : -1
  }
  return 0
}

/* ---------- GitHub Release ---------- */

function combineSignal(signal, ms) {
  const timeout = AbortSignal.timeout(ms)
  return signal === undefined ? timeout : AbortSignal.any([signal, timeout])
}

function describeFetchError(error) {
  const name = error?.name
  if (name === 'TimeoutError' || name === 'AbortError') return '请求超时或被取消'
  return String(error?.message ?? error)
}

async function fetchJson(url, fetchImpl, signal) {
  let response
  try {
    response = await fetchImpl(url, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': UA },
      signal: combineSignal(signal, API_TIMEOUT_MS),
    })
  } catch (error) {
    throw new Error(`连不上 GitHub：${describeFetchError(error)}`)
  }
  if (!response.ok) {
    if (response.status === 404) throw new Error('GitHub 上找不到公开仓库或最新 Release')
    if (response.status === 403) throw new Error('GitHub API 被限流或拒绝访问，请稍后再试')
    throw new Error(`GitHub API 返回 HTTP ${response.status}`)
  }
  try {
    return await response.json()
  } catch {
    throw new Error('GitHub API 返回的不是合法 JSON')
  }
}

async function fetchAsset(asset, fetchImpl, allowedHosts, signal) {
  const raw = String(asset?.url ?? asset?.browser_download_url ?? '')
  if (raw === '') throw new Error('Release 资产缺少下载地址')
  let target
  try {
    target = new URL(raw)
  } catch {
    throw new Error('Release 资产下载地址无效')
  }
  if (target.protocol !== 'https:' && !(target.protocol === 'http:' && allowedHosts.has(target.hostname))) {
    throw new Error(`拒绝下载非 HTTPS 地址：${target.hostname}`)
  }
  if (!allowedHosts.has(target.hostname)) throw new Error(`拒绝从陌生主机下载：${target.hostname}`)
  let response
  try {
    response = await fetchImpl(raw, {
      headers: { accept: 'application/octet-stream', 'user-agent': UA },
      redirect: 'follow',
      signal: combineSignal(signal, DOWNLOAD_TIMEOUT_MS),
    })
  } catch (error) {
    throw new Error(`下载失败：${describeFetchError(error)}`)
  }
  if (!response.ok) throw new Error(`下载失败：HTTP ${response.status}`)
  try {
    const final = new URL(response.url ?? raw)
    if (!allowedHosts.has(final.hostname)) throw new Error(`重定向到陌生主机：${final.hostname}`)
  } catch (error) {
    if (String(error?.message ?? '').includes('陌生主机')) throw error
  }
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.length > MAX_ASSET_BYTES) throw new Error(`资产过大：${buffer.length} 字节`)
  if (Number.isInteger(asset?.size) && asset.size >= 0 && buffer.length !== asset.size) {
    throw new Error(`资产大小不符：期望 ${asset.size}，实际 ${buffer.length}`)
  }
  return buffer
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function findAsset(release, name) {
  const asset = (Array.isArray(release?.assets) ? release.assets : []).find((a) => a?.name === name)
  if (asset === undefined) throw new Error(`Release 里没有资产 ${name}`)
  return asset
}

/** 拉最新 Release + manifest，并校验 manifest 确实描述这个 tag。 */
export async function fetchLatestRelease(options = {}) {
  const repo = options.repo ?? UPDATE_REPO
  const apiBase = options.apiBase ?? UPDATE_API_BASE
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const allowedHosts = options.allowedHosts ?? GITHUB_HOSTS
  if (typeof fetchImpl !== 'function') throw new Error('当前环境没有 fetch，无法在线更新')
  const release = await fetchJson(`${apiBase}/repos/${repo}/releases/latest`, fetchImpl, options.signal)
  const tag = String(release?.tag_name ?? '')
  const version = parsedVersion(tag)
  if (version === undefined) throw new Error(`最新 Release 的 tag 不是版本号：${tag}`)
  if (release.draft === true || release.prerelease === true) throw new Error('最新 Release 还是草稿或预发布版')
  const manifestAsset = (Array.isArray(release.assets) ? release.assets : []).find(
    (a) => typeof a?.name === 'string' && a.name.endsWith('-manifest.json'),
  )
  if (manifestAsset === undefined) throw new Error('最新 Release 缺少平台清单（-manifest.json），不会盲选附件')
  const manifestBuffer = await fetchAsset(manifestAsset, fetchImpl, allowedHosts, options.signal)
  if (typeof manifestAsset.digest === 'string' && manifestAsset.digest.startsWith('sha256:')) {
    if (manifestAsset.digest.slice(7) !== sha256(manifestBuffer)) throw new Error('平台清单的 sha256 不符')
  }
  let manifest
  try {
    manifest = JSON.parse(manifestBuffer.toString('utf8'))
  } catch {
    throw new Error('平台清单不是合法 JSON')
  }
  if (manifest?.name !== 'local-quota') throw new Error('平台清单的包名不对')
  if (compareVersions(manifest.version, tag) !== 0) throw new Error('平台清单版本与 Release tag 不一致')
  return { repo, tag, version: manifest.version, release, manifest }
}

/** 从 manifest 里取当前平台的那一项（手机 → tgz，电脑 → desktop zip）。 */
export function selectPlatformAsset(manifest, platform) {
  const entry = manifest?.platforms?.[platform]
  if (entry === undefined || entry === null) throw new Error(`平台清单里没有 ${platform} 的包`)
  if (typeof entry.asset !== 'string' || !/^[A-Za-z0-9._-]+\.(tgz|zip)$/.test(entry.asset)) {
    throw new Error(`平台清单里的 ${platform} 资产名无效`)
  }
  if (typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(entry.sha256)) {
    throw new Error(`平台清单里缺少 ${platform} 的 sha256`)
  }
  return entry
}

/* ---------- 解包（纯 Node，不调用系统 tar / unzip） ---------- */

function safeEntryName(raw, rootName, kind) {
  const name = String(raw ?? '').replace(/\\/g, '/').replace(/^(\.\/)+/, '')
  if (name === '' || name.startsWith('/') || /^[A-Za-z]:/.test(name)) throw new Error(`压缩包里有不安全路径：${name}`)
  const parts = name.split('/').filter((part) => part !== '' && part !== '.')
  if (parts.some((part) => part === '..')) throw new Error(`压缩包里有 .. 路径：${name}`)
  if (parts[0] !== rootName) throw new Error(`${kind} 里的根目录不是 ${rootName}/：${name}`)
  return parts.slice(1).join('/')
}

function readCString(buffer, start, length) {
  const slice = buffer.subarray(start, start + length)
  const zero = slice.indexOf(0)
  return slice.subarray(0, zero === -1 ? slice.length : zero).toString('utf8')
}

function readOctal(buffer, start, length) {
  const text = readCString(buffer, start, length).trim()
  if (text === '') return 0
  if (!/^[0-7]+$/.test(text)) throw new Error(`tar 头里的数字不对：${text.slice(0, 24)}`)
  return parseInt(text, 8)
}

function paxPath(text) {
  for (const line of String(text).split('\n')) {
    const match = /^\d+ path=(.*)$/.exec(line)
    if (match !== null) return match[1]
  }
  return undefined
}

/** 解析 npm tarball（tar.gz）；返回 `[{ path, data }]`，path 已去掉 package/ 前缀。 */
export function extractTarGzEntries(buffer) {
  let tar
  try {
    tar = gunzipSync(buffer)
  } catch {
    throw new Error('手机安装包不是 gzip 格式')
  }
  const files = []
  let offset = 0
  let longName
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    if (header.every((byte) => byte === 0)) break
    let name = readCString(header, 0, 100)
    const prefix = readCString(header, 345, 155)
    if (prefix !== '') name = `${prefix}/${name}`
    const size = readOctal(header, 124, 12)
    const typeByte = header[156] === 0 ? 48 : header[156]
    const type = String.fromCharCode(typeByte)
    if (type === 'L' || type === 'x' || type === 'g') {
      const data = tar.subarray(offset + 512, offset + 512 + size)
      if (type === 'L') longName = readCString(data, 0, data.length)
      else if (type === 'x') {
        const next = paxPath(data.toString('utf8'))
        if (next !== undefined) longName = next
      }
      offset += 512 + Math.ceil(size / 512) * 512
      continue
    }
    if (longName !== undefined) {
      name = longName
      longName = undefined
    }
    const dataStart = offset + 512
    offset += 512 + Math.ceil(size / 512) * 512
    if (type === '0' || type === '7') {
      files.push({ path: safeEntryName(name, 'package', 'tgz'), data: Buffer.from(tar.subarray(dataStart, dataStart + size)) })
    } else if (type === '5') {
      // 目录项：按需创建，不需要单独处理
    } else {
      // 链接、设备文件等一律拒绝，避免解压出符号链接逃逸
      throw new Error(`tgz 里包含不支持的条目类型：${type}`)
    }
  }
  return files
}

/** 解析电脑 zip；返回 `[{ path, data }]`，path 已去掉 local-quota/ 前缀。 */
export function extractZipEntries(buffer) {
  let end = -1
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 65535); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw new Error('电脑安装包不是有效的 zip')
  const count = buffer.readUInt16LE(end + 10)
  let pointer = buffer.readUInt32LE(end + 16)
  const files = []
  for (let index = 0; index < count; index++) {
    if (buffer.readUInt32LE(pointer) !== 0x02014b50) throw new Error('zip 中央目录损坏')
    const flags = buffer.readUInt16LE(pointer + 8)
    const method = buffer.readUInt16LE(pointer + 10)
    const compressedSize = buffer.readUInt32LE(pointer + 20)
    const size = buffer.readUInt32LE(pointer + 24)
    const nameLength = buffer.readUInt16LE(pointer + 28)
    const extraLength = buffer.readUInt16LE(pointer + 30)
    const commentLength = buffer.readUInt16LE(pointer + 32)
    const externalAttributes = buffer.readUInt32LE(pointer + 38)
    const localOffset = buffer.readUInt32LE(pointer + 42)
    const rawName = buffer.subarray(pointer + 46, pointer + 46 + nameLength).toString((flags & 0x0800) !== 0 ? 'utf8' : 'latin1')
    pointer += 46 + nameLength + extraLength + commentLength
    if (rawName.endsWith('/')) continue
    const unixMode = (externalAttributes >>> 16) & 0xf000
    if (unixMode === 0xa000) throw new Error('zip 里包含符号链接，拒绝解压')
    if (method !== 0 && method !== 8) throw new Error(`zip 使用了不支持的压缩方式：${method}`)
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('zip 本地文件头损坏')
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize)
    let data
    try {
      data = method === 8 ? inflateRawSync(compressed) : Buffer.from(compressed)
    } catch {
      throw new Error(`zip 条目解压失败：${rawName}`)
    }
    if (data.length !== size) throw new Error(`zip 条目大小不符：${rawName}`)
    files.push({ path: safeEntryName(rawName, 'local-quota', 'zip'), data })
  }
  return files
}

function checkedFiles(files, expectedName, expectedVersion, kind) {
  if (files.length === 0) throw new Error(`${kind} 是空的`)
  if (files.length > MAX_FILES) throw new Error(`${kind} 文件太多：${files.length}`)
  let total = 0
  const seen = new Set()
  for (const file of files) {
    if (file.path === '') continue
    if (seen.has(file.path)) throw new Error(`${kind} 里有重复路径：${file.path}`)
    seen.add(file.path)
    total += file.data.length
    if (total > MAX_TOTAL_BYTES) throw new Error(`${kind} 解压后过大`)
  }
  const byPath = new Map(files.map((file) => [file.path, file.data]))
  const pkgBuffer = byPath.get('package.json')
  if (pkgBuffer === undefined) throw new Error(`${kind} 里没有 package.json`)
  let pkg
  try {
    pkg = JSON.parse(pkgBuffer.toString('utf8'))
  } catch {
    throw new Error(`${kind} 里的 package.json 无法解析`)
  }
  if (pkg?.name !== expectedName) throw new Error(`包名不对：期望 ${expectedName}，实际 ${pkg?.name}`)
  if (compareVersions(pkg.version, expectedVersion) !== 0) {
    throw new Error(`包版本不对：期望 ${expectedVersion}，实际 ${pkg.version}`)
  }
  for (const required of [
    'index.js',
    'client.js',
    'cordis.patch.yml',
    'lib/store.js',
    'lib/wire.js',
    'lib/adapter.js',
    'lib/models.js',
    'lib/panel.js',
    'lib/native.js',
    'lib/listing.js',
    'lib/update.js',
    'lib/lan.js',
    'lib/links.js',
    'lib/prefs.js',
  ]) {
    if (!byPath.has(required)) throw new Error(`${kind} 缺少 ${required}`)
  }
  return byPath
}

/**
 * 把已经校验过的 tgz 存到一个稳定的路径，供 DSH 的插件管理器安装。
 * 不用临时目录：pnpm 会把这个 tgz 记成 file: 依赖，文件必须跨 App 重启保留。
 */
export function stagePackage(buffer, version) {
  const root = join(dirname(dataFile()), 'local-quota-updates')
  mkdirSync(root, { recursive: true })
  const safe = String(version).replace(/[^0-9A-Za-z.-]/g, '_')
  const destination = join(root, `local-quota-${safe}.tgz`)
  const temporary = join(root, `.local-quota-${safe}-${process.pid}-${Date.now()}.tmp`)
  writeFileSync(temporary, buffer)
  renameSync(temporary, destination)
  return destination
}

/**
 * 通过 DSH 自己的插件管理器安装一个已校验的包。
 *
 * 这是手机端优先路径：由插件管理器走它自己的 pnpm/restart-required 流程，
 * 而不是在运行时直接覆盖正在加载的插件目录（DSH Go 的 HMR/包管理状态可能
 * 因此把插件摘掉）。`already-installed` 交给调用方决定是否回退。
 */
export async function installWithPluginManager(manager, plan) {
  if (plan?.updated !== true) throw new Error('没有可安装的更新包')
  if (typeof manager?.installBundle !== 'function') throw new Error('DSH 插件管理器不可用')
  const archive = stagePackage(plan.buffer, plan.latest)
  let result
  try {
    result = await manager.installBundle(archive, {
      enabled: true,
      saveExact: true,
      expected: { name: 'local-quota', version: plan.latest },
    })
  } catch (error) {
    throw new Error(`插件管理器安装失败：${String(error?.message ?? error)}`)
  }
  if (result?.application === 'failed' || result?.application === 'cancelled') {
    const reason = result?.error?.code ?? result?.error?.diagnostic ?? result?.error?.message ?? result?.application
    throw new Error(`插件管理器安装失败：${String(reason)}`)
  }
  if (typeof result?.version === 'string' && result.version !== plan.latest) {
    throw new Error(`插件管理器安装的版本不对：期望 ${plan.latest}，实际 ${result.version}`)
  }
  return { method: 'plugin-manager', application: result?.application }
}

/* ---------- 安装 ---------- */

function defaultPluginDir() {
  return dirname(dirname(fileURLToPath(import.meta.url)))
}

function copyFilter(source) {
  return !/[\\/](\.git|node_modules)([\\/]|$)/.test(source)
}

async function installFiles(byPath, pluginDir, stateRoot, fromVersion, toVersion) {
  if (!existsSync(join(pluginDir, 'package.json'))) throw new Error(`找不到当前插件目录：${pluginDir}`)
  let currentPkg
  try {
    currentPkg = JSON.parse(readFileSync(join(pluginDir, 'package.json'), 'utf8'))
  } catch {
    throw new Error('当前插件的 package.json 无法读取')
  }
  if (currentPkg?.name !== 'local-quota') throw new Error('当前插件目录不是 local-quota，拒绝覆盖')

  const backupRoot = join(stateRoot, 'local-quota-backups')
  mkdirSync(backupRoot, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupDir = join(backupRoot, `v${fromVersion}-${stamp}`)
  cpSync(pluginDir, backupDir, { recursive: true, force: true, filter: copyFilter })

  const stageRoot = join(stateRoot, 'local-quota-updates')
  mkdirSync(stageRoot, { recursive: true })
  const stage = join(stageRoot, `stage-${process.pid}-${stamp}`)
  mkdirSync(stage, { recursive: true })
  try {
    for (const [relative, data] of byPath) {
      if (relative === '') continue
      const target = join(stage, ...relative.split('/'))
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, data)
    }
    try {
      cpSync(stage, pluginDir, { recursive: true, force: true })
    } catch (error) {
      try {
        cpSync(backupDir, pluginDir, { recursive: true, force: true, filter: copyFilter })
      } catch {
        /* 回滚失败就保留备份路径，交给用户手动恢复 */
      }
      throw new Error(`写入插件目录失败（已尝试回滚，备份在 ${backupDir}）：${String(error?.message ?? error)}`)
    }
    try {
      writeFileSync(
        join(stateRoot, 'local-quota-last-update.json'),
        `${JSON.stringify({ from: fromVersion, to: toVersion, at: new Date().toISOString(), backup: backupDir }, null, 2)}\n`,
      )
    } catch {
      /* 记录失败不影响更新 */
    }
    return backupDir
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

/**
 * 下载并校验最新版的平台包，但不安装。
 * @param {object} [options]
 * @param {'dsh-go'|'desktop'} [options.platform]
 * @param {string} [options.currentVersion]
 * @param {string} [options.repo] / [options.apiBase] / [options.fetchImpl] / [options.allowedHosts] - 测试用
 * @param {AbortSignal} [options.signal]
 */
export async function downloadUpdate(options = {}) {
  const platform = options.platform === 'dsh-go' ? 'dsh-go' : 'desktop'
  const current = options.currentVersion ?? VERSION
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const allowedHosts = options.allowedHosts ?? GITHUB_HOSTS
  const info = await fetchLatestRelease({ ...options, fetchImpl, allowedHosts })
  if (compareVersions(info.version, current) <= 0) {
    return { updated: false, current, latest: info.version, platform, reason: 'up-to-date' }
  }
  const entry = selectPlatformAsset(info.manifest, platform)
  const asset = findAsset(info.release, entry.asset)
  const buffer = await fetchAsset(asset, fetchImpl, allowedHosts, options.signal)
  const actual = sha256(buffer)
  if (actual !== entry.sha256.toLowerCase()) throw new Error('下载文件的 sha256 与平台清单不符，已拒绝安装')
  const isZip = entry.asset.endsWith('.zip') || entry.format === 'zip'
  const entries = isZip ? extractZipEntries(buffer) : extractTarGzEntries(buffer)
  const byPath = checkedFiles(entries, 'local-quota', info.version, isZip ? 'zip' : 'tgz')
  return {
    updated: true,
    current,
    latest: info.version,
    platform,
    entry,
    asset,
    buffer,
    isZip,
    byPath,
    repo: info.repo,
    tag: info.tag,
    release: info.release,
    manifest: info.manifest,
  }
}

/** 安装 downloadUpdate() 已经校验过的包（直接覆盖插件目录）。 */
export async function installDownloadedUpdate(plan, options = {}) {
  if (plan?.updated !== true) {
    return {
      updated: false,
      current: plan?.current,
      latest: plan?.latest,
      platform: plan?.platform,
      reason: 'up-to-date',
    }
  }
  const pluginDir = resolve(options.pluginDir ?? defaultPluginDir())
  const stateRoot = resolve(options.stateRoot ?? dirname(dataFile()))
  const backup = await installFiles(plan.byPath, pluginDir, stateRoot, plan.current, plan.latest)
  return {
    updated: true,
    current: plan.current,
    latest: plan.latest,
    platform: plan.platform,
    restartRequired: true,
    backup,
    asset: plan.entry.asset,
  }
}

/**
 * 检查并安装最新版（直接覆盖插件目录）。
 * @param {object} [options]
 * @param {'dsh-go'|'desktop'} [options.platform]
 * @param {string} [options.currentVersion]
 * @param {string} [options.pluginDir] - 测试用；默认是本模块所在包的目录
 * @param {string} [options.stateRoot] - 测试用；默认 $DSH_HOME
 * @param {string} [options.repo] / [options.apiBase] / [options.fetchImpl] / [options.allowedHosts] - 测试用
 * @param {AbortSignal} [options.signal]
 */
export async function onlineUpdate(options = {}) {
  const plan = await downloadUpdate(options)
  return installDownloadedUpdate(plan, options)
}

/** 当前版本（默认就是 store.js 的 VERSION，测试可覆盖）。 */
export function currentVersion() {
  return VERSION
}

/** 简单文件存在性检查（给冒烟测试用）。 */
export function pluginDirOf() {
  return defaultPluginDir()
}

// 内部导出给测试，不对外承诺稳定。
export const __test = {
  parsedVersion,
  sha256,
  checkedFiles,
  safeEntryName,
}
