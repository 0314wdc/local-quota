/**
 * 打包：生成 npm tarball（dsh-go 的插件安装入口读这个）。
 *
 * 用法：
 *   node scripts/pack.mjs            输出到项目上级目录
 *   node scripts/pack.mjs --out dist 输出到指定目录
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

const outIndex = process.argv.indexOf('--out')
const out = outIndex >= 0 && process.argv[outIndex + 1] !== undefined
  ? resolve(root, process.argv[outIndex + 1])
  : dirname(root)
if (!existsSync(out)) mkdirSync(out, { recursive: true })

console.log(`打包 ${pkg.name}@${pkg.version} → ${out}`)
const result = spawnSync('npm', ['pack', '--pack-destination', out], { cwd: root, stdio: 'inherit', shell: true })
if (result.status !== 0) process.exit(result.status ?? 1)

const file = join(out, `${pkg.name.replace(/^@[^/]+\//, '')}-${pkg.version}.tgz`)
console.log(`\n完成：${file}`)
