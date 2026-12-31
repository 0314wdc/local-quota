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
const modules = ['index.js', 'client.js', 'lib/store.js', 'lib/wire.js', 'lib/adapter.js', 'lib/models.js', 'lib/panel.js', 'lib/native.js', 'lib/host.js', 'lib/listing.js', 'lib/update.js', 'lib/links.js', 'lib/lan.js']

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
updateLink(second.id, { note: '月付', name: '' })
ok(readLinks().find((row) => row.id === second.id)?.note === '月付', '更新备注')
ok(readLinks().find((row) => row.id === second.id)?.name === 'B 站', '空名称不改原名')
removeLink(first.id)
ok(readLinks().length === 1, '删除一条')
let limitHit = false
try {
  for (let i = readLinks().length; i <= MAX_LINKS; i++) addLink({ url: `https://x${i}.example.com` })
} catch { limitHit = true }
ok(limitHit, '到达上限后拒绝新增')
process.env.DSH_HOME = previousHome

/* ---------- 7. 局域网发现协议 ---------- */
console.log('\n[7] 局域网发现')
const lan = await import(new URL('../lib/lan.js', import.meta.url).href)
ok(lan.subnetBroadcast('192.168.1.5', '255.255.255.0') === '192.168.1.255', '/24 广播地址')
ok(lan.subnetBroadcast('10.0.3.9', '255.255.0.0') === '10.0.255.255', '/16 广播地址')
ok(lan.subnetBroadcast('1.2.3.4', '0.0.0.0') === undefined, '拒绝 /0 掩码')
ok(lan.broadcastTargets([{ broadcast: '192.168.1.255' }]).includes('255.255.255.255'), '总带上全局广播')
const future = Date.now() + 60_000
const reply = lan.parseShareReply({
  t: 'lq-share', v: 1, nonce: 'n1', instance: 'i1', token: 'a'.repeat(32), port: 5000,
  expiresAt: future, name: 'quota-accounts.json', platform: 'dsh-go', device: 'phone', count: 2,
}, '192.168.1.9')
ok(reply?.url === `http://192.168.1.9:5000/${'a'.repeat(32)}`, '下载地址用 UDP 源地址拼', reply?.url)
ok(reply?.platform === 'dsh-go' && reply?.count === 2, '平台/账号数透传')
const badReply = (patch) => lan.parseShareReply({ t: 'lq-share', v: 1, nonce: 'n', instance: 'i', token: 'a'.repeat(32), port: 5000, expiresAt: future, ...patch }, '192.168.1.9')
ok(badReply({ token: 'zz' }) === undefined, '拒绝非法 token')
ok(badReply({ port: 70000 }) === undefined, '拒绝非法端口')
ok(badReply({ expiresAt: Date.now() - 1000 }) === undefined, '拒绝已过期')
ok(badReply({ v: 2 }) === undefined, '拒绝未知版本')
ok(lan.parseShareReply({ t: 'lq-share', v: 1, nonce: 'n', instance: 'i', token: 'a'.repeat(32), port: 5000, expiresAt: future }, 'evil.example') === undefined, '拒绝非 IP 来源')

// 起一个真实分享 + UDP 应答，再用一次真实探测确认「搜索才有人应答」。
const shareServer = await lan.startShareServer({ body: '{"accounts":[]}', ttlMs: 30_000 })
const instanceId = lan.newInstance()
const responder = await lan.startResponder(() => ({
  instance: instanceId,
  token: shareServer.token,
  port: shareServer.port,
  expiresAt: shareServer.expiresAt,
  name: 'quota-accounts.json',
  platform: 'desktop',
  device: 'smoke',
  count: 0,
}))
if (responder === undefined) {
  console.log('  skip UDP 端口不可用（环境限制），跳过真实探测')
} else {
  const found = await lan.discoverShares({ timeoutMs: 1200, targets: ['127.0.0.1'] })
  const hit = found.find((row) => row.instance === instanceId)
  ok(hit !== undefined, '搜索能发现正在分享的设备')
  if (hit !== undefined) {
    const response = await fetch(hit.url)
    ok(response.status === 200, '按发现结果能下载分享文件')
    await response.text()
  }
  responder.close()
  const after = await lan.discoverShares({ timeoutMs: 400, targets: ['127.0.0.1'] })
  ok(!after.some((row) => row.instance === instanceId), '停止分享后搜索不到')
}
shareServer.close()

console.log(`\n${failures === 0 ? '全部通过' : `${failures} 项失败`}`)
process.exit(failures === 0 ? 0 : 1)
