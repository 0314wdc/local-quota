/**
 * 离线冒烟测试：不联网、不写真实 $DSH_HOME。
 *
 * 覆盖四件最容易回归的事：
 *   1. 所有模块语法正确；
 *   2. QuotaAdapter 实现了引擎 LlmAdapter 声明的每一个方法
 *      （漏过 imageRequestPricing，导致模型切换时压缩上下文崩溃）；
 *   3. 两个 dsh-go 面板：动作都有实现、没有孤儿动作、collapsible 里不嵌套 form
 *      （手机上那样会显示「这部分无法显示」）。
 *   4. 网页版路由：DSH 0.4 移除了 connection.requestRejection 后，/quota/* 不能抛错
 *      （抛错会被 WebServer 统一处理成 HTTP 400，页面和在线更新一起失效）。
 *
 * 用法：npm test
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const modules = ['index.js', 'client.js', 'lib/store.js', 'lib/wire.js', 'lib/adapter.js', 'lib/models.js', 'lib/panel.js', 'lib/native.js', 'lib/host.js', 'lib/listing.js', 'lib/update.js']

let failures = 0
const ok = (cond, label, detail = '') => {
  if (cond) console.log(`  ok   ${label}`)
  else {
    failures += 1
    console.log(`  FAIL ${label}${detail === '' ? '' : ` (${detail})`}`)
  }
}

/* ---------- 1. 语法 ---------- */
console.log('[1] 语法')
for (const rel of modules) {
  const result = spawnSync(process.execPath, ['--check', join(root, rel)], { stdio: 'pipe', encoding: 'utf8' })
  ok(result.status === 0, rel, String(result.stderr ?? '').split('\n')[0])
}

/* ---------- 临时 DSH_HOME ---------- */
const home = mkdtempSync(join(tmpdir(), 'local-quota-test-'))
process.env.DSH_HOME = home
writeFileSync(join(home, 'quota-accounts.json'), JSON.stringify({
  accounts: [
    { id: '11111111-1111-4111-8111-111111111111', label: '账号1', group: 'XHH', base: 'https://one.example.com/v1', token: 'hms-aaaaaaaaaaaa1111', models: [{ id: 'model-a', top: 'max' }] },
    { id: '22222222-2222-4222-8222-222222222222', label: '账号2', group: 'XHH', base: 'https://one.example.com/v1', token: 'hms-bbbbbbbbbbbb2222', models: [{ id: 'model-a', top: 'high' }, { id: 'model-b', top: 'low' }] },
  ],
}, null, 2))

const { readAccounts } = await import(new URL('../lib/store.js', import.meta.url).href)
const { QuotaAdapter, buildSnapshot } = await import(new URL('../lib/adapter.js', import.meta.url).href)
const {
  compareVersions,
  downloadUpdate,
  installDownloadedUpdate,
  installWithPluginManager,
  onlineUpdate,
  platformOf,
  selectPlatformAsset,
  stagePackage,
} = await import(new URL('../lib/update.js', import.meta.url).href)

/* ---------- 2. 适配器契约 ---------- */
console.log('\n[2] 适配器契约')
// 来自 @deepseek-ai/dsh-llm 的 class LlmAdapter
const baseMethods = ['providerInfo', 'providerRetryPolicy', 'imageRequestPricing', 'imageRequestTarget', 'listModels', 'resolveModel', 'prepareCall', 'stream']
const adapter = new QuotaAdapter(() => buildSnapshot(readAccounts()), () => undefined)
const route = [...buildSnapshot(readAccounts()).keys()][0]
ok(route === 'lq-xhh', '同组账号合并成一个路由', String(route))
for (const name of baseMethods) ok(typeof adapter[name] === 'function', `实现 ${name}()`)
ok(adapter.imageRequestPricing(route, 'x') === undefined, 'imageRequestPricing 不声明计价')
const target = adapter.imageRequestTarget(route, 'x', { width: 4, height: 3, bytes: 2 })
ok(target.width === 4 && target.height === 3 && target.maxBytes === 2, 'imageRequestTarget 原样回报')

const models = await adapter.listModels(route)
ok(models.length === 3, '两个账号的三个模型条目', String(models.length))
ok(models.map((m) => m.name).join(',') === '账号1-model-a,账号2-model-a,账号2-model-b', '别名是「账号-模型」', models.map((m) => m.name).join(','))

/* ---------- 3. 在线更新契约 ---------- */
console.log('\n[3] 在线更新')
ok(compareVersions('1.4.0', '1.3.2') === 1, 'semver：1.4.0 > 1.3.2')
ok(compareVersions('1.3.2', '1.3.2') === 0, 'semver：相等')
ok(platformOf({ get: (name) => (name === 'dshGo' ? {} : undefined) }) === 'dsh-go', '有 dshGo 服务 → 手机平台')
ok(platformOf({ get: () => undefined }) === 'desktop', '没有 dshGo 服务 → 电脑平台')
const manifest = {
  name: 'local-quota', version: '1.3.2',
  platforms: {
    'dsh-go': { asset: 'local-quota-1.3.2.tgz', sha256: 'a'.repeat(64), format: 'npm-tarball' },
    desktop: { asset: 'local-quota-1.3.2-desktop.zip', sha256: 'b'.repeat(64), format: 'zip', npmTarball: 'local-quota-1.3.2.tgz' },
  },
}
ok(selectPlatformAsset(manifest, 'dsh-go').asset.endsWith('.tgz'), '手机选 tgz')
ok(selectPlatformAsset(manifest, 'desktop').asset.endsWith('-desktop.zip'), '电脑选 desktop zip')
let refused = false
try { selectPlatformAsset({ ...manifest, platforms: { ...manifest.platforms, desktop: { ...manifest.platforms.desktop, sha256: '' } } }, 'desktop') } catch { refused = true }
ok(refused, 'manifest 缺 sha256 时拒绝安装')
ok(typeof onlineUpdate === 'function', 'onlineUpdate 可用')
ok(typeof downloadUpdate === 'function' && typeof installDownloadedUpdate === 'function', '下载与安装可以分开')
ok(typeof stagePackage === 'function', '可把更新包暂存给插件管理器')

let managerCall
const fakeManager = {
  async installBundle(archive, options) {
    managerCall = { archive, options }
    return { application: 'restart-required', version: '1.3.3' }
  },
}
const managerResult = await installWithPluginManager(fakeManager, {
  updated: true,
  buffer: Buffer.from('fake-tarball'),
  latest: '1.3.3',
})
ok(managerResult.method === 'plugin-manager', '优先走插件管理器')
ok(managerResult.application === 'restart-required', '插件管理器返回需重启')
ok(managerCall?.options?.expected?.version === '1.3.3', '管理器收到期望版本')
ok(existsSync(managerCall?.archive ?? ''), '暂存的 tgz 落在持久目录')
ok(readFileSync(managerCall.archive, 'utf8') === 'fake-tarball', '暂存文件内容正确')
let managerFailure = false
try {
  await installWithPluginManager({ async installBundle() { return { application: 'failed', error: { code: 'network' } } } }, {
    updated: true,
    buffer: Buffer.from('x'),
    latest: '1.3.3',
  })
} catch { managerFailure = true }
ok(managerFailure, '插件管理器失败会抛错')

/* ---------- 4. 面板契约 ---------- */
console.log('\n[4] dsh-go 面板')
const panels = new Map()
const routeHandlers = new Map()
const services = {
  logger: { info() {}, warn() {}, error() {} },
  llm: { registerAdapter: (p) => ({ providers: [...p], replace() {} }) },
  settings: { describe: () => [], mutate: async () => {} },
  credentials: {},
  attachments: {},
  dshGo: { strip() {}, panel(id, def) { panels.set(id, def) } },
  webServer: {
    register: (def) => { routeHandlers.set(def.path, def.handler); return () => {} },
    getOrigin: () => 'http://127.0.0.1:0',
  },
  connection: { requestRejection: () => undefined },
}
const makeCtx = (declared) => new Proxy({
  logger: services.logger,
  get: (name) => services[name],
  effect: (fn) => { const out = fn(); return typeof out === 'function' ? out : () => {} },
  on: () => () => {},
  inject: (names, cb) => cb(makeCtx(new Set([...declared, ...names]))),
}, {
  get(obj, prop) {
    if (Reflect.has(obj, prop)) return Reflect.get(obj, prop)
    if (typeof prop === 'symbol') return undefined
    if (declared.has(prop) && services[prop] !== undefined) return services[prop]
    throw new Error(`cannot get property "${prop}" without inject`)
  },
})

const plugin = await import(new URL('../index.js', import.meta.url).href)
ok(JSON.stringify(plugin.inject) === '["llm"]', '插件 inject 声明了 llm', JSON.stringify(plugin.inject))
plugin.apply(makeCtx(new Set(plugin.inject ?? [])))
ok(panels.has('usage') && panels.has('routes'), '两个面板都注册了', [...panels.keys()].join(','))

/** 走一遍视图，记录节点类型与父子关系。 */
function survey(node, out = { nodes: [], pairs: new Set() }, parent = '') {
  if (node === null || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const c of node) survey(c, out, parent); return out }
  out.nodes.push(node)
  if (typeof node.type === 'string') out.pairs.add(`${parent}>${node.type}`)
  for (const c of Array.isArray(node.children) ? node.children : []) survey(c, out, node.type ?? parent)
  return out
}

// 这些动作只在点开某个顶层表单后才出现在视图里，所以不参与「孤儿动作」判定。
const dynamicForms = new Set(['edit', 'addModel', 'add', 'import', 'importModels', 'effort', 'closeTarget'])
for (const [id, def] of panels) {
  const view = def.view({}, { locale: 'zh' })
  const walked = survey(view)
  const actions = new Set(Object.keys(def.actions))
  const referenced = new Set()
  for (const node of walked.nodes) {
    if (typeof node.submit?.id === 'string') referenced.add(node.submit.id)
    if (typeof node.action?.id === 'string') referenced.add(node.action.id)
    for (const item of node.items ?? []) if (typeof item.action?.id === 'string') referenced.add(item.action.id)
  }
  const missing = [...referenced].filter((x) => !actions.has(x))
  const orphans = [...actions].filter((x) => !referenced.has(x) && !dynamicForms.has(x))
  ok(missing.length === 0, `${id}: 动作都有实现`, missing.join(','))
  ok(orphans.length === 0, `${id}: 没有孤儿动作`, orphans.join(','))
  ok(!walked.pairs.has('collapsible>form'), `${id}: collapsible 里没有嵌套 form（手机上会显示不出来）`)
}

// 在线更新必须先进入确认视图，不能点一下就下载/覆盖；取消后回到原样。
const usage = panels.get('usage')
const promptResult = usage.actions.updatePlugin({}, { locale: 'zh' })
ok(promptResult?.refresh === true && promptResult?.pending === undefined, '点「在线更新」先请求确认')
const promptNodes = survey(usage.view({}, { locale: 'zh' })).nodes
ok(promptNodes.some((node) => node.type === 'confirm' && node.id === 'updatePlugin'), '确认视图带确认/取消按钮')
ok(!promptNodes.some((node) => node.type === 'actions' && node.items?.some((item) => item.action?.id === 'updatePlugin')), '确认期间不重复显示在线更新按钮')
usage.actions.updatePlugin({}, { locale: 'zh', value: { confirmed: false } })
const afterCancel = survey(usage.view({}, { locale: 'zh' })).nodes
ok(!afterCancel.some((node) => node.type === 'confirm'), '取消后关闭确认')
ok(afterCancel.some((node) => node.type === 'actions' && node.items?.some((item) => item.action?.id === 'updatePlugin')), '取消后恢复在线更新按钮')

/* ---------- 5. 网页版路由与 DSH 0.4 兼容 ---------- */
console.log('\n[5] 网页版路由兼容')
const fakeRes = () => ({
  statusCode: 200,
  headers: {},
  setHeader(name, value) { this.headers[name] = value },
  end(body) { this.body = String(body ?? '') },
})
const previousHome = process.env.DSH_HOME
const previousConnection = services.connection
services.connection = {} // DSH 0.4：没有 requestRejection
process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'local-quota-host-'))

const stateRes = fakeRes()
try {
  await routeHandlers.get('/quota/state')({ method: 'GET', url: '/quota/state' }, stateRes)
  ok(stateRes.statusCode === 200, 'DSH 0.4 无 requestRejection 时 /quota/state 不抛错', `status=${stateRes.statusCode}`)
} catch (error) {
  ok(false, 'DSH 0.4 无 requestRejection 时 /quota/state 不抛错', String(error?.message ?? error))
}

const upgradeRes = fakeRes()
try {
  await routeHandlers.get('/quota/upgrade')({ method: 'GET', url: '/quota/upgrade' }, upgradeRes)
  ok(upgradeRes.statusCode === 405, 'DSH 0.4 下 /quota/upgrade 路由可达（GET → 405）', `status=${upgradeRes.statusCode}`)
} catch (error) {
  ok(false, 'DSH 0.4 下 /quota/upgrade 路由可达', String(error?.message ?? error))
}

services.connection = { requestRejection: () => 403 }
const oldFenceRes = fakeRes()
try {
  await routeHandlers.get('/quota/state')({ method: 'GET', url: '/quota/state' }, oldFenceRes)
  ok(oldFenceRes.statusCode === 403, '旧版 DSH 有 requestRejection 时仍走旧栅栏')
} catch (error) {
  ok(false, '旧版 DSH 有 requestRejection 时仍走旧栅栏', String(error?.message ?? error))
}
services.connection = previousConnection
process.env.DSH_HOME = previousHome

console.log(`\n${failures === 0 ? '全部通过' : `${failures} 项失败`}`)
process.exit(failures === 0 ? 0 : 1)
