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
const modules = ['index.js', 'client.js', 'lib/store.js', 'lib/wire.js', 'lib/adapter.js', 'lib/models.js', 'lib/panel.js', 'lib/native.js', 'lib/host.js', 'lib/listing.js', 'lib/update.js', 'lib/links.js', 'lib/lan.js', 'lib/prefs.js']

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
ok(panels.has('usage') && panels.has('routes') && panels.has('lan'), '三个面板都注册了（含局域网分享）', [...panels.keys()].join(','))

/** 走一遍视图，记录节点类型与父子关系。 */
function survey(node, out = { nodes: [], pairs: new Set() }, parent = '') {
  if (node === null || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const c of node) survey(c, out, parent); return out }
  out.nodes.push(node)
  if (typeof node.type === 'string') out.pairs.add(`${parent}>${node.type}`)
  for (const c of Array.isArray(node.children) ? node.children : []) survey(c, out, node.type ?? parent)
  return out
}

/**
 * 只在特定状态才出现的动作，不参与「孤儿动作」判定：
 *   - 顶层表单打开后才有：edit/addModel/add/import/importModels/effort/closeTarget/use/dropModel
 *   - 系统文件选择器才触发：pickImportFile / importPicked
 *   - 有分享或搜到设备后才有：stopShare / copyShare / importNearby
 */
const dynamicForms = new Set([
  'edit', 'addModel', 'add', 'import', 'importModels', 'effort', 'closeTarget',
  'use', 'dropModel', 'pickImportFile', 'importPicked',
  'stopShare', 'copyShare', 'importNearby',
  // 导入方式（比对/覆盖）只在下拉里出现
  'setImportMode',
])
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

/* ---------- 6. 共享链接池 ---------- */
console.log('\n[6] 共享链接池')
const linkHome = mkdtempSync(join(tmpdir(), 'local-quota-links-'))
process.env.DSH_HOME = linkHome
const { addLink, normalizeLinkUrl, readLinks, removeLink, updateLink, MAX_LINKS } = await import(new URL('../lib/links.js', import.meta.url).href)
ok(readLinks().length === 0, '初始为空')
ok(normalizeLinkUrl('https://a.example.com/').url === 'https://a.example.com/', '保留 https 地址')
ok(normalizeLinkUrl('a.example.com').url === 'https://a.example.com/', '缺协议补 https')
let blocked = false
try { normalizeLinkUrl('javascript:alert(1)') } catch { blocked = true }
ok(blocked, '拒绝 javascript: 地址')
const first = addLink({ url: 'https://a.example.com', note: '备用', name: '' })
ok(first.name === 'a.example.com', '没填名称时用域名', first.name)
ok(readLinks().length === 1 && readLinks()[0].note === '备用', '写入并读回')
const second = addLink({ url: 'https://b.example.com', name: 'B 站', accountId: 'acc-1' })
ok(readLinks().length === 2, '可以追加多条')
ok(Array.isArray(readLinks()[1].accountIds) && readLinks()[1].accountIds[0] === 'acc-1', '旧的单个 accountId 自动升级成列表')
const many = addLink({ url: 'https://c.example.com', accountIds: ['a1', 'a2', 'a1', ''] })
ok(many.accountIds.length === 2 && many.accountIds.join(',') === 'a1,a2', '一条链接可关联多个账号并去重', many.accountIds.join(','))
updateLink(many.id, { accountIds: [] })
ok(readLinks().find((row) => row.id === many.id)?.accountIds.length === 0, '可以清空关联账号')
updateLink(second.id, { note: '月付', name: '' })
ok(readLinks().find((row) => row.id === second.id)?.note === '月付', '更新备注')
ok(readLinks().find((row) => row.id === second.id)?.name === 'B 站', '空名称不改原名')
removeLink(first.id)
ok(readLinks().some((row) => row.id !== first.id) && !readLinks().some((row) => row.id === first.id), '删除一条')
let limitHit = false
try {
  for (let i = readLinks().length; i <= MAX_LINKS; i++) addLink({ url: `https://x${i}.example.com` })
} catch { limitHit = true }
ok(limitHit, '到达上限后拒绝新增')
process.env.DSH_HOME = previousHome

/* ---------- 7. 局域网发现协议 ---------- */
console.log('\n[7] 局域网发现')
const lan = await import(new URL('../lib/lan.js', import.meta.url).href)
ok(lan.ipToInt('192.168.1.5') === 0xc0a80105, 'IPv4 → 整数')
ok(lan.ipToInt('256.1.1.1') === null && lan.ipToInt('x') === null, '拒绝非法 IPv4')
ok(lan.broadcastTargets().includes('255.255.255.255'), '广播目标含全局广播')
ok(lan.defaultDevice('dsh-go').length > 0, '有默认设备名')
const future = Date.now() + 60_000
const ad = lan.parseAdvertisement({
  t: 'lq-share', v: 1, instance: 'i1', token: 'a'.repeat(32), port: 5000,
  expiresAt: future, name: 'quota-accounts.json', platform: 'dsh-go', device: 'phone',
}, Date.now())
ok(ad?.instance === 'i1' && ad?.platform === 'dsh-go', '解析合法应答')
const badAd = (patch) => lan.parseAdvertisement({ t: 'lq-share', v: 1, instance: 'i', token: 'a'.repeat(32), port: 5000, expiresAt: future, ...patch }, Date.now())
ok(badAd({ token: 'zz' }) === null, '拒绝非法 token')
ok(badAd({ port: 70000 }) === null, '拒绝非法端口')
ok(badAd({ expiresAt: Date.now() - 1000 }) === null, '拒绝已过期')
ok(badAd({ v: 2 }) === null, '拒绝未知版本')
ok(badAd({ t: 'other' }) === null, '拒绝未知类型')

// 真起一次分享：HTTP 服务 + UDP 应答，验证「搜索才应答、停止后搜不到」。
const live = await lan.startShare({
  body: JSON.stringify({ accounts: [{ label: 'smoke账号', group: 'XHH', base: 'https://one.example.com/v1', token: 'hms-aaaaaaaaaaaa9999', models: [{ id: 'm', top: 'max' }] }] }),
  name: 'quota-accounts.json',
  platform: 'desktop',
  device: 'smoke',
  ttlMs: 30_000,
})
ok(/^[0-9a-f]{32}$/.test(live.token), '分享 token 32 位')
ok(live.urls.length > 0 && live.expiresAt > Date.now(), '分享有链接与到期时间')
ok(lan.activeShares().some((row) => row.instance === live.instance), '分享出现在 activeShares')
if (live.discoverable !== true) {
  console.log('  skip UDP 不可用（环境限制），跳过真实搜索')
} else {
  const found = await lan.search({ timeoutMs: 1200, targets: ['127.0.0.1'] })
  // 自己的分享不会被自己搜到
  ok(!found.some((row) => row.instance === live.instance), '不把自己的分享算成附近设备')
  const peers = lan.nearbyList()
  ok(Array.isArray(peers), '附近的候选是数组')
  ok(peers.every((row) => row.token === undefined && row.url === undefined), '候选里不含 token/URL')
  const direct = await fetch(live.urls[0])
  ok(direct.status === 200, '链接本身可直接下载')
  await direct.text()
}
ok(lan.stopShare(live.instance) === true, '停止分享')
ok(!lan.activeShares().some((row) => row.instance === live.instance), '停止后不再出现在 activeShares')
ok(lan.stopShare(live.instance) === false, '重复停止返回 false')
lan.closeAllShares()

// 搜索语义：没人分享时搜不到任何东西（关键：不常驻广播）
const empty = await lan.search({ timeoutMs: 500, targets: ['127.0.0.1'] })
ok(empty.length === 0, '没人分享时搜不到')
ok(typeof lan.status().error === 'string', 'status 报告错误字段')

/* ---------- 8. 显示偏好 ---------- */
console.log('\n[8] 显示偏好')
const prefsHome = mkdtempSync(join(tmpdir(), 'local-quota-prefs-'))
const previousPrefsHome = process.env.DSH_HOME
process.env.DSH_HOME = prefsHome
const { readPrefs, writePrefs } = await import(new URL('../lib/prefs.js', import.meta.url).href)
ok(readPrefs().maxVisibleAccounts === 6, '默认最多显示 6 个')
ok(writePrefs({ maxVisibleAccounts: 2 }).maxVisibleAccounts === 2, '可设为 2')
ok(readPrefs().maxVisibleAccounts === 2, '读回 2')
ok(writePrefs({ maxVisibleAccounts: 0 }).maxVisibleAccounts === 1, '下限夹到 1')
ok(writePrefs({ maxVisibleAccounts: 99 }).maxVisibleAccounts === 8, '上限夹到 8')
process.env.DSH_HOME = previousPrefsHome

console.log(`\n${failures === 0 ? '全部通过' : `${failures} 项失败`}`)
process.exit(failures === 0 ? 0 : 1)
