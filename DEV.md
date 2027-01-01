# local-quota 开发交接文档

> 给接手这个项目的新 AI：先读完这一页再动代码。
> 最后更新：2026-12-31（作者：上一任 AI；本文件是唯一需要维护的"进度 + 接手"入口）。

## 0. 30 秒速览

| 项 | 值 |
| --- | --- |
| 仓库 | `https://github.com/0314wdc/local-quota`（**公开**；仅用于 GitHub Releases 在线更新，未发布 npm、未上架插件市场） |
| 默认分支 | `main` |
| 当前发布版本 | **v1.4.5**（修手机端命名/未刷新、电脑端分享不能停；导入支持比对与覆盖；tag `v1.4.5`） |
| Release 安装包 | 手机 `local-quota-1.4.5.tgz`；电脑 `local-quota-1.4.5-desktop.zip`；更新器用 `local-quota-1.4.5-manifest.json`（GitHub Actions 自动构建并挂到 Release） |
| 本地开发目录 | 任意目录中的本仓库 clone（路径随机器；不要把真实路径写进公开文档） |
| 测试命令 | `npm test`（离线冒烟，不联网） |
| 发布构建命令 | `npm run release:assets -- --out dist`（手机 tgz + 电脑 zip + manifest + 发布说明） |
| 插件运行日志 | `$DSH_HOME/local-quota.log` |
| 账号数据 | `$DSH_HOME/quota-accounts.json`（**明文 token，绝不能提交**） |

三条最短结论：

1. **一个「归类」= 模型选择器里一个分组**。别改回 `llm-pi-ai`，原因见 §1。
2. 改完源码要重启引擎（重载插件）才在网页生效；手机装的是 `.tgz` 包，不是 zip。
3. 提交前必须 `npm test` 通过；发版走 `git tag vX.Y.Z && git push origin vX.Y.Z`。

## 1. 不可破坏的假设（踩过的坑）

- **分组约束**：DSH 的模型选择器按 provider 路由分组，一个路由一个分组
  （`dsh-api-session-controller/src/catalog.ts` 的 `ModelProviderGroup`）。`llm-pi-ai` 一个路由只能配一个
  `apiKeyEnv`，所以"两个账号同叫 XHH"用 pi-ai 必然裂成两个分组。
  因此本插件**自己注册 `LlmAdapter`**（`lib/adapter.js`），一个归类只占一个路由，组内按"账号×模型"展开条目：
  `账号1-deepseek-v4.1-flash-free`、`账号2-…`，条目 id 是 `账号id#上游模型id`，`stream()` 时再取该账号的 base/token。
- **单一真相源**：账号只存在 `$DSH_HOME/quota-accounts.json`，网页版（`lib/host.js` + `client.js`）与
  dsh-go（`lib/native.js` + `lib/panel.js`）以及 `lib/adapter.js` 都读这一份。不要另写第二份配置。
- **自包含**：只用 Node 内置模块（`node:fs` 等），没有 npm 依赖；`package.json` 的 `files` 白名单决定
  tarball 内容（`cordis.patch.yml` 必须在内，否则电脑版注册不进 bundle）。
- **明文 token**：账号文件、导出文件、局域网分享内容、`quota-accounts.json` 都是明文 token。
  代码里只在主机内使用；HTTP 响应只返回打码后的 `masked`。**不要把真实配置、日志、tarball 提交到 git。**
- **版本号三处一致**：`package.json.version`、`lib/store.js` 的 `VERSION`、`client.js` 的 `PLUGIN_VERSION`。
面板标题会显示 `v<版本>`（网页 `余量 v1.4.5`，手机 `剩余额度 · v1.4.5` / `模型路由 · v1.4.5` / `局域网分享 · v1.4.5`）。
- **本机 DNS 特例**：开发机解析 `github.com` 会超时，但 `api.github.com` 正常。仓库本地配置了
  `http.curloptResolve`（2026-12-31 推到 `github.com:443:140.82.114.3`；可用 IP 会变，只在本仓库生效，不在提交里）。
  如果换机器 `git push` 超时，先用 `git ls-remote` 验证；必要时用 `curl --resolve` 试出可用 IP 后更新该本地配置，
  不要把它写进代码。

## 2. 当前进度（防中断）

### 2.1 已完成

- [x] 分组重构：一个归类一个 provider 路由，组内 `账号1-模型` / `账号2-模型` 别名；适配器
  `buildSnapshot` + `follow()` 定时/事件同步，`registration.replace(routes)`。
- [x] 账号存储 `lib/store.js`：增删改账号、模型、归类、档案格式 v2、原子写（tmp+rename）、旧目录迁移、
  去重/上限（`MAX_ACCOUNTS=8`、`MAX_MODELS=8`）。
- [x] 网页版：`/quota/*` HTTP 路由、侧栏「余量」面板两个页签（账号只读 / 模型分组可编辑）、输入框上方居中的
  余量条（槽位 `conversation.input.dock`，与官方「任务」同级）。
- [x] 手机 dsh-go：`usage` 面板（只读 + 刷新额度）、`routes` 面板（全部编辑）、输入框上方胶囊 `quota-strip`。
- [x] 任意 OpenAI 兼容供应商可添加；没有额度接口也能加，额度显示 `—` + 中性提示；新增不拦，改 token 遇到
  401/403 才拦。
- [x] 「获取模型列表」：`lib/listing.js` + `POST /quota/models-list`；支持 `{data}`/`{models}`/裸数组，
  网页和手机表单都可拉取后下拉选择。
- [x] 导出 → 浏览器下载 `quota-accounts.json`；选文件导入（文件名不限）；手机支持填路径导入。
- [x] 局域网一键分享：插件**自建临时 HTTP 服务**（随机端口、绑 `0.0.0.0`），只提供该文件，
  token 16 字节随机、15 分钟过期、最多 5 次下载，插件卸载/重载即关端口。
- [x] **局域网互传 + 共享链接池**（v1.4.0，电脑端）：分享期间才在 UDP `39876` 应答；另一端**点「搜索附近」**
  才发一次探测（发现即用、没人分享就“没有发现”，不常驻广播）；搜到后由用户点导入，主机下载、token 不出主机。
  新增「共享链接」页签：供应商网站 + 备注 + 可选关联账号，点开即跳转，最多 40 条，不存任何 Token。
  手机端同款界面等手机 AI 的修改回来再接（协议已在 `lib/lan.js` 与 `PHONE-AI-CHECKLIST.md` §5 定好）。
- [x] 修复 `MODEL_SWITCH_COMPACTION_FAILED`：适配器补齐 `imageRequestPricing()` / `imageRequestTarget()`。
- [x] 修复手机端「这部分无法显示」：`collapsible` 里不再嵌套 `form`，所有表单在顶层按需渲染。
- [x] 脚手架：`scripts/smoke.mjs`（`npm test`）、`scripts/pack.mjs`、GitHub Actions
  `.github/workflows/release.yml`、`.gitignore`、`.gitattributes`。
- [x] GitHub 仓库创建（私有）+ `main` 分支 + `v1.2.0` tag 推送；Release 自动构建成功；
  Release 资产 `local-quota-1.2.0.tgz` 的 SHA-256 与本地一致：
  `422ca0a15bd4578ee07d4e35cd75304448faff09c5ce6cfe6740c151e57f6bce`。
- [x] **在线更新**（v1.3.0）：`lib/update.js` 从 GitHub Releases 取最新版平台 manifest，校验版本、资产名、
  字节数和 sha256 后，用纯 Node 解包（tgz / zip）并覆盖插件目录；手机 dsh-go 取 `.tgz`，电脑取 `-desktop.zip`；
  更新前备份旧文件到 `$DSH_HOME/local-quota-backups/`，重启 App/DSH 后新代码生效。
  网页面板标题旁有「在线更新」按钮（`POST /quota/upgrade`），手机「剩余额度」面板底部有「在线更新」动作。
- [x] 仓库改为**公开**（用户明确同意；只为 GitHub Releases 在线更新，不做 npm 发布、不提交插件市场）。
  公开前已清除文档/历史中的个人用户名、本机绝对路径和实测账号数据；真实 Token 从未进入 git（`quota-accounts.json`
  被 `.gitignore` 排除）。`package.json` 仍是 `"private": true`，防止误发布 npm。
- [x] 兼容范围 `engines.dsh` 放宽到 `>=0.2.1-rc.2 <0.5.0-0`（测试过的 DSH 到 0.4.0-rc.2；dsh-go 内置 0.3.0-rc.2）。
- [x] 修复 DSH 0.4 下网页版 `/quota/*` 全部 HTTP 400（v1.3.1）：DSH 0.4 移除了
  `ctx.connection.requestRejection`，旧代码直接调用会抛错，WebServer 把处理函数异常统一答 400。现在只在旧版
  存在该方法时调用；DSH 0.4 交给 WebServer 路由默认的 `auth: 'required'`。`npm test` 新增回归。
- [x] v1.3.2 更新交互：电脑按钮移到标题栏最右侧并点击先确认；手机先显示确认视图，确认后才下载，
  结果/失败写回手机面板 callout（不再受 60 秒 pending 窗口限制）；手机优先通过 DSH 插件管理器
  安装校验过的 `.tgz`（管理器不可用或 HMR 的 `already-installed` 才回退直接写文件）。
  真机仍未验证，排查步骤见 `PHONE-UPDATE-DEV.md`。

### 2.2 进行中

- 无代码功能在做。电脑端 v1.3.1 → v1.3.2 在线更新已由用户实测成功（本机 last-update 记录、备份、
  13:59Z HMR apply 日志）；手机端更新路径/确认交互仍待真机测试，手机原生面板
  “插件已停用或找不到”是否因自我覆盖触发 HMR 仍待手机日志确认。

### 2.3 待做 / 待用户决定

- [ ] **多设备配置同步**：用户想要"手机加了一个账号/模型/密钥，电脑自动共享"。**只讨论了方案，未选型、
  未写代码**。候选方向：企划见 §10。安全底线：上云前应端到端加密，不能把明文 token 直接 PUT 到第三方。
- [ ] 把开发机 `%TEMP%` 里更细的回归套件（`lq-audit`、`lq-share`、`lq-mobile2`、`lq-contract` 等，
  未入库）迁进 `tests/`；现在仓库内只有离线 `scripts/smoke.mjs`。
- [ ] 真机 dsh-go 验证：上一台开发机没有 dshGo 桥接，手机端是用桩宿主验证的。下次改手机 UI 必须让用户
  在真机点一遍。
- [ ] **手机端 v1.3.2 真机验证（优先）**：按 `PHONE-UPDATE-DEV.md` 测试确认/取消/结果提示、
  插件管理器安装，以及更新后是否还出现「插件已停用或找不到」。重点收集 `pluginManager`/`hmr`
  服务是否存在、`installBundle` 返回值和 App 重启后的状态。
- [x] **手机导入自选文件**（v1.4.1，手机 AI 实现）：`dshGo.capabilities: ['files']` + `panel.js` 的
  `pickImportFile` / `importPicked`；App 不支持 `files` 时视图降级成提示文字，旧的下载目录/手填路径仍在。
  真机仍要确认 `caps.features` 是否含 `files`。
- [x] **手机端发起分享/搜索**（v1.4.1）：新增 `lan` 原生面板（发起/停止/复制链接/搜索附近/导入）。
  手机 AI 原稿是常驻广播，已改成按需探测（见 §5.5），电脑和手机共用 `lib/lan.js` 的同一份分享状态。
  真机仍需验证两端互相发现（UDP 广播在部分 Wi-Fi 会被拦）。
- [ ] **搜索/上架：用户明确说不做**（不想弄 npm 包，只要在线更新）。所以 `package.json` 保持 `private: true`，
  不要擅自发布 npm 或提交市场；当前公开仓库只服务 GitHub Releases 与插件内在线更新。按需看 §9.4 了解原因。
- [ ] 可能顺手：README 中历史版本示例/过时文案已随本文件更新到 1.3.2；以后改功能记得同步它。

### 2.4 进度日志（每次接手都往下写一行）

| 日期 | 做了什么 | 验证 | 版本/提交 | 下一步 |
| --- | --- | --- | --- | --- |
| 2026-12-08 | 适配器补 `imageRequestPricing`/`imageRequestTarget`；版本号显示；`scripts/`、CI、`.gitignore`；版本升 1.2.0 | 17 个临时套件全绿；`npm test` 通过 | `v1.2.0` | 建 GitHub 仓库 |
| 2026-12-31 | 创建私有 GitHub 仓库并推送 `main` + `v1.2.0`；Actions 跑通；Release 上传 tgz；修正仓库描述编码；新增本开发文档、修正 README 过时文案 | release 资产 SHA 与本地一致；`npm test` | 见 `git log -1`（docs-only commit，版本仍 1.2.0） | 等用户选多设备同步方案 / 是否公开仓库 |
| 2026-12-31 | Release 页加平台说明并补 `local-quota-1.2.0-desktop.zip` + 平台 manifest；新增 `scripts/release.mjs`（生成手机 tgz、电脑 zip、manifest、发布说明）；workflow 改为用该脚本并上传三类资产；README/DEV 更新 | 本地 `node scripts/release.mjs --out …` 生成 4 个文件；zip 可正常解压；文件列表与 tgz 一致；`npm test` | 见 `git log -1`（CI/文档提交，运行时代码未变，版本仍 1.2.0） | 等用户决定是否公开仓库并发布 npm / 市场索引 |
| 2026-12-31 | 实现 v1.3.0 在线更新（新 `lib/update.js`、`POST /quota/upgrade`、网页更新按钮、手机 usage 面板 `updatePlugin`）；公开仓库前清理文档与 git 历史中的个人路径/账号信息；`engines.dsh` 放宽；发布 v1.3.0 | mock GitHub API + 真实 release 资产验证手机 tgz 与电脑 zip 两条更新路径、sha 校验、备份、up-to-date；匿名下载真实 v1.3.0 两包并装进临时旧目录均成功；npm test | `1514bd6` / tag `v1.3.0` / Actions #52910459622 | 用户在真机点「在线更新」确认（首次需手动装 v1.3.0） |
| 2026-12-31 | 修复 DSH 0.4 兼容：`connection.requestRejection` 已移除导致 `/quota/*` 抛错、HTTP 400；改为旧版存在时才调用，DSH 0.4 由 WebServer 默认 `auth: 'required'` 校验；版本升 v1.3.1 并发布 | `npm test` 新增：无 `requestRejection` 时 `/quota/state` 返回 200、`/quota/upgrade` 可达；旧版栅栏仍生效；匿名下载真实 v1.3.1 两包装进 1.3.0 临时目录均成功 | `fb01435` / tag `v1.3.1` / Actions #52921630381 | 用户重启 DSH 后重试在线更新 |
| 2026-12-31 | v1.3.2：电脑在线更新移到标题栏最右并加确认；手机加确认视图 + 面板结果 callout；手机优先用 `pluginManager.installBundle` 安装校验过的 tgz，否则回退直接写文件（HMR 时用 `runExclusive`）；更新必需文件校验；新增 `PHONE-UPDATE-DEV.md` | `npm test` 新增确认/取消、管理器安装/失败、暂存持久化测试；匿名下载真实 v1.3.2 两包并做 1.3.1→1.3.2 临时目录安装通过；假管理器验证调用参数与暂存路径 | `194271e` / tag `v1.3.2` / Actions #52977114508 | 用户实测电脑 v1.3.1 → v1.3.2 在线更新；手机 AI 按文档测真机 |
| 2026-12-31 | 新增 `PHONE-AI-CHECKLIST.md`（手机报错排查、手机文件选择导入、局域网自动发现+手机发起分享施工单）；未改运行时代码 | 文档自查；运行时代码沿用 v1.3.2 的 `npm test` 通过结果；真机待测 | 见 `git log -1`（docs commit） | 手机 AI 按清单执行；无法推送时把修改交回我们上传 |
| 2027-01-01 | v1.4.0：电脑端局域网互传（分享时 UDP 应答、对方点「搜索附近」才探测、搜到后显式导入、可停止分享）+ 共享链接池页签（网址/备注/关联账号，无 Token）；抽出 `lib/lan.js`、`lib/links.js`；README/DEV 更新 | `npm test` 新增链接池与局域网发现共 40 项；路由级端到端：分享→搜索→导入、重复导入拒绝、`javascript:` 拦截、token 不暴露给浏览器 | tag `v1.4.0` | 手机 AI 合并后接手机端分享 UI；用户真机验证跨设备发现 |
| 2027-01-01 | v1.4.1：合并手机 AI 的改动 —— 新增 `lan` 原生面板（发起/停止分享、搜索附近、导入、复制链接）、手机选文件导入（`files` 能力 + `pickImportFile`/`importPicked`）、`actionRows()` 每行 4 个按钮、`listModels` 改 30 秒 pending、`use`/`dropModel` 账号匹配修复、`models` 表单；把它的常驻广播改成按需探测，`host.js` 分享/附近路由改用同一份 `lib/lan.js` 状态（电脑手机互相可见/可停） | `npm test` 全绿（含链接池 11 项、局域网 22 项）；路由级端到端：链接池、分享→POST 搜索→停止、手机面板发起分享后网页端可见、全部停止归零 | tag `v1.4.1` | 手机真机验证选文件与双向发现；用户测电脑在线更新 |
| 2027-01-01 | v1.4.2：链接一条可关联多个账号（`accountIds`，旧 `accountId` 自动升级）；余额页紧凑化（查不到余额只显示「未查询到余额」，隐藏空字段；手机默认收起账号块）；编辑区可改接口地址与 Token（留空不改）；同一 base 多 Token 一次加多个账号（网页 textarea 一行一个 token，手机同样支持）+ 每个账号「复制」按钮只清 Token；分享/搜索收进弹窗（`Modal`）；手机 `panel.js` 同步这些改动 | `npm test` 全绿（链接多账号去重/清空、删除断言修正）；v1.4.2 路由级端到端：多 token 建 2 账号、改接口+token、不传 token 保持不变、链接多账号增删 | tag `v1.4.2` | 用户测电脑在线更新到 1.4.2；手机真机确认多 Token 与编辑 Token |

| 2027-01-01 | v1.4.4：修正 v1.4.3 的误解 —— 插件面板（账号页/手机 usage）恢复列出**全部账号**；「隐藏查不到余额的账号」和「最多显示 N 个」只作用于**输入框上方的控制台**（网页 `QuotaDock` 带 ⚙ 设置；手机状态条只统计有余额账号并显示上限/剩余条数）| 新增 e2e：面板 3 个账号全在、数据模型无 hidden 字段、状态条只算有余额的 2 个且合计 220、上限设 1 时状态条只显示 1 个而面板仍 3 个；`npm test` 全绿 | tag `v1.4.4` | 用户在线更新到 1.4.4 后确认控制台 ⚙ 设置与面板全量显示 |

| 2027-01-01 | v1.4.5：去掉「主号」示例文案（网页/locale 统一成「账号1」）；`POST/GET /quota/share` 可读当前分享，网页弹窗打开时 `loadShares()` 同步主机状态，`stopShare()` 广播变更，电脑端可停止手机发起的分享；手机 `search`/`startShare`/`stopShare` 显式 `ctx.dshGo.refresh('lan')`，解决搜索后不刷新；`store.importAccounts(pack, {mode})` 增加 `merge`（默认，按 token 去重只补缺）与 `replace`（覆盖，空包拒绝、报告 removed），`/quota/import`、`/quota/models import`、`/quota/nearby/import` 与手机面板都支持，覆盖前二次确认 | 新增 e2e：比对补 1 跳过 1、覆盖后只剩 1 且 removed=2、空包覆盖被拒、`GET /quota/share` 分享前后状态、导入路由 mode、无「主号」残留、手机刷新与网页 loadShares；`npm test` 全绿 | tag `v1.4.5` | 用户在线更新到 1.4.5，手机端确认搜索刷新与导入方式，电脑端确认能停止分享 |

> 中断接手时：先跑 `git status` 和 `npm test`，读本表最后一行，再确认是否有未提交改动；不要重复已推送的 tag。
> 如果当前有做了一半的需求，**先把它写进本表再继续**。

## 3. 文件地图

| 文件 | 职责 |
| --- | --- |
| `index.js` | 插件入口。`export const inject = ['llm']`；依次 `nativeApply(ctx)`、`applyModels(ctx)`（失败只降级写日志）、`panel(ctx)`、`ctx.inject(['webServer','connection'], hostApply)`。 |
| `client.js` | 网页版 React（用 `window.__ModuleLoader__` 加载，不用 JSX，全部 `h(...)`）。注册 3 个槽位：`conversation.input.dock`(id `quota-strip`)、`main`(key `quota`)、`sidebar.panellist`(id `quota`)。内含 `DICTS` 中英词典与 `PLUGIN_VERSION`。 |
| `lib/store.js` | 账号 CRUD、存储格式、导出/导入文件读写、分组、常量 `VERSION/LEVELS/MAX_*`、`matchAccountId`。 |
| `lib/listing.js` | `fetchModelIds(base, token)` 请求 `GET {base}/models` 并归一化模型 id。 |
| `lib/wire.js` | OpenAI Chat Completions 投影：`repairToolPairing`、`toChatMessages`、`toToolDefs`、`mapUsage`、`finishReason`、`readChatStream`（SSE→StreamChunk，返回 summary）。 |
| `lib/adapter.js` | `QuotaAdapter`：分组路由 ↔ 账号快照；条目 id 编解码；`stream()` 发真实 HTTP 请求。 |
| `lib/models.js` | `applyModels` 注册适配器 + `follow()` 同步路由；`buildRoutesView` 给面板/HTTP 共享视图；`setDefault` 写 `agent-default-model`；`deps` 用 `ctx.get`；`trace` 写日志。 |
| `lib/host.js` | 网页版 `apply(ctx)`：`/quota/*` 精确路由（账号、模型、在线更新、分享/停止/附近搜索/导入、链接池）、分享用临时 HTTP 服务、额度探测（60s 缓存）。 |
| `lib/lan.js` | 局域网互传（电脑/手机共用一份状态）：`startShare()` 起临时文件服务并让本机应答搜索、`activeShares()`/`stopShare()`/`closeAllShares()`、`search()` 点一次才发探测、`nearbyList()`/`fetchShare()`、`parseAdvertisement()` 校验（地址只取 UDP 源）。**不要改成常驻广播**：用户要的是「双方都点一下才互相发现」。 |
| `lib/links.js` | 共享链接池：`$DSH_HOME/quota-links.json` 的增删改查（最多 40 条），只收 http/https、只存网址+备注+可选账号 id，不含任何 Token。 |
| `lib/native.js` | dsh-go 的 `apply(ctx)`：`strip('quota', ...)` + `panel('usage')`（额度 + `refreshAll` + `updatePlugin`）+ `panel('lan')`（发起/停止分享、搜索附近、导入、复制链接）；`updateUi` 提供确认视图、后台更新和结果 callout。 |
| `lib/panel.js` | dsh-go `panel('routes')`：`openAdd/openImport/pickImportFile/importPicked/openEdit/openModel/openModels/openEffort/closeTarget/add/edit/addModel/effort/group/use/drop/dropModel/listModels/exportModels/importModels`。`actionRows()` 把按钮按每行 4 个切分（App 会截掉超出的）；`listModels` 用 30 秒 pending 拉列表。 |
| `lib/update.js` | 在线更新：`platformOf(ctx)` 判断 dsh-go/desktop；`downloadUpdate()` 下载校验；`installDownloadedUpdate()` 直接覆盖（备份/重启）；`installWithPluginManager()` 优先交给 DSH 插件管理器；`onlineUpdate()` 是前两步的组合。 |
| `package.json` | 清单：`type: module`、dsh.client/dshGo.contributes、`files`、scripts。 |
| `cordis.patch.yml` | 自动插入 bundle 的补丁（id/name `local-quota`）。 |
| `scripts/smoke.mjs` | 离线冒烟：语法、适配器契约、在线更新平台/semver 规则、插件管理器暂存/失败路径、手机确认/取消、dsh-go 面板和网页路由契约（`npm test`）。 |
| `scripts/pack.mjs` | `npm pack` 到指定目录（`npm run pack:tgz -- --out dist`）。 |
| `scripts/release.mjs` | 一次生成发布全部产物：`local-quota-<版本>.tgz`（手机 dsh-go 安装 tarball）、`local-quota-<版本>-desktop.zip`（电脑手动解压包，内置纯 Node ZIP 写入，不依赖系统 zip）、`local-quota-<版本>-manifest.json`（平台→资产映射+sha256）、`RELEASE_NOTES.md`。 |
| `.github/workflows/release.yml` | push `v*` tag 时：`npm test` → `scripts/release.mjs` 生成 tgz/zip/manifest/说明 → 校验 → `softprops/action-gh-release` 上传三类资产并使用生成的 Release 说明。 |
| `README.md` | 用户向：功能、安装、排错、HTTP/面板动作表。 |
| `CONTRIBUTING.md` | 简短开发说明（与本文重叠，以本文为准）。 |
| `PHONE-UPDATE-DEV.md` | 给手机 AI 的真机排查文档：DSH Go 原生 `not-found` 的含义、v1.3.2 更新路径、确认/结果测试步骤和需要回传的信息。 |
| `PHONE-AI-CHECKLIST.md` | 手机 AI 完整施工单：错误取证、更新/面板排查、手机文件选择导入（NA `files` 能力）、局域网 UDP 发现+手机发起分享、GitHub 上传/回传与验收标准。 |

## 4. 数据模型与存储

`$DSH_HOME` 默认 `~/.dsh`（Windows 由环境变量 `DSH_HOME` 决定，因机器而异；文档里不要写真实用户名路径）。

```jsonc
// $DSH_HOME/quota-accounts.json
{ "accounts": [
  { "id": "uuid",              // randomUUID；客户端/手机动作只能用 id 寻址
    "label": "账号1",           // 显示名，别名 = `${label}-${model.id}`
    "group": "XHH",            // 归类；决定选择器分组
    "base": "https://host/v1", // trimBase 归一化；默认 DEFAULT_BASE
    "token": "hms-…",          // 明文；validToken /^[A-Za-z0-9._:-]{8,200}$/
    "models": [{ "id": "deepseek-v4.1-flash-free", "name": "…", "top": "max" }] }
] }
```

- `LEVELS = ['off','minimal','low','medium','high','xhigh','max']`；`top` 是最高档位，可选范围到 `top`。
- `DEFAULT_GROUP='XHH'`，`DEFAULT_BASE='https://100milionseek.top/v1'`，`EXPORT_NAME='quota-accounts.json'`，
  `MAX_ACCOUNTS=8`，`MAX_MODELS=8`（`lib/store.js` 顶部）。
- 写入：`writeAccounts` 先写 `${file}.${pid}.tmp` 再 `renameSync`，`mode 0o600`；读取时会 `shapeAccount` 补默认值。
- 旧目录迁移：`$DSH_HOME/quota-plugin/accounts.json`、`routes.json`（仅主文件为空时迁一次）。
- 去重：`addAccount` 拒绝重复 token；`importAccounts` 按 token 跳过重复，返回 `{added,total}`。
- 导出包：`packAccounts` → `{format:'dsh-quota-accounts',version:2,exportedAt,accounts:[{label,group,base,token,models}]}`
  （**无 id**；导入时重新生成）。
- `readExportAt(path)`：路径去 `file://`，必须 `.json`、≤2MB、可解析、含 `accounts` 或裸数组，否则抛中文错误。
- `matchAccountId(raw)`：手机端字段名会被 `collectForm` 去横线/转小写，按"只留字母数字"比对找回真实 UUID。
- 限额与 `top` 的校验、`updateAccount` 空 token 视为不改，均已有临时套件覆盖；改这里要补 `scripts/smoke.mjs`。

## 5. 运行流程

### 5.1 启动

`index.js` 的 `apply(ctx)`：

1. `trace('apply start')`。
2. `nativeApply(ctx)` → `ctx.inject(['dshGo'], ...)`，没有 dshGo 时什么也不注册。
3. `applyModels(ctx)`：若账号为空先注册占位路由 `local-quota`（catalog 会过滤空分组，不会出现在选择器）；
   否则注册真实路由集合。`follow()` 监听 `llm/adapters-updated` + 每 4 秒比对一次 `buildSnapshot(readAccounts()).keys()`，
   变化时 `handle.replace(next)`。**所以账号/归类文件改动不用重启。**
4. `panel(ctx)` → `ctx.inject(['dshGo'], ...)` 注册路由面板。
5. `ctx.inject(['webServer','connection'], s => hostApply(s))` 挂 HTTP 路由。

### 5.2 模型列表与请求链路

- 归类 → `routeIdFor(name)`：英文名转 `lq-<slug>`，中文用哈希 `lq-<base36>`；同一名字永远同一路由。
- 条目 id：`entryId(accountId, modelId)` 生成 `` `<账号id>#<模型id>` ``，`splitModelId` 取回。
- `listModels(provider)`：遍历 `snapshot` 中该组账号 × 模型，返回 `provider`、`id`（entryId）、`name`（`<label>-<model.id>`）、
  `description`（账号名与接口）、`inputModalities`（`['text','image']`）。
- `resolveModel(provider, model)`：带 `contextWindow`（默认 1,000,000）、`defaultMaxTokens`（65,536）、按 `top` 推导
  `reasoning.efforts`。
- `prepareCall()` 固定本次账号快照；`stream(options, pinned)` 包一层 abort-aware 迭代器，`run()`：
  POST `${account.base}/chat/completions`，`Authorization: Bearer ${account.token}`，`stream:true`，
  `stream_options:{include_usage:true}`，非 `off` 时带 `reasoning_effort`，`max_tokens` 默认 65536。
- SSE `readChatStream(lines)` 产出 `block-start/text-delta/reasoning-delta/tool-call-delta/block-end/usage`，
  **不产出 `finish`**；`run()` 根据 summary 决定 `finish` reason（`stop/max-tokens/tool-calls/error`）。
  `usage` 必须排在 `finish` 之前；`tool-call-delta` 不能带 `undefined` 的 `name`。
- 失败：`llmFailure(message, code, status)` 把 `error.failure` 挂到 Error，`codeForStatus` 401/403→AUTH，429→RATE_LIMIT，
  402→QUOTA，404→UNKNOWN_MODEL，5xx→SERVER；`providerRetryPolicy` 重试 SERVER/TIMEOUT/TRANSPORT/EMPTY_RESPONSE 两次。

### 5.3 额度探测与「没有额度」

- 网页 `lib/host.js:probe(base, token)`：GET `${base}/models`（超时 15s），读 `x-quota-limit/used/remaining/reset/qos/fast-remaining`；
  无响应头时回退 `${origin}/api/status` 的 `allowance.daily_tokens`（标 `approximate`）。网页探测结果缓存
  `CACHE_MS=60_000`；手机端缓存见 `lib/native.js` 的 `CACHE_MS`。
- 401/403 → `token-invalid`，429 → 限速，其它 HTTP 错误 → `http-<code>`；**这些是"软失败"，添加账号不阻止**。
  `POST /quota/add`、`/quota/models` 的 `addAccount` 一律先探测、后添加，响应带 `probe`（错误码或 null），
  前端提示"已添加 · 这个供应商没读到额度（<原因>）"；只有重复 token/格式/上限等真正错误才拒绝。
- `POST /quota/update` 只在 401/403 时拒绝（避免覆盖可用 token），其余探测失败仍保存并回传 `probe`。
- 手机 `lib/native.js:readQuota` 同理：请求成功但没有配额头/公开状态页 → `source:'none'`，不标红；
  `snapshot()` 里 `softQuotaError()` 判断"不提供额度"。
- 账号页对 `noQuota` 显示 `—` + 「这个供应商不提供额度信息」，不是错误红字。

### 5.4 获取模型列表

`lib/listing.js:fetchModelIds(base, token, signal)`：GET `/models`，认 `payload.data | payload.models | 数组`，
元素可为字符串/对象 `id|model|name|slug`，去重，最多 500。失败抛中文原因。
`host.js` 的 `POST /quota/models-list`：body `{base, token}` 或 `{id}`（用已存 token），返回 `{ok, base, models}`。
前端：`client.js` 在添加表单与编辑区各有一个「获取模型列表」按钮 + 下拉；手机端 `lib/panel.js` 的 `listModels` 动作
拉取后缓存到 `modelLists`（按 base），视图重建后模型字段变 select；`native.js` 的只读面板不再有该动作。
（注意：`lib/native.js` 的 `usage` 面板只读，若要加模型相关功能去 `routes` 面板。）

### 5.5 导入 / 导出 / 分享

- 网页 `/quota/export`：`exportAccounts` 写 `$DSH_HOME/exports/quota-accounts.json`（或手机下载目录）并返回
  `pack`；前端 `Blob + a[download]` 下载 `quota-accounts.json`，不允许下载时退回剪贴板。
- 网页 `/quota/import`：接受 `{pack}`（JSON 对象或字符串）、`{path}`、空 body 走默认目录；前端还有原生 `<input type=file>`
  选文件（文件名不限），读文本→解析→POST。
- 默认目录（`lib/store.js:EXPORT_DIRS`）：`/sdcard/Download/DSH-Go`、`/storage/emulated/0/Download/DSH-Go`、
  `/sdcard/Download`、`/storage/emulated/0/Download`、`$DSH_HOME/exports`。
- `POST /quota/share`（网页）：`readAccounts()` → `packAccounts` → `lib/lan.js:startShareServer()` 起临时 Node
  `http.createServer`，监听 `0.0.0.0:0`；返回 `{url, urls[], port, expiresAt, secondsLeft, count, discoverable, lan[]}`。
  下载地址 `http://<lan ip>:<随机端口>/<token>`，Content-Disposition attachment，按随机 token 认路（其它 404），
  超时 15min 或 5 次后关闭。**不要改回用引擎自己的端口**：引擎默认只绑 `127.0.0.1`，别的设备连不上。
- **分享状态只有一份**（`lib/lan.js` 模块级），电脑路由和手机 `lan` 面板都读写它：手机发起的分享在网页端也看得到、也能停，反之亦然。`POST /quota/share/stop` 停掉本机全部分享。
- 有分享时才在 UDP `39876` 应答探测；`shareInfos` 空了就把应答端口一起关。
  **不要改成常驻广播/轮询**：用户要的是「双方都需要时才动」——分享方点「发起分享」、接收方点「搜索附近」。
- `POST /quota/nearby`：`search()` 发一次探测（各网卡子网广播 + 255.255.255.255），
  只把 `id/device/platform/address/secondsLeft` 给浏览器；完整地址（含 token）留在主机内存里。
  `GET /quota/nearby` 只读上一次结果、不发探测。自己的分享不会被自己搜到。
- `POST /quota/nearby/import`：`fetchShare(id)`（`redirect:'manual'`、10 秒超时、2 MB 上限）→ `importAccounts`。
- `lib/links.js` 的链接池只存网址/备注/账号 id；`POST /quota/links` 的 `action` 是 `add/update/remove/move`，
  `normalizeLinkUrl()` 只放行 http/https（挡 `javascript:`/`data:`）。
- 手机导入三条路：①`panel.js:pickImportFile` → 系统文件选择器 → `importPicked`（`scope.dshGo.readPickedFile`，需 `caps.features` 含 `files`）；
  ②默认下载目录 `readExportFile()`；③「从文件导入（可填路径）」表单填 `data.path` → `readExportAt()`。
- 手机「局域网分享」面板（`native.js:panel('lan')`）：`startShare` / `refreshNearby`（内部调 `search()`）/ `stopShare` / `stopAll` / `copyShare` / `importNearby`；
  视图由 `buildLanView(caps)` 生成，本机分享和附近设备各一块。
- 前端/后端交互都走 `/quota/*`。**不要无条件调用 `ctx.connection.requestRejection(req)`**：DSH 0.4 已移除它，
  调用会抛 `requestRejection is not a function`，WebServer 会把 handler 异常统一答成 HTTP 400。`host.js:rejected()`
  现在仅在旧版存在该方法时使用；DSH 0.4 的信任校验由 WebServer 路由默认 `auth: 'required'` 完成。

### 5.6 界面槽位

- 网页 `client.js`：`conversation.input.dock` id `quota-strip`（`QuotaDock`，输入框上方居中条），`main` key `quota`
  （`QuotaPanel`：页签 `quota` 账号、`routes` 模型分组、`links` 共享链接），`sidebar.panellist` id `quota`（图标）。
  `DICTS` 中英键必须一一对应。链接编辑表单必须是独立组件 `LinkForm`（在普通函数里调 `useState` 会破坏 hook 顺序）。
- dsh-go：`package.json.dshGo.contributes.composer.strip[0]` id `quota` → panel `usage`；panels `usage` / `routes` / `lan`；
  `dshGo.capabilities: ['files']`（选文件导入的前提；App 不支持时视图里自动降级成提示文字）。
  `lib/native.js:apply` 用 `ctx.dshGo.strip('quota', ...)` 和 `.panel('usage', {...})`；`lib/panel.js:panel` 用 `.panel('routes', {...})`。
- 两个面板标题都带 `v${VERSION}`。所有 `action.id` 必须在 `actions` 里有实现。

### 5.7 在线更新（v1.3.0 引入；v1.3.2 增加确认、结果提示和手机管理器路径）

- 公开仓库后 `lib/update.js` 匿名访问 `https://api.github.com/repos/0314wdc/local-quota/releases/latest`；
  **不回退到 npm、不做搜索**（用户明确不发布 npm）。
- `downloadUpdate()`：Release tag → 下载 `*-manifest.json`（校验 `name` / `version`）→ 按平台取
  `manifest.platforms['dsh-go']`（`.tgz`）或 `manifest.platforms.desktop`（`-desktop.zip`）→ 下载资产 → 校验字节数 +
  sha256 → 纯 Node 解包（`extractTarGzEntries` / `extractZipEntries`）→ 校验 `package.json` name/version 与必需文件
  （v1.3.2 起还要求 `lib/native.js`、`lib/panel.js`、`lib/update.js` 等入口文件齐全）。
- `installDownloadedUpdate(plan)`：备份到 `$DSH_HOME/local-quota-backups/` → 覆盖插件目录 →
  写 `$DSH_HOME/local-quota-last-update.json`。电脑网页和手机回退路径用它。
- **电脑网页**：标题栏最右侧「在线更新」→ `window.confirm` 确认 → `POST /quota/upgrade` →
  `onlineUpdate()`；结果提示在按钮旁。v1.3.1 的流程基础上增加确认与位置调整，重启 DSH 后生效。
- **手机**（`lib/native.js`）：
  1. 第一次点「在线更新」只把 `updateUi.prompt=true`，视图出现 callout + `confirm`，**不开始下载**；
  2. 只有 `event.value.confirmed === true` 才设置 busy、启动后台 `runUpdate()`，并返回一个
     “正在检查更新”的 toast；取消只清状态；
  3. `runUpdate()` 用 `downloadUpdate()` 下载/校验，不占用 native `pending`（协议最大只有 60 秒；
     v1.3.1 的 `timeoutMs: 180000` 会被夹到 60 秒）；
  4. 下载并校验成功后，**优先**调用 DSH 插件管理器：
     `ctx.get('pluginManager').installBundle(暂存tgz, { enabled: true, saveExact: true, expected: {...} })`。
     tgz 存到 `$DSH_HOME/local-quota-updates/local-quota-<版本>.tgz`，必须跨 App 重启保留（pnpm 的 file: 依赖）。
     若管理器的错误信息含 `already-installed`（宿主有 HMR 时会拒绝安装到同名依赖），才回退
     `installDownloadedUpdate()`；回退若存在 `ctx.get('hmr').runExclusive`，先把写文件包进去；
  5. 结果/失败通过 `updateUi.notice` + `ctx.dshGo.refresh('usage')` 显示在面板 callout，
     失败同时写 `ctx.logger.warn('local-quota: 在线更新失败 …')`。更新成后提示重启 App。
- 手机管理器路径尚**未真机验证**；具体根因、可观测信号和测试步骤见 `PHONE-UPDATE-DEV.md`。
  如果用户再次看到「插件已停用或找不到」，先按那个文档收集 `pluginManager`/`hmr` 是否存在、
  `installBundle` 返回值和 App 重启后的状态，不要继续盲目直接覆盖文件。
- 电脑也可以拿同一份 `.tgz` 更新，但桌面平台按 manifest 选择 `-desktop.zip`（两者代码完全相同，zip 根目录为
  `local-quota/`，tgz 根目录为 `package/`）。**绝不能让手机收到 zip**：manifest 校验失败就拒绝，不猜附件。
- 直接覆盖路径保留旧目录里不属于新包的文件（开发机 clone 的 `.git`、`DEV.md` 等不会被删）。备份不包含 `.git`/`node_modules`。
- 直接覆盖后当前进程仍是旧模块（Node 模块缓存），所以 UI 提示「重启 DSH / 重启 App 后生效」。不要宣称无需重启。
- DSH 0.4 的 `/quota/upgrade` 曾因上面的 `requestRejection` 兼容问题返回 400（v1.3.0）；v1.3.1 已修复。
  DSH 0.4 下若所有 `/quota/*` 都显示 `http-400`，先手动升级到 v1.3.1 或更新版，再使用在线更新。

## 6. 契约与踩坑（改代码前必读）

### 6.1 cordis inject / 上下文

- `index.js` 必须 `export const inject = ['llm']`，否则 `ctx.llm.registerAdapter` 会抛
  `cannot get property "llm" without inject`，整个插件变 failed。读取其它服务用 `ctx.get('settings')`
  （`get` 不受 inject 限制）或 `ctx.inject([...], cb)`。`lib/models.js:deps()` 已封装。
- 插件 `apply()` 各段 try/catch，适配器失败只降级并写 `local-quota.log`；但新增 `inject` 需求必须声明。

### 6.2 `LlmAdapter` 契约（`@deepseek-ai/dsh-llm/lib/types/index.js`）

基类方法（**全部要存在**，只检查是否为函数）：
`providerInfo(provider)`、`providerRetryPolicy(provider)`、`imageRequestPricing(provider, model)`、
`imageRequestTarget(provider, model, image)`、`listModels(provider)`、`resolveModel(provider, model)`、
`prepareCall(provider, model)`、`stream(options)`。

- `imageRequestPricing` / `imageRequestTarget` **必须同步、无 I/O**，返回 `undefined` 或 `{width,height,maxBytes}`。
  曾经只实现后 6 个，结果切换模型时压缩上下文调用 `imageRequestPricing` 抛
  `...imageRequestPricing is not a function` → `MODEL_SWITCH_COMPACTION_FAILED`。`scripts/smoke.mjs` 已列出全部 8 个做守护。
- `stream(options)` 的 `options` 至少有 `provider, model, messages, system, tools, stop, temperature, maxTokens, reasoningEffort, signal`。
  返回 async iterator（不是 Promise），产出 StreamChunk，最后必须发 `finish`（带 `reason`，`usage` 要在它前面）。
- `providerInfo` 的 `id` 必须等于 provider；`name` 即选择器分组标题。
- `listModels` 条目必须带 `provider,id,name`；`resolveModel` 带 `context`/`defaultMaxTokens`/可选 `reasoning`。
- 改 `wire.js`/`adapter.js` 后至少跑 `npm test`，并最好接真实中转站做一次流式+工具调用+压缩切换验证（临时套件里有
  真实流式测试脚本，但未入库）。

### 6.3 dsh-go 面板（`lib/panel.js`、`lib/native.js`）

- **`collapsible` 里不要放 `form`**：真机上会显示「这部分无法显示」。1.0.0 能跑的组合是
  `collapsible > keyValue/progress/actions/text`；`form` 永远放在顶层。
- 当前"点按钮打开表单"的实现：模块级 `let target = {id,mode}`（`panel.js`；`native.js` 的 usage 面板已只读，没有这套表单），按钮动作
  `openAdd/openImport/openEdit/openModel/openEffort/closeTarget` 改 `target` 并返回 `{refresh:true}`，
  `buildView/buildPanelView` 根据 `target` 在顶层插入唯一一个 `form`。表单提交后也可 `refresh:true`，或返回
  `pending` + `result`（手机端 `ctx.dshGo` 支持异步动作，见 `native.js` 的 `refreshAll`）。
- 已验证节点类型（保持只在这些里面）：`stack,row,metric,emptyState,collapsible,keyValue,progress,form,textField,select,actions,action,confirm,text,callout`
  （`callout` 用于 panel 注册失败、在线更新确认和结果状态；`confirm` 只用于在线更新确认的顶层确认/取消）。
  不要用 `row` 塞 `action`；动作用 `actions.items[].action`。
- 绑定：`bind: 'data.xxx'` 且字段值可用 `{ $: 'data.a[i].title' }`；`option` 的 `value` 用普通字符串。
  下拉的 `value` 建议同时给；模型列表拉取后 `modelLists.get(base)` 变 `select`。
- 手机端表单字段名规范化：`collectForm` 会把 key 小写去横线（`m.<uuid>.label` 的 uuid 横线被去掉），
  用 `matchAccountId` 还原。`flattenFields`/`field` 用于 panel（不规范化 UUID，但要兼容 `data.` 前缀、大小写）。
- 区域：`usage` 面板只读，只有 `refreshAll` 和 `updatePlugin`（后者先进入确认视图，更新结果用 callout 显示；
  `data` 推载荷，`view` 不引用未提供字段）；全部编辑/导入在 `routes` 面板。别把编辑入口加回 `usage`，用户明确要求。
- 真机不能自动测：开发机没有 dshGo。用 `cua` 之类的桩宿主测完要告诉用户上真机验证。

### 6.4 Web 面板（`client.js`）

- 不是 JSX/打包：整个文件包在 `window.__ModuleLoader__.load({id:'local-quota', factory(require){...}})`；
  只用 `React.createElement`；不要引入外部库。
- 三个槽位注册；词典 `DICTS.en` / `DICTS.zh` 键完全一致（临时测试 `lq-i18n` 会检查，未入库；自己可 grep）。
  `t('errors.xxx')` 用 `errorText` 处理 `http-<n>`；`softQuotaError` 判断无额度供应商。
- 账号页 `AccountRow` 只读：没有编辑/删除按钮，底部一行 `goRoutes` 指路；不要恢复编辑入口。
  「模型分组」页 `RoutesTab` 负责所有编辑：每账号行有编辑/删除账号，编辑区里有名称、归类、模型列表（档位/删）、
  加模型（模型 ID+档位+添加）、获取模型列表；添加账号是「＋ 添加账号」按钮展开的顶层表单（`addOpen`），
  缺 Token/模型有 `addWarn` 文案。`doExport` 用 `saveFile`（Blob+download），失败才剪贴板。`doShare` 显示链接。
- 网页按钮文案中英：`export`/`share`/`import` 等在 `DICTS`；新增文案必须同时加 en/zh 并跑 i18n 检查。
- `client.js` 的 `PLUGIN_VERSION` 与 `package.json`/`store.VERSION` 同步。

### 6.5 打包/发布

- `dsh-go` 安装入口要 `.tgz`（npm tarball，根目录 `package/`），不是 zip；电脑可用 `npm install file.tgz` 或
  解压 zip + `link:`。`package.json` 的 `files` 白名单要包含 `cordis.patch.yml`（历史 bug：漏了它电脑版注册不进 bundle）。
- 以 `npm pack` 为准，不要手改 tarball 内文件；`scripts/pack.mjs` 只出 tgz，`scripts/release.mjs` 出 tgz + desktop zip + manifest + 发布说明。
- **平台包不能混用**：手机 dsh-go 只认 `.tgz`（根目录 `package/`），`-desktop.zip` 只用于电脑手动解压/桌面更新。
  `lib/update.js` 已按 `manifest.platforms['dsh-go']` / `manifest.platforms.desktop` 选资产并校验 sha256；
  不要改成"取第一个附件"。所以 2026-12-31 起每个 Release 都带 manifest。
- `.gitignore` 排除 `node_modules/ dist/ *.tgz *.zip quota-accounts.json *.log .env`，不要删这些规则。
- GitHub Actions `.github/workflows/release.yml` 在 tag `v*` 上跑 `npm test`、`npm run release:assets -- --out dist`、
  解包检查、`softprops/action-gh-release@v2` 上传 tgz + `-desktop.zip` + manifest，并以 `dist/RELEASE_NOTES.md` 作为 Release 正文。
  改 workflow 需要提交到 main 才能用。发布前把版本改三处（见 §7.5）。

## 7. 怎么改功能（recipes）

### 7.1 加/改一个账号字段（例如 `note`）

按顺序改：`lib/store.js`（`shapeAccount`/`updateAccount`/`packAccounts`/相关默认值）→ `lib/host.js`（路由 body 到
`addAccount/updateAccount`，响应里 `accountState()`/`modelsState()` 暴露）→ `lib/models.js:buildRoutesView`（若面板要显示）
→ `client.js`（表单、列表、`RoutesTab`/`QuotaTab` 状态）→ `lib/native.js`/`lib/panel.js`（两套面板表单字段，
旧记录默认值）→ `scripts/smoke.mjs`（如字段影响契约/视图）→ README → 版本号三处。注意字段进了 `packAccounts`
就会进导出包/分享文件，明文 token 已是敏感项。

### 7.2 加一个网页 HTTP 接口 / 面板动作

- 网页：在 `lib/host.js` 的 `apply(ctx)` 里 `ctx.effect(() => ctx.webServer.register({kind:'exact',path:'/quota/xxx',handler:async(req,res)=>{...}}), 'quota: ...')`；
  新 handler 开头 `if (rejected(req, res)) return`（分享下载服务除外，它不在 webServer 上）。新增路径要同步 `trace(...)`
  的列表和 `verify-package` 之类；前端 `client.js` 加 `const XXX_PATH = '/quota/xxx'` 并 `fetch`（放 `post()`/新函数）。
- 手机面板：在 `lib/panel.js` 的 `actions` 加 `async xxx(s,event){...}`，在视图里用 `{ type:'actions', items:[{label,icon,action:{id:'xxx', args:{...}}}] }`
  或 `submit:{id:'xxx'}` 引用；返回 `{toast,refresh:true}` 或 `{pending:{...},result:async(signal)=>({toast,patch})}`。
  `native.js` 同理（`usage` 只读，不要加；路由相关去 `panel.js`）。
- 动作需要同步 `scripts/smoke.mjs` 的契约检查（孤儿动作/未实现动作会被抓）。

### 7.3 改模型选择器里的分组/别名行为

- 分组 id：`lib/store.js:routeIdFor` 与 `groupAccounts`（重名冲突加 `-2`）。改路由 id 会让用户现有
  `agent-default-model` 指向失效——要迁移或提示。
- 条目 id/别名：`lib/adapter.js:entryId/splitModelId/listModels/resolveModel`；`models.js:readRoutes` 的 `name`；
  `client.js`/`panel.js`/`native.js` 的展示字符串也是 `${label}-${model.id}`。改别名要全局搜 `-${model.id}` 与
  `entryId`。`client.js` 的 `use()`/`panel.js` 的 `use` 动作传 `entry = accountId#modelId`，别只传 model.id。
- `buildSnapshot` 会影响路由集合；`applyModels/follow` 4 秒同步。

### 7.4 新供应商 / 新协议

- 任何 OpenAI Chat Completions 兼容（`{base}/chat/completions`）的供应商**无需改代码**：添加账号填 base/token/model 即可。
  没有 `/models`、没有配额响应头也能保存，额度显示「不提供额度」。
- 若供应商不是 Chat Completions（例如 Anthropic Messages、Gemini），需要改 `lib/wire.js`（请求投影/SSE 解析）或
  在 `adapter.js:run` 按 base/协议分派；这属于大改，先看 `dsh-our-free-model` 参考实现的状态机与测试，别破坏
  `StreamChunk` 时序。新协议尽量在 `wire.js` 做投影，适配器保持一个 `LlmAdapter` 契约。

### 7.5 版本号与发版（必须做）

1. 改三处：`package.json.version`、`lib/store.js:VERSION`、`client.js:PLUGIN_VERSION`，建议同步 README 示例文件名。
2. `npm test` 必须全绿；再按 §8 手工验证。
3. `git add -A && git commit -m "..." && git tag vX.Y.Z`。
4. `git push origin main && git push origin vX.Y.Z`，等 GitHub Actions 成功并确认 Release 有
   `local-quota-X.Y.Z.tgz`、`local-quota-X.Y.Z-desktop.zip`、`local-quota-X.Y.Z-manifest.json` 与
   手机/电脑说明（发布说明由 `scripts/release.mjs` 生成，勿手写漏项）。
   不要移动/覆盖已发布的 tag（会破坏已安装用户的更新判断）；发错就发新版本号。
5. 发布后在 `DEV.md` §2.4 追加一行，写清版本/提交/测试结果/下一步。

## 8. 测试与验收

**仓库内（必须跑）**

```sh
npm test
# = node scripts/smoke.mjs
# 覆盖：10 个文件 node --check；LlmAdapter 基类 8 个方法都在且 image* 同步；两个 dsh-go 面板动作闭环 +
# 不把 form 嵌进 collapsible；同组账号合并成一个路由、条目别名。
npm run release:assets -- --out dist  # 应生成 tgz、-desktop.zip、-manifest.json、RELEASE_NOTES.md
# 检查 zip 可解压、条目为 local-quota/…，且与 tgz 的文件列表一致
```

**上一台开发机的额外临时套件（在 `%TEMP%`，未入库，别假设新机器有；可参考思路但不要依赖）**：
`lq-contract`（适配器方法）、`lq-audit`（面板/HTTP/导入导出）、`lq-native`（绑定值能取到）、`lq-actions`/`lq-provider`
（动作×载荷形状、无额度供应商）、`lq-wire`（SSE/工具/用量/免费流）、`lq-export2`（下载文件）、`lq-import`（路径导入）、
`lq-list`/`lq-list-ui`（获取模型列表/下拉）、`lq-mobile`/`lq-mobile2`（手机面板顶层表单）、`lq-share`（分享临时端口、
0.0.0.0、5 次/15 分钟、下载内容）、`lq-readonly`（账号页只读）、`lq-cordis`（真实 cordis 代理）、`lq-edit`、`lq-view`、
`lq-client`、`lq-shallow-edit/routes`。其中一部分需要用真实账号文件/真实网络，运行前先看脚本。

**在真实 DSH 上验证（开发机）**

- 网页版：DSH 的插件管理里禁用再启用 `local-quota` 热重载（或重启引擎）。看 `$DSH_HOME/local-quota.log` 应出现
  `apply start` → `registered routes=[...]` → `host routes registered under ...`（含 `/quota/share(+)`）；若只有 apply start，
  看下一行 `applyModels failed`。然后刷新 GUI（URL 可能每次重启变）→ 侧栏「余量」→ 两个页签、输入框上方余量条、模型选择器分组。
- dsh-go：把 tgz 装到真机、重启 App；确认 `剩余额度 · vX.Y.Z` / `模型路由 · vX.Y.Z` 标题、折叠块能展开、`编辑`/`加模型`
  按钮弹出顶层表单（不应出现「这部分无法显示」）、`获取模型列表` 下拉、`局域网分享`（网页版）。
- dsh-go 在线更新/原生界面问题：先按 `PHONE-UPDATE-DEV.md` 做真机测试，不要只在 `npm test` 通过后就宣称手机可用。
- 不联网环境只跑 `npm test`；真实流式/额度依赖供应商网络，别在 CI 里做。

## 9. GitHub、安装与更新流程

### 9.1 当前 Remote / 登录

- `origin = https://github.com/0314wdc/local-quota.git`（**公开**）；git 凭据由 **Git Credential Manager** 管理，
  账号 `0314wdc` 已存在本机 Windows 凭据管理器。换机器/掉登录：
  `git-credential-manager github login --browser`（或 `--device`），不要找用户要密码/验证码。
- `git push` 成功后：`git status` 应显示 `main...origin/main` 同步。当前发布 `v1.4.1`（tag `v1.4.1`；
  资产大小 / sha256 / Actions run / Release id 在发布后补到本节，或直接看 Release 页）。
- `v1.4.0`：电脑端局域网互传 + 共享链接池（Android/手机端尚未接）。`v1.4.1` 合并手机 AI 的改动。
- 上一版 `v1.3.1`：tag `v1.3.1` → commit `fb01435` → Actions #52921630381 success → Release id `505034234`；
  `local-quota-1.3.1.tgz` 79,474 bytes（sha256 `14916276ae8453dcbe56785ae1b959d709a73e1d3f35327599de15feb745dbfa`）、
  `local-quota-1.3.1-desktop.zip` 91,704 bytes（sha256 `ad58b659db7d9fca0ac4f820dc9c6ce4e59a793d51d9967f41104d8f7d676985`）。
- 更早的 `v1.3.0` / `v1.2.0` 记录见 git 历史；DSH 0.4 不要安装 v1.3.0（网页 `/quota/*` 会 400）。
- Release 说明由 `scripts/release.mjs` 自动生成。已用真实网络把 Release 的手机 tgz 与电脑 zip 各下载并装进
  临时旧目录验证（未入库的临时套件，不依赖它们做回归）。
- **历史说明**：`v1.3.0` 是首个公开版本；为使公开仓库只包含干净历史，2026-12-31 用当前文件树新建了公开仓库，
  旧私有仓库保留为归档、不公开。不要依赖任何更早的 commit SHA / Actions run / Release；以当前仓库和
  `releases/latest` 为准。
- 命令行访问如超时，可先检查本地 DNS；只在本机 git 配置里放临时解析地址，不要写进代码或文档。
- 如需用 API 做发布检查，可 `git credential fill` 取 `password`（OAuth token）仅在内存中使用；**绝不要打印 token、
  写入文件或放进提交**。

### 9.2 给用户的安装方式（摘自 README）

- 手机 dsh-go：App 插件页选 `local-quota-<版本>.tgz`；或
  `tar -xzf local-quota-<版本>.tgz -C $DSH_HOME/dsh-go/plugins/local-quota --strip-components=1`。
- 电脑：`cd $DSH_HOME/profiles/<profile> && npm install /path/local-quota-<版本>.tgz`，再把 `"local-quota"` 加进
  `package.json` 的 `dsh.profile.bundles`，重启引擎；或解压 zip 后用 `dependencies.local-quota = "link:/abs/path"`。
- 账号迁移：网页版「局域网分享」或「导出」→ 另一台设备导入/选文件；手机默认下载目录 `/sdcard/Download/DSH-Go` 等，
  见 §5.5/README。导出文件是明文 token，别外传。

### 9.3 在线更新（v1.3.0 引入；v1.3.2 确认 + 手机管理器路径）

- 细节见 §5.7 / `lib/update.js`；入口网页 `POST /quota/upgrade`、手机 usage 面板 `updatePlugin`。
- v1.3.2 起：网页先弹确认；手机先显示确认条并后台更新，结果写入面板 callout；手机优先
  `pluginManager.installBundle`，避免直接覆盖活动插件目录。真机验证与排查见 `PHONE-UPDATE-DEV.md`。
- 用户明确决定：**不发布 npm、不提交插件市场、不搜索**；仓库公开只为让插件匿名读取 GitHub Releases。
  `package.json` 保持 `"private": true`。不要擅自改为公开 npm 包或提交市场（会违背用户决定）。
- 隐私：公开仓库在 2026-12-31 新建为干净历史，文档与 git 历史不含本地用户名/绝对路径/个人实测账号数据，
  无真实 token 入库；旧历史只保留在私有归档，**必须保持私有**。发布新版本时不要写本机路径、真实账号、真实接口统计。
  `quota-accounts.json` 在 `$DSH_HOME`，永远不进仓库。
- 首次升级到带 updater 的版本仍需手动安装一次；之后才能点插件内「在线更新」（旧版没有更新代码）。
- 服务器是公开仓库的 `api.github.com` 匿名访问，频率限制 60 次/小时/IP；失败要给出原因，不要静默。
- 校验清单：`manifest.version == tag`、平台存在、sha256 长度正确、下载后 sha256 相同、包内 `package.json` name/version 正确、
  解包拒绝 `..`/绝对路径/符号链接。改动更新器必须保留这些检查并跑 `npm test` + 用 mock API 真实装两条平台路径。

### 9.4 用户问过的「能不能搜索到插件」（2026-12-31 核实）

- **dsh-go 手机版**：App 自带插件市场搜索（**DSH Go Market** 视图 + **Community** 视图，默认社区源 DSH Market Pro，
可切 dshfind）。但收录对象是**公开 npm 包或公开 Git 仓库**上的 format-1 index 条目；我们的仓库现已公开，但包仍是
`"private": true`、没发 npm、也没提交任何 index，所以**搜不到**。要出现：① 发 npm 或补齐 LICENSE/keywords `dsh-plugin`/`dsh-bundle`
  正确 `engines.dsh`）；② 等社区索引自动收录（DSH Market Pro / dshfind），或向官方
  `https://github.com/ccch1mneyyy/dsh-go-market` 提 `plugins/<name>.json` PR（自动化检查后合并，Pages/CDN 刷新约 10+10 分钟）。
- **DeepSeek Harness 网页版**：默认只有已安装插件列表，没有可搜索的官方索引源；要搜索需开启实验性
  **Custom plugin indexes**（Plugins → Experimental plugins），在 Discover 里添加一个 format-1 index URL；
  DSH 官方文档 `docs/user/guide/plugin-market.md` 明说 "DSH ships no index source"。目前我们的插件不在任何
  index 中，所以**搜不到**。如果 dsh-go 社区索引收录了，DSH 里也可以尝试把同一个 index URL 加进去。
- 结论：搜索和"应用内更新"是两件独立的事。用户已选择**只要在线更新**，不做 npm/搜索；不要再主动上架市场。

## 10. 多设备配置同步（仅方案，未实现）

用户 2026-12-31 提出：手机上添加的账号/模型/密钥要共享到自己的电脑和其他设备。当前插件只有手工导出/导入和局域网
临时分享（见 §5.5），**没有**云端持久同步。候选方案（待用户选，不要擅自实现/上云）：

| 方案 | 稳定性 | 部署成本 | 适合 | 主要缺点 |
| --- | --- | --- | --- | --- |
| GitHub 私有仓库 / Gist（或 Gitee 等 Git 服务） | 高 | 低：一个最小权限 token | 已有 GitHub、要版本历史 | token 管理；国内网络可能不稳；冲突要按版本/三方合并 |
| WebDAV（坚果云 / Nextcloud / NAS） | 高（取决于服务） | 低：填 URL+应用密码 | 国内手机+电脑都在用网盘，跨平台 | 各服务限流/文件锁不同；仍要处理冲突 |
| S3 兼容（Cloudflare R2、Backblaze B2、MinIO） | 很高 | 中：桶+密钥 | 长期稳定、纯 API、成本低 | 配置多，手机/国内访问速度看节点 |
| 自建小服务（Cloudflare Worker+D1/KV 或 VPS） | 高（需维护） | 中高 | 完全自控、定制合并逻辑 | 要自己部署、域名、备份和安全更新 |
| 局域网 / Tailscale 点对点（当前分享扩展为常驻） | 中（依赖某台在线） | 低 | 同一 Wi-Fi 临时用，不想上云 | 电脑关机/不在同一网就不行，不算"稳定云端" |

若实现，建议底线：在主机端用用户口令派生密钥（Argon2id/scrypt）做 AES-256-GCM 加密后再上传（服务器只能看到密文）；
每台设备记住上次同步 revision/etag，冲突时保留两边并提示合并；密钥/口令绝不写进仓库或日志；上传需明确用户操作
或在设置里开关。**当前只有一个 `quota-accounts.json` 单文件、无 revision 字段，冲突合并需要先设计。**

## 11. 快速命令

```sh
npm test
npm run release:assets -- --out dist
git status --short --branch
git log --oneline --decorate -3
git tag --list
git push origin main
git tag vX.Y.Z && git push origin vX.Y.Z
# 确认 Actions / Release（有 token 时；不要在日志里打印 token）
#   Invoke-RestMethod https://api.github.com/repos/0314wdc/local-quota/actions/runs -Headers @{Authorization='Bearer ...'}
```

---
**交接完成标准**：新 AI 能独立完成 —— 读本文 → `npm test` → 找到对应模块 → 按 §7 改一处功能 → 用 §8 验证 →
按 §7.5 发版 → 在 §2.4 追加记录。如果发现本文与实际代码不符，以代码为准并**立即更新本文**。
