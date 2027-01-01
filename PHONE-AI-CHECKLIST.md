# 手机 AI 开发清单（local-quota）

> **2027-01-01 更新**：手机 AI 交回了 v1.4.0 的 `.tgz`，其改动已合并为 **v1.4.1**。
> 已采用：`lan` 原生面板（发起/停止分享、搜索附近、导入、复制链接）、选文件导入（`files` 能力 +
> `pickImportFile`/`importPicked`）、`actionRows()` 每行最多 4 个按钮、`listModels` 用 30 秒 pending、
> `use`/`dropModel` 的账号 id 匹配、`models` 操作表单。
> 已调整：它的发现机制是**常驻广播**，与用户后来提的「双方都点一下才互相发现」冲突，已改为按需探测
> （`search()` 才发探测；分享时才监听 UDP `39876` 应答）。它的 `client.js`/`host.js` 不含 v1.4.0 的
> 共享链接池与网页版附近分享，那部分保留我们自己的实现。
> 仍需真机确认：`caps.features` 是否含 `files`；手机与电脑双向发现（部分 Wi-Fi 会拦 UDP 广播）。

最后更新：2026-12-31。对应代码：v1.3.2（`main`）。本文件是给手机 AI / 外接协作者的施工单；先读完本文件，再读 `DEV.md` 和 `PHONE-UPDATE-DEV.md`。

用户当前反馈（原话概括）：**手机版仍然报错，而且是有其他错误**。目前只看到了之前的
「插件已停用或找不到」截图和「/runtime/usage…」诊断路径；这次“其他错误”没有具体内容和日志。
因此第 1 步必须是复现并收集确切报错，不要盲目再改更新逻辑。

用户另外提出了两项新功能：

1. 手机端导入账号时，希望能自己从系统里选文件（不再只靠下载目录/手填路径）；
2. 局域网共享升级：电脑发起共享后，其他设备能自动发现；手机也能发起共享，其他设备也能发现。

本文把排查、修复、两项新功能和上传/交付流程都列成可执行任务。

---

## 0. 项目约束（先读，避免改坏）

- 仓库：`https://github.com/0314wdc/local-quota`，公开，默认分支 `main`。
- **不要发布 npm 包，不要上架任何插件市场/索引**。用户明确只要 GitHub Release + 插件内在线更新。
  `package.json` 必须保持 `"private": true`。
- 插件有两个半边，共用 `$DSH_HOME/quota-accounts.json`：
  - 电脑网页：`lib/host.js`（`/quota/*`）+ `client.js` + `lib/models.js`/`adapter.js` 等；
  - 手机 DSH Go：`lib/native.js` + `lib/panel.js`（原生 `strip`、`usage`/`routes` panel），以及同一套 `store.js`。
- 客户端 ID/模型路由的契约不要改：一个“归类”=`LlmAdapter` 的一个 provider 路由；账号/模型存储格式、
  `quota-accounts.json` 结构不要破坏。
- 只用 Node 内置模块，不新增 npm 依赖；手机端尤其不要引入需要编译原生模块的库。
- 账号文件和导出包含**明文 Token**。不要写入仓库、提交历史、截图、聊天副本；测试只用占位数据。
- 手机端的真实 API/协议都在 DSH Go 仓库 `ccch1mneyyy/dsh-Go`：
  - `docs/design/native-plugins-protocol.md`：注册、action、pending、refresh、view、错误码；
  - `docs/design/native-plugins-views.md`：组件树、`confirm`、`options`、`actions` 等；
  - `docs/plugins/files.md`：文件选择器（`files` 能力，NA v1.3）；
  - `docs/plugins/capabilities.md`、`docs/plugins/local-development.md`；
  - 源码参考：`runtime/bridge/dsh-go-bridge/lib/native/`、`app/lib/plugins/native/`。
- 用户当前 DSH Go 版本、宿主 DSH 版本尚未记录，先在第 1 步记下来。宿主 0.3.0-rc.2 与 0.4.0-rc.2 的
  插件管理器/HMR/WebServer API 有差异，不能凭记忆假定接口。

---

## 1. 先收集证据（不要跳过）

把这六项写进回传记录：

1. DSH Go App 版本号、手机系统；宿主/引擎 DSH 版本（插件详情的版本/诊断或启动日志里找）。
2. 本插件版本（面板标题 `剩余额度 · vX.Y.Z` / `模型路由 · vX.Y.Z`）、安装来源（本地 tgz？目录链接？）。
3. “其他错误”的**原文**：哪个页面/按钮/请求，完整错误文案或 HUD 路径，最好有前后操作步骤和截图/录屏。
4. 是在什么时候出现：刚打开面板、点某个按钮、确认更新、更新完成后、App 重启后、引擎重启后？
5. `设置 › 插件 › 本插件` 的启用/停用状态、加载/解析诊断；`原生界面` 里的问题列表、最近视图大小、最近响应。
6. 日志：
   - `$DSH_HOME/local-quota.log`（我们插件的日志）；
   - `$DSH_HOME/local-quota-last-update.json`（在线更新记录，若有）；
   - 宿主引擎日志 / App 的插件安装日志；如只能导出，先去掉 token、账号、主机名等隐私信息。
7. 临时诊断（测试后删除）：在 `lib/native.js` 的 `ctx.inject(['dshGo'], (ctx) => { ... })` 内记录：
   `ctx.get('pluginManager')`、`ctx.get('hmr')` 是否存在，以及当前 `caps.features`；确认本机是否协商 `files`。
   `ctx.logger?.info?.('local-quota diag ' + JSON.stringify(...))` 可以作为起点。

如果这一次的“其他错误”是在尝试在线更新后出现，先确认以下文件状态，**不要**先点重置/卸载：

- 当前安装的 `package.json.version`；
- 插件目录是否有 `node_modules` / `.git` 缺失或文件半更新；
- 是否曾装过 v1.3.2，以及是否重启过 App/引擎。

---

## 2. 已知问题和修复状态（截至 v1.3.2）

### 2.1 已修复（电脑端已验证）

- DSH 0.4 移除了 `ctx.connection.requestRejection`，旧代码无条件调用会导致所有 `/quota/*`
  处理函数抛错，被 WebServer 统一返回 HTTP 400。v1.3.1 已改成“旧版有该方法才调用；DSH 0.4 交给
  WebServer 默认 `auth: 'required'`”。`lib/host.js` 的 `rejected()` 不能再改回无条件调用。
- 电脑端在线更新已被用户实测：v1.3.1 → v1.3.2 成功，备份在
  `$DSH_HOME/local-quota-backups/`，`local-quota-last-update.json` 和 `local-quota.log` 都有记录。
- 手机更新已改为：先确认；确认后下载/校验；后台状态、不占 `pending` 60 秒窗口；结果写回面板 callout；
  手机优先 `pluginManager.installBundle`，失败才按条件回退。详见 `PHONE-UPDATE-DEV.md` §3。

### 2.2 尚未确认/未完成（本次排查重点）

- 手机真机 v1.3.2 的确认/取消/结果提示、`pluginManager` 安装路径**未实测**。
- 用户最新反馈的“其他错误”尚未拿到原文。先查清它是什么错误，再决定改哪里。
- 手机原生贡献 `not-found`（插件已停用或找不到）是否由直接覆盖插件目录触发宿主 HMR/重新组合导致，
  仍无手机日志/重启前后对比。
- 两个新功能（第 4、5 节）尚未实现。

---

## 3. 手机端错误排查清单（按顺序）

### 3.1 处理原则

- 先复现，再改代码；一次只改一个问题，记录修改前后。
- 保留插件不被加载时的兜底：不要让 `nativeApply`/`panel`/`update` 抛错拖垮整个插件；但不要吞掉关键错误日志。
- 不要自行卸载/重装用户配置、修改账号文件；测试前备份 `quota-accounts.json`（含 token，不要上传）。
- 不要直接编辑当前被引用的插件目录并在没有回滚的情况下断言完成；涉及更新时阅读
  `PHONE-UPDATE-DEV.md` 的宿主 HMR/插件管理器说明。

### 3.2 具体检查项

- [ ] 启动日志：`apply start` 是否出现、是否注册了两个 panel（`usage`、`routes`）、是否出现
  `registered routes=[...]`；有无 `applyModels failed`/`panel` 注册失败/未捕获异常。
- [ ] 原生面板贡献：`package.json.dshGo.contributes` 是否还在，`id` 是否仍为 `usage`/`routes`，
  title/icon 字段合法；代码里实际注册的 panel 名称是否与清单完全一致。
- [ ] 更新后目录：是否还是完整包（`index.js`、`client.js`、`cordis.patch.yml`、`lib/store.js`、
  `lib/native.js`、`lib/panel.js`、`lib/update.js`、`lib/wire.js` 等）；`package.json.name` 是否仍是
  `local-quota`；`package.json.dshGo` 是否还在。
- [ ] 插件状态：是否被宿主置为 disabled/degraded；`versions`/`compat` 是否不满足 `engines.dsh`；
  是否是旧版 App 不支持新协议字段。
- [ ] 视图错误：`原生界面` 的问题路径是 `/runtime/usage`、`/runtime/routes`，还是视图解析问题
  （字段缺失、超长、组件层级非法、在 `collapsible` 内嵌 `form`、组件白名单不支持）。
- [ ] 请求错误：确认手里的是 view GET、invoke 还是更新接口；区分
  `not-found`、`timeout`、`rate-limited`、`invalid-view`、`plugin-error`、`http-4xx` 等错误码。
- [ ] 更新相关：`pluginManager` 是否存在？`installBundle` 是否存在？`hmr` 是否存在？
  管理器返回的 `application`/`error`/异常原文；`already-installed` 是否触发回退；
  直接写文件是否又触发“插件已停用或找不到”。
- [ ] 确认/提示逻辑：`updateUi` 是否被旧模块覆盖/重置，`ctx.dshGo.refresh('usage')` 是否生效；
  `updatePlugin` 的 `event.value.confirmed` 取值是否正确（按钮是 `{}`，confirm 是 `{confirmed:true|false}`）。
- [ ] 其他 UI 入口：`routes` 面板的 `openImport` 等表单动作是否在顶层；
  `listModels`/`add`/`edit` 是否抛错；`usage` 面板是否仍只显示额度相关的内容（不要破坏用户定的分工）。
- [ ] 最后做冷启动验证：完全杀 App 再开、引擎重启、断网/恢复网络、从旧版升级，分别记录。

### 3.3 如果找不到原因，先不要继续改更新流程

把第 1 节的证据、代码版本、能复现的最短步骤发给用户；附上你觉得最可能的前三个原因。
手机端能直接测试最好；如果不能，至少做 `node --check` / mock 宿主测试，并明确写“真机未验证”。

---

## 4. 新功能 A：手机端导入自己选文件

### 4.1 目标

手机端“模型路由 → 从文件导入”能打开系统文件选择器（文件管理器），选择一个 JSON 导出包后直接导入；
文件名不限。原来的“默认下载目录导入”和“手填路径导入”保留作为兜底。

### 4.2 DSH Go 文件选择器接口（NA v1.3）

参考 `ccch1mneyyy/dsh-Go` 的 `docs/plugins/files.md`、`examples/plugins/dsh-go-example-files/`。

- 清单：在 `package.json` 的 `dshGo` 下声明 `"capabilities": ["files"]`。**这是在 `dshGo` 里，不是顶层。**
- UI 降级：面板按钮只在 `caps?.features?.includes('files')` 时显示。没有该能力时保留“手填路径/默认目录”办法并说明。
- 按钮 action 直接返回效果（必须在 direct invoke 的 3 秒内）：
  ```js
  pickImportFile() {
    return { type: 'pickFile', action: 'importPicked', maxFiles: 1 }
  }
  ```
  `action` 是回调 action 名；`maxFiles` 1–4。
- 回调 action 收到 `event.value`：
  - `{ status: 'cancelled' }`：不做事（可静默返回）；
  - `{ status: 'error' }`：显示读取失败（toast）；
  - `{ status: 'selected', files: [{ handle, name, mediaType, size? }] }`：用 `file.handle` 读字节。
- 在回调里用**注入的 `scope.dshGo.readPickedFile(file.handle)`** 读取（`panel(ctx)` 的
  `ctx.inject(['dshGo'], (scope) => ...)` 中的 `scope`；或确保用到的 `ctx` 是带 `dshGo` 的子上下文）。
  返回 `Uint8Array`/Buffer 的独立副本；**只在该回调有效**，不能把 handle 留到下一个 action。
  回调有时限（3 秒）；读出来的字节应在回调内复制/处理完。
- 回调只能返回 `toast` / `refresh` / `patch` 效果；不要在这个回调里再打开文件选择器或启动延时任务。
- 文件选择器流程和字节预算由 App 管理（整体 5 分钟、上传 30 秒、无进展 10 秒等）；不要绕过或自己读手机路径。

### 4.3 推荐改动点

- `package.json`：`dshGo.capabilities` 加 `["files"]`（如已有其他能力则合并，别覆盖）。
- `lib/panel.js`：
  - 在 `buildPanelView(caps, scope)` 里根据 `caps?.features?.includes('files')` 放“选择文件…”按钮。
    建议放在 `target.mode === 'import'` 表单下面（顶层 `actions`，不要放进 `form`/`collapsible`）。
    也可以把主按钮文案改成“从文件导入（选文件 / 填路径）”，但保留原来的 `openImport` 表单入口。
  - 新增 `pickImportFile` action，返回 `{ type: 'pickFile', action: 'importPicked', maxFiles: 1 }`。
  - 新增 `importPicked(scope, event)` action：
    1. 忽略 `cancelled`；`error` 用一段 toast 告知；
    2. 取第一项 `files[0]`，`const bytes = scope.dshGo.readPickedFile(file.handle)`（调用前确认函数存在）；
    3. 限制大小（和 `readExportAt` 一致，2 MiB）并 `JSON.parse`；
    4. `Array.isArray(parsed) ? { accounts: parsed } : parsed`，要求 `accounts` 是数组；否则提示“不像是导出包”；
    5. `importAccounts(pack)`；成功 toast：`导入 N 个，共 M 个`，无新增提示“账号都已在列表里”；
    6. 返回 `{ toast, refresh: true }` 或返回 `{ toast, patch: ... }`（若 panel 需要刷新）。
    7. 捕获所有异常，给用户可见的短 toast，不要让 action promise  reject。
  - 注意：`usage` 面板限定只读；文件选择导入属于 `routes` 面板的编辑功能。
- `scripts/smoke.mjs`：把 `pickImportFile`/`importPicked` 加进 `dynamicForms`（它们只在文件能力可用且
  导入表单打开时出现），或者在测试里显式用 `caps.features: ['files']` 走一遍视图；保证没有孤儿动作。
- `DEV.md`/`README.md` 更新此功能与最低 App 版本条件。

### 4.4 设备上的验收

- [ ] 支持 `files` 的 App：点“从文件导入”后能看到“选择文件…”按钮；点开是系统文件选择器；
- [ ] 选择合法导出包 → 账号导入、去重正确、显示 toast、账号列表刷新；不把 token 写日志；
- [ ] 选择非 JSON / 缺 `accounts` / 超 2 MiB / 空包 → toast 提示，原账号不变；
- [ ] 取消选择 → 无状态变化；选择时读取失败 → 可见错误；
- [ ] 旧 App/不支持 `files` 的连接不显示按钮，路径/默认目录导入仍能用；
- [ ] 选择流程期间面板不崩溃，App 在后台再回来后状态正常。

如果 App 的 `caps.features` 没有 `files`，说明当前 DSH Go 版本没有这个能力，插件侧无法变出系统选择器；
这条要在回传记录里写明 App 版本，并保留旧导入路径。

---

## 5. 新功能 B：局域网共享自动发现 + 手机发起分享

### 5.1 目标

- 电脑发起“局域网分享”后，同一局域网内装了本插件且正在运行的其它设备能自动发现它（不是必须复制链接）；
- 手机也能发起账号分享（当前只有电脑网页有分享按钮）；
- 发现后由用户明确点“导入”才读取并导入账号，**不自动导入**；
- 保留现有 HTTP 单文件分享的“15 分钟 / 最多 5 次下载 / 随机 token / token 在 URL 里”等安全边界和手动链接作为兜底。

“所有设备”指运行 DSH/本插件并支持该协议的设备；终端设备即使能通过 HTTP 下载文件，也不认识发现协议；
这一点在 README 说明。

### 5.2 当前代码事实

- `lib/host.js` 里有：`lanAddress()`、`startShareServer(token, body, name)`、`shareLives`、
  `SHARE_TTL_MS=15min`、`SHARE_MAX_HITS=5`、`POST /quota/share`。
- `lib/native.js` 没有分享；手机只能导出/导入文件。
- `lib/panel.js` 有导入表单/导出按钮，但无分享/发现界面。
- 依赖只有 Node 内置模块；**不能安装 Bonjour/mDNS 新依赖**（除非用户另行批准）。

### 5.3 建议实现方案（可按真机结果调整，但 PC/手机必须同协议）

1. **抽公共模块**：把 `lanAddress()`、`startShareServer()`、`shareLives`、关闭逻辑抽到
   `lib/lan.js`（或同类），`host.js` 和 `native.js` 都复用；PC 现有 `/quota/share` 继续可用。
2. **UDP 发现**：
   - 监听固定 UDP 端口（例如 `39876`，自定义但 PC/手机两处必须一致）；`dgram.createSocket('udp4')`，
     `reuseAddr: true`；socket/interval 要 `unref()`，避免拖住进程退出。
   - 分享有效时每 2–3 秒广播一个 JSON，例如：
     ```json
     {"t":"local-quota-share","v":1,"instance":"<随机UUID>","token":"<32位hex>","port":12345,"expiresAt":1760000000000,"name":"quota-accounts.json","device":"<主机名/DSH Go 手机>","platform":"desktop|dsh-go"}
     ```
   - 发送到 `255.255.255.255:39876` 和各 IPv4 网卡的子网广播地址（`os.networkInterfaces()` 的 address/netmask
     算广播地址）；Android 上 255.255.255.255 可能被拦，优先各网卡子网广播并保留失败回退。每次 `send` 独立 catch。
   - 收到广播后：严格校验 JSON/类型/长度；用 **UDP `rinfo.address` + 广告里的 `port/token`** 组成
     `http://<sender>:<port>/<token>`，**不要信任载荷里的任意 URL/主机名**；忽略 `instance` 等于自己的；
     记录 `lastSeenAt`、`expiresAt`、设备名/IP，列表按剩余时间排序。
   - 过期清理：超过 2 个广告周期没收到或过 `expiresAt` 就移除；分享停止/服务关闭时尽快发一条
     `stopped` 或停止广告，并移除本地广告。
   - 发现只在插件运行时有效，且依赖局域网允许 UDP 广播/组播；Wi‑Fi 客户端隔离、企业网络、手机后台限制
     可能让它不可用，必须有“手动复制链接”兜底并明确报原因。
3. **安全边界**：
   - UDP 广播在局域网内明文可见（包括 token）；这等于把现有“链接对同网设备可见”的范围显式化。
     只在用户点“发起分享”后广播，分享结束立即停止；显示当前正在分享的设备和到期时间，提供“停止分享”。
   - 接收方**不得**收到广播就自动发 HTTP 请求或自动导入；只能显示候选，用户点导入才 fetch；
     import 前限制 2 MiB、超时（如 10 秒）、`accounts` 结构校验；只允许访问本发现里的
     局域网 IPv4 + 端口 + token，禁止任意重定向到外网主机（`redirect:'manual'` 或校验最终 host）。
   - 限制同时显示的候选数量（如 10）；所有广播/网络错误不能抛到插件 apply 之外。
4. **PC 网页 UI**：
   - 现有 `POST /quota/share` 保持响应形状，并额外启动广告；分享关闭/过期/下载满 5 次时停止广告。
   - 新增在一个可认证的 `/quota/nearby` GET（返回发现的分享摘要：设备名、IP、到期时间、token 不直接暴露？
     实际导入需要 id/URL；至少 id 只给内部，导入由主机用 `POST /quota/nearby/import` 的 id 查内部 URL，
     不把完整 URL 或 token 任意返回给浏览器也可）和 `/quota/nearby/import` POST。
     两条都必须走现有 `rejected(req,res)` 信任栅栏（旧 DSH）/WebServer 默认鉴权（0.4）。
   - 界面在“余量”或独立区域显示“附近设备分享”列表，条目带设备名/来源 IP/剩余时间和“导入”按钮；
     导入成功刷新 `fetchState`。不要放进 usage 原生面板造成编辑入口；网页可放账号页或新页签，二选一保持一致。
   - 轮询 `/quota/nearby` 的频率合理（如 5 秒），不要把 token 写入页面 localStorage/日志。
5. **手机 UI/动作**：
   - 建议新增一个原生 panel（例如 `id: 'lan'`，标题“局域网分享”，加入 `package.json.dshGo.contributes.panels`），
     或在当前 `routes` 面板里加一个不干扰表单的顶层区域；**不要**破坏 `usage` 的只读定位和现有表单布局。
     新增 panel 时保持 `v:1`、`dshGo` 清单合法、图标在白名单内。
   - 手机需要能：发起分享（`readAccounts()` → `packAccounts` → 临时 HTTP 服务器 → 广告）、
     显示当前分享链接/到期时间/停止分享、列出附近设备分享、点选后导入、手动刷新。分享链接可用
     `ctx.dshGo.copy`/view 文本显示；不要把完整链接放进 toast（toast ≤40 字）。
   - 手机点击“导入附近”时，由插件的 Node 侧 `fetch` 拉取并通过现有 `importAccounts` 导入；
     不要要求用户填下载路径；失败要 toast 原因，原账号不变。
   - 面板刷新可用 `ctx.dshGo.refresh('lan')` + 有 `data` feed（让 App 订阅）；若没有 data feed，
     至少提供“刷新附近设备”按钮并把该面板的 action 设计成直接返回 `refresh`，真机上验证有效。
     不要把发现更新塞进用户正打开的 `routes` 表单而重置输入。
6. **测试**：
   - Node 层单测：广告编码/解析、自发现过滤、过期/停止清理、只允许合法的 IPv4/port/token、导入 fetch 错误、
     2 MiB/超时、不自动 fetch、旧 `/quota/share` 仍正常。
   - 本地起两个 mock 发现实例（同机 loopback 或两个 Node 进程）验证互相发现；再在电脑+手机同一 Wi‑Fi 下实测
     PC→手机发现、手机→PC 发现、导入、停止分享、15 分钟过期/5 次下载关闭；
   - 关闭防火墙/移动网络/热点环境各记录一次；如果 Android 接收不到广播，记录设备/系统/权限，再考虑 multicast
     或其他可行方案，不要静默失败。

### 5.4 验收标准

- [ ] 电脑分享时，另一台电脑/手机在插件界面能发现并可导入；手动链接仍然可用。
- [ ] 手机发起分享时，电脑和其他手机都能发现并可导入；手机能停止分享。
- [ ] 任何设备都不会在未点“导入”时自动拉取/写入账号。
- [ ] 发现/导入失败都有提示；分享过期后列表自动消失；分享 token 不在仓库/日志/聊天里泄露。
- [ ] 在 Wi‑Fi 客户端隔离等不支持的网络上明确提示手动链接，而不是报插件异常。

---

## 6. 修改、测试和上传 GitHub

### 6.1 最低开发环境

- Node.js（建议 22；插件代码使用内置 `fetch`/`node:fs`/`node:dgram` 等；`package.json` 的
  `engines.dsh` 要求 DSH 版本 `>=0.2.1-rc.2 <0.5.0-0`）。
- Git 和 GitHub 访问权限（能 push 到 `0314wdc/local-quota`；不能用别人的 token，不要把 token 写进任何文件/日志）。
- 如果手机没有 Node/Git：
  - 先做能做的最小验证（`node --check`、语法/逻辑自查、真机手动测试）；
  - 把修改后的文件/完整 `git diff` 交给用户转给我们上传；写清改了哪些文件、怎么测试、还有什么没验证。
  - 不要只发大段聊天代码；至少给出完整文件或可应用的 patch，并保留现有代码结构。

### 6.2 分支与发布规则

- 先 `git fetch origin && git pull --ff-only`（或从最新 `origin/main` 开分支）。
- 建议在分支上工作：`git switch -c phone-ai/<日期>-<任务>`。
- 每个提交：
  - `npm test` 必须通过（目前 `npm test` 是 `scripts/smoke.mjs`；如新增功能，补对应测试）。
  - `node --check` 新/改的 JS 文件；不要提交 `node_modules`、`quota-accounts.json`、导出包、日志、真实账号。
  - 文档与版本保持一致：`package.json.version`、`lib/store.js` 的 `VERSION`、`client.js` 的 `PLUGIN_VERSION` 三处。
    不准备发版就不要随意改版本号；准备在线更新时才升版本。
- 上传代码：
  - 最安全：`git push -u origin phone-ai/<...>`，把分支名和改动说明告诉用户；由用户/我们审阅后合并、打 tag、发 Release。
  - 用户若要求直接更新 `main`：`git push origin main`，但**不要 force-push，不要移动/删除已有 tag**。
    没有运行测试/知会用户时不要擅自创建 Release。
  - 需要让在线更新真的可用时，升版本、提交、推 `main`，再 `git tag vX.Y.Z && git push origin vX.Y.Z`；
    GitHub Actions（`.github/workflows/release.yml`）会自动生成手机 `.tgz`、电脑 `-desktop.zip`、`-manifest.json`。
    **不能只推 `main` 就以为在线更新会出现**——更新器读的是 `releases/latest`，必须发 Release+tag。
- 不要使用 npm publish、插件市场或搜索索引（用户明确拒绝）。
- 不要覆盖已发布的 tag；需要改就发新版本。

### 6.3 版本号策略（如需要发版）

- 功能新增/协议变化先评估是否破坏兼容；可能的话升 minor（如 1.4.0），仅小修复升 patch；三处版本常量同步。
- 在 `DEV.md` §2.4 追加一行：日期、改动、测试、版本/提交、下一步。
- `README.md` 用户向说明、`PHONE-UPDATE-DEV.md`/本清单中受影响的接口同步更新。
- 发版后检查 GitHub Actions 成功、Release 资产齐全；真机继续验证。

---

## 7. 回传/提交模板（请手机 AI 按这个格式给结果）

```text
设备/系统：
DSH Go App 版本：
DSH 宿主版本：
插件版本（标题显示）：
安装来源：
错误原文（逐字）：
最短复现步骤：
出现位置（usage/routes/原生界面/更新/启动/重启）：
相关日志（脱敏后）：
caps.features（尤其 files）：
pluginManager 存在/方法：hmr 存在/方法：
installBundle 返回的 application/error：
本次改动文件：
实现的全部功能块（打勾）：
  [ ] 手机错误修复
  [ ] 手机文件选择导入
  [ ] 局域网发现（PC/手机）
  [ ] 手机发起分享
测试命令及结果（npm test 等）：
真机测试项（逐条通过/失败/未测）：
未验证/风险：
是否需要我们上传或发 Release：
```

如果手机 AI 只完成一部分，也要按上面格式说明完成/未完成部分，不要声称已完成未验证的项。
