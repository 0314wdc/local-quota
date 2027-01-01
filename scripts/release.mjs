/**
 * 构建一次发布所需的全部产物（CI 和本机都用它）：
 *
 *   dist/local-quota-<版本>.tgz            手机 dsh-go 安装包（npm tarball，根目录 package/）
 *   dist/local-quota-<版本>-desktop.zip    电脑手动安装包（解压得到 local-quota/ 目录）
 *   dist/local-quota-<版本>-manifest.json  给更新器用的平台 → 资产映射（含 sha256）
 *   dist/RELEASE_NOTES.md                  发布页说明（手机 / 电脑分别该下哪个）
 *
 * 注意：电脑也可以用 `npm install local-quota-<版本>.tgz`，但手机 dsh-go 只认 tgz，
 * 绝不能把 -desktop.zip 当成手机安装包。以后做自动更新时必须按平台从 manifest 选资产。
 *
 * 用法：node scripts/release.mjs [--out dist]
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
let crcTable

const args = process.argv.slice(2)
const outFlag = args.indexOf('--out')
const out = outFlag >= 0 && args[outFlag + 1] !== undefined
  ? resolve(root, args[outFlag + 1])
  : resolve(root, 'dist')
mkdirSync(out, { recursive: true })

const folderName = pkg.name.replace(/^@[^/]+\//, '')

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32' && command === 'npm',
    ...options,
  })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) throw new Error(`${command} 退出码 ${String(result.status)}`)
}

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex')

/* ---------- 1. npm tarball（手机 dsh-go 安装包，也是 npm 可安装的包） ---------- */
console.log(`打包 ${pkg.name}@${pkg.version} → ${out}`)
run('npm', ['pack', '--pack-destination', out])

const tgzName = `${folderName}-${pkg.version}.tgz`
const tgzPath = join(out, tgzName)
if (!existsSync(tgzPath)) throw new Error(`npm pack 没生成 ${tgzPath}`)

/* ---------- 2. 解开 tarball，再打成电脑手动安装用的 zip ---------- */
const work = mkdtempSync(join(tmpdir(), `${folderName}-release-`))
try {
  const unpacked = join(work, 'unpacked')
  mkdirSync(unpacked, { recursive: true })
  run('tar', ['-xzf', tgzPath, '-C', unpacked])
  const packed = join(unpacked, 'package')
  if (!existsSync(packed)) throw new Error('tarball 里没有 package/ 目录')
  const folder = join(unpacked, folderName)
  renameSync(packed, folder)

  const zipName = `${folderName}-${pkg.version}-desktop.zip`
  const zipPath = join(out, zipName)
  writeZip(folder, `${folderName}/`, zipPath)
  console.log(`电脑手动安装包 → ${zipPath}`)

  /* ---------- 3. 校验和、平台清单、发布说明 ---------- */
  const tgzBuffer = readFileSync(tgzPath)
  const zipBuffer = readFileSync(zipPath)
  const tgzInfo = { asset: tgzName, sha256: sha256(tgzBuffer), bytes: tgzBuffer.length }
  const zipInfo = { asset: zipName, sha256: sha256(zipBuffer), bytes: zipBuffer.length }
  const manifestName = `${folderName}-${pkg.version}-manifest.json`
  const manifest = {
    name: pkg.name,
    version: pkg.version,
    releaseTag: `v${pkg.version}`,
    generatedAt: new Date().toISOString(),
    platforms: {
      'dsh-go': {
        ...tgzInfo,
        format: 'npm-tarball',
        install: '手机 dsh-go：插件页 → 安装 / 从文件安装 → 选择这个 .tgz → 重启 App',
      },
      desktop: {
        ...zipInfo,
        format: 'zip',
        npmTarball: tgzName,
        install: '电脑 Harness：解压后把 local-quota/ 放到固定目录，在 profile 的 package.json 里用 link: 指过去并加入 dsh.profile.bundles，然后重启引擎；也可用 npm install 安装同一份 .tgz',
      },
    },
  }
  writeFileSync(join(out, manifestName), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

  const notes = `# ${pkg.name} v${pkg.version}

${pkg.description}

## 先选对包（很重要）

| 设备 | 下载这个文件 | 安装方式 |
| --- | --- | --- |
| **手机 · dsh-go** | \`${tgzName}\` | App 的插件页 →「安装 / 从文件安装」→ 选这个 \`.tgz\` → 重启 App。**手机不要下载或安装 \`-desktop.zip\`**（zip 只有电脑手动解压才用）。 |
| **电脑 · DeepSeek Harness** | \`${zipName}\` | 解压得到 \`${folderName}/\` 目录，把绝对路径填到该 profile \`package.json\` 的 \`dependencies.local-quota\`（\`link:/绝对路径/${folderName}\`）和 \`dsh.profile.bundles\`，然后重启引擎。 |

> 电脑也可以用 npm 安装手机那份同一内容的 tarball：在该 profile 目录执行
> \`npm install /路径/${tgzName}\`，再把 \`"${pkg.name}"\` 加进 \`dsh.profile.bundles\`。
>
> **更新注意**：一个版本同时提供手机包和电脑包，不要混用。更新器必须按运行平台选择资产；
> 机器可读的对应关系在 \`${manifestName}\` 的 \`platforms\` 里（\`dsh-go\` → \`.tgz\`，\`desktop\` → \`-desktop.zip\`）。

## 在线更新

- 已经装有带「在线更新」按钮的版本（v1.3.0 及以上）：在插件里点「在线更新」会先要求确认；
  确认后按平台下载并校验本 Release 的对应包；**重启 DSH / dsh-go 后生效**。不需要登录 GitHub，也不需要 npm。
- v1.3.2 起，手机端优先交给 DSH 插件管理器安装（管理器不可用时才回退直接写文件）；更新结果会显示在面板里。
- 旧版本（没有更新按钮）：按上表手动安装一次，之后就能在线更新。

## 本版功能

- **修掉手机端「主号」示例文案**（v1.4.5）：网页和手机的空名称提示都统一成「账号1」，
  不再出现别的叫法。
- **电脑端能停止分享**（v1.4.5）：分享弹窗打开时会向主机读一次当前分享（包括手机发起的），
  所以「停止分享」按钮一定会出现；停掉后状态立刻同步。
- **手机搜索后立刻显示结果**（v1.4.5）：搜索/发起/停止分享后都会主动让「局域网分享」面板重画，
  不用再点一次「发起分享」才看到列表。
- **导入支持比对与覆盖**（v1.4.5）：默认「比对导入」——按 Token 去重、只补本机缺的；
  需要时切「覆盖导入」——用文件替换本机全部账号，切换与选文件各有一次确认，空文件直接拒绝。
- **纠正 v1.4.3 的误解**（v1.4.4）：插件面板/余额页**恢复列出全部账号**（查不到余额就显示「未查询到余额」）；
  「只列有余额的账号」和「最多显示几个」现在只作用于**聊天输入框上方那条余量条**，
  条尾 ⚙ 里可以调（1–8，默认 6，电脑手机共用）。
- **修复局域网分享弹窗**（v1.4.3）：弹窗的「本机正在分享」一栏新增「开始分享」按钮，点了才开始分享并显示链接；
  分享结果/失败原因也会在弹窗内显示。
- **输入框上方的余量条**（v1.4.3 起）：只列查得到余额的账号，超出显示上限收成「还有 N 个」；
  手机上这条状态条同理（面板仍然全量显示）。
- **一条链接关联多个账号**（v1.4.2）：共享链接里的账号改成可多选，点一下切换。
- **同一接口多账号**（v1.4.2）：添加表单 Token 一栏可一行一个，一次建好账号1、账号2…；
  已有账号上有「复制」按钮，沿用接口/归类/模型，只清空 Token。
- **编辑可改接口与 Token**（v1.4.2）：模型分组页点「编辑」即可换接口地址或填新 Token（留空不改），
  不用删账号重加。
- **界面收紧**（v1.4.2）：查不到余额的账号只显示「未查询到余额」；分享与搜索附近收进一个弹窗，
  账号页不用再滑到底部。
- **手机「局域网分享」面板**（v1.4.1）：手机上也能发起/停止分享、复制链接、搜索附近设备并导入。
- **手机选文件导入**（v1.4.1）：手机上点「选择文件…」直接打开系统文件选择器（需 App 支持 \`files\` 能力）。
- **手机按钮布局修复**（v1.4.1）：每组按钮最多 4 个一行，\`获取模型列表\` 改成 30 秒等待，
  模型「设为当前 / 删除」改成表单，不再出现点不动或对不上账号的情况。
- 电脑与手机共用同一份分享状态：手机发起后电脑端也看得到、也能停，反之亦然。

- **局域网互传**（v1.4.0 起）：分享方点「局域网分享」才做服务器；其他设备点「搜索附近」才会发现。
  没人在分享就显示“没有发现”，平时不广播、不轮询。搜到后需要自己点「导入」。
- **共享链接**页签（v1.4.0 起，网页版）：保存常忘的供应商网站，可写备注、可关联某个账号，点一下就打开。
  只存网址和备注，不存也不发送任何 Token。

## 校验

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| \`${tgzName}\` | ${tgzInfo.bytes} | \`${tgzInfo.sha256}\` |
| \`${zipName}\` | ${zipInfo.bytes} | \`${zipInfo.sha256}\` |

## 本次改动

见提交历史：https://github.com/0314wdc/${repoName()}/commits/v${pkg.version}
`
  writeFileSync(join(out, 'RELEASE_NOTES.md'), notes, 'utf8')

  console.log('\n完成：')
  console.log(`  ${tgzPath}`)
  console.log(`  ${zipPath}`)
  console.log(`  ${join(out, manifestName)}`)
  console.log(`  ${join(out, 'RELEASE_NOTES.md')}`)
} finally {
  rmSync(work, { recursive: true, force: true })
}

function repoName() {
  const remote = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8' })
  const url = String(remote.stdout ?? '').trim()
  const match = /github\.com[:/]([^/]+)\/([^/.]+)(?:\.git)?$/.exec(url)
  return match === null ? 'local-quota' : match[2]
}

/* ---------- 纯 Node 的 ZIP 写入（不依赖系统 zip / PowerShell，文件名统一用 /） ---------- */

function writeZip(sourceDir, rootPrefix, target) {
  const entries = []
  collect(sourceDir, rootPrefix, entries)
  entries.sort((a, b) => a.name.localeCompare(b.name))

  const localParts = []
  const centralParts = []
  let offset = 0
  for (const entry of entries) {
    const data = readFileSync(entry.file)
    const name = Buffer.from(entry.name, 'utf8')
    const crc = crc32(data)
    let method = 8
    let body = deflateRawSync(data, { level: 9 })
    if (body.length >= data.length) {
      method = 0
      body = data
    }
    const mtime = statSync(entry.file).mtime
    const dosTime = ((mtime.getHours() & 0x1f) << 11) | ((mtime.getMinutes() & 0x3f) << 5) | ((mtime.getSeconds() >> 1) & 0x1f)
    const dosDate = (((Math.max(1980, mtime.getFullYear()) - 1980) & 0x7f) << 9) | (((mtime.getMonth() + 1) & 0x0f) << 5) | (mtime.getDate() & 0x1f)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // UTF-8 文件名
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(dosTime, 10)
    local.writeUInt16LE(dosDate, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    localParts.push(local, name, body)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(dosTime, 12)
    central.writeUInt16LE(dosDate, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, name)

    offset += local.length + name.length + body.length
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)

  writeFileSync(target, Buffer.concat([...localParts, ...centralParts, end]))
}

function collect(dir, prefix, entries) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) collect(full, `${prefix}${entry.name}/`, entries)
    else if (entry.isFile()) entries.push({ name: `${prefix}${entry.name}`, file: full })
  }
}

function crc32(buffer) {
  if (crcTable === undefined) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
