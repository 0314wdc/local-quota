# 手机端原生面板 / 在线更新排查（给手机 AI 的开发文档）

> 完整施工单（排查 + 选文件导入 + 局域网共享自动发现）见 [PHONE-AI-CHECKLIST.md](./PHONE-AI-CHECKLIST.md)。

日期：2026-12-31

v1.3.2 已把更新确认、结果提示和手机安装路径改成下面这样，但**手机真机仍未验证**。
如果还有问题，请按本文的步骤测试并把结果发回；不要先重复“直接覆盖插件目录”的旧做法。

## 1. 用户看到的症状

用户在 DSH Go 的「设置 › 插件 › 本插件 › 原生界面」看到：

- 问题：**插件已停用或找不到**
- 指向 `/runtime/usage`
- 另一个同类路径（界面里显示为 `/runtime/usage/life…`）提示「提示太频繁，已略过」
- 同一处能看到「最近视图 2.3 KB」「最近响应 5 毫秒」

这是 DSH Go 原生诊断页，不是额度接口。`/runtime/usage` 是面板 `usage` 的调试路径
（见 DSH Go 仓库 `app/lib/plugins/native/native_surface.dart` 的 `NativeSurfaceKey.pointer`）。
「插件已停用或找不到」对应 App 字典里的 `plugslotsCodeNotFound`，来源是桥接返回的
`not-found`（`app/lib/plugins/native/native_model.dart` 的 `nativeIssueText`）。

DSH Go 桥接源码（`runtime/bridge/dsh-go-bridge/lib/native/core.js`）只在 Cordis 里能找到
`entry.fiber` 且没有 `disabled` 时才把插件及其原生贡献列出来。所以这条消息表示：
**宿主当前没有拿到本插件的原生面板条目**，最常见的情况是插件被停用、卸载、加载失败，
或热重载/重新组合时 fiber 暂时不在。

## 2. 当前实现为什么可能踩到这个坑

v1.3.1 及以前，手机更新按钮 `lib/native.js → actions.updatePlugin` 的流程是：

1. `onlineUpdate({ platform: 'dsh-go' })` 下载 GitHub Release 的 `.tgz`，校验后解包；
2. `installFiles()` 用 `cpSync()` **直接覆盖正在运行的插件目录**；
3. 返回 `{ pending: { timeoutMs: 180000 }, result: async () => ({ toast }) }`。

两个已知问题：

- DSH Go 原生协议规定延后结果 `pending.timeoutMs` 最大 **60 秒**（超过会被桥接夹到 60 s）。
  180000 实际只生效 60000；下载/安装超过窗口就会 `void timeout`，用户看不到成功/失败提示。
- 手机上的插件是从本地 `.tgz` 安装到 DSH profile 的依赖。直接改正在运行的包目录**绕过了
  DSH 的插件管理器及其 pnpm/重启流程**。如果宿主在文件变化后发生 HMR、重新组合或
  包状态检查，`entry.fiber` 可能消失或加载失败，原生面板就会显示“插件已停用或找不到”。
  这个问题不一定能只靠插件代码彻底修复——它是宿主插件生命周期的问题。

**待确认**：用户是在更新过程中看到这个提示，还是重启 App 之后仍然如此。
如果重启 App 后插件恢复，更像是更新时热重载/临时摘除；如果重启后仍不行，则要查新包
是否被宿主真正安装、入口是否加载异常。

## 3. v1.3.2 做了什么

### 3.1 先确认再更新

`lib/native.js` 用模块级 `updateUi`：

- 第一次点「在线更新」只设置 `prompt=true` 并返回 `{ refresh: true }`；
- 视图出现 `callout`（确认说明）+ `confirm`（`id: 'updatePlugin'`，确认/取消）；
- `confirm` 回调的 `event.value` 是 `{ confirmed: true | false }`。只有
  `confirmed === true` 才会开始下载/安装；取消只清状态，不动文件。

### 3.2 更新不占 pending 窗口，结果写回面板

- 确认后 `updateUi.busy = true`，后台执行 `runUpdate(zh)`；
- 初始 toast 只提示“正在检查更新”，不再把最终结果交给 60 秒的 `pending`；
- 每次状态变化后调用 `ctx.dshGo.refresh('usage')`，`buildView()` 根据 `updateUi.notice`
  显示 callout；成功、已是最新、失败都会留在面板上；
- 失败同时写 `ctx.logger.warn('local-quota: 在线更新失败 …')`；
- 若用户关闭再打开面板，状态仍在本次进程内；重启 App 后状态文件/版本标题会重置。

### 3.3 手机优先走 DSH 插件管理器

`lib/update.js` 现在拆成：

- `downloadUpdate()`：取 latest Release、校验 tag/平台 manifest/字节数/SHA-256、解包并检查完整文件集
  （同时检查 `lib/native.js`、`lib/panel.js` 等必需文件）；
- `installWithPluginManager(manager, plan)`：把校验过的 tgz 写到
  `$DSH_HOME/local-quota-updates/local-quota-<版本>.tgz`，再调用
  `manager.installBundle(path, { enabled: true, saveExact: true, expected: { name, version } })`；
- `installDownloadedUpdate(plan)`：旧的直接覆盖路径（保留给没有插件管理器的宿主）；
- `onlineUpdate()`：`downloadUpdate + installDownloadedUpdate`，网页端仍走这个。

手机 `runUpdate` 的顺序：

1. 有 `ctx.get('pluginManager').installBundle` → 先走管理器路径；
2. 管理器抛错且消息含 `already-installed` → 才回退到 `installDownloadedUpdate()`；
   回退时如果存在 `ctx.get('hmr').runExclusive`，把写文件包在里面，避免写到一半被自动重载；
3. 没有插件管理器 → 直接走旧的写文件方式。

管理器路径**尚未真机验证**。可能的预期结果：
`installBundle` 返回 `application: 'restart-required'`，旧插件继续运行到重启；
重启后新文件生效。若 App/宿主有 HMR，它也可能返回 `applied` 或 `already-installed`。
请按第 4 节记录真实返回。

## 4. 给手机 AI 的测试步骤

### 4.1 准备

- 记录 DSH Go App 版本、宿主 DSH 版本、手机系统；
- 从 GitHub Releases 手动安装 `local-quota-1.3.2.tgz`（如果现在插件在“已停用”状态，
  先在插件页重新安装；不要只热更新 App）；
- 打开插件详情，确认它处于启用状态，记下安装来源（本地归档还是目录链接）。

在 `lib/native.js` 的 `apply(ctx)` 内临时加日志（测试后删掉，别提交）：

```js
ctx.logger?.info?.('local-quota: pluginManager=' +
  typeof ctx.get?.('pluginManager')?.installBundle +
  ' hmr=' + Boolean(ctx.get?.('hmr')))
```

### 4.2 确认和提示

1. 打开「余量」面板，点「在线更新」：应出现确认说明和「确认更新 / 取消」，**不得开始下载**；
2. 点「取消」：确认块消失，文件、版本都不变；
3. 再点「在线更新」并确认：面板应出现“正在检查并更新…”，随后出现成功/失败的原因；
4. 观察 `/runtime/usage` 是否还在，面板是否消失。

### 4.3 真正触发一次更新

当前安装的必须是**比 latest 旧的版本**，否则只会显示“已是最新版本”。可选做法：

- 等下一个 Release 出来后，先在手机上装 v1.3.2，再点更新到新版本；
- 或者做一份**仅用于测试**的本地副本：把 `package.json` 的 `version`、`lib/store.js` 的
  `VERSION`、`client.js` 的 `PLUGIN_VERSION` 改成 `1.3.1`（代码仍用 v1.3.2），
  `npm pack` 后手动安装到手机。这样 latest `v1.3.2` 会比安装版本新。不要替换 GitHub Release 资产。

测试时观察并记录：

- 下载、校验、`installWithPluginManager()` 的返回值/异常（可临时在它前后写日志）；
- 更新过程中和更新后面板是否还在、`/runtime/usage` 是否正常；
- 插件详情页的版本、启用状态、是否提示需要重启；
- 杀掉 App 并重启后，插件能否加载、版本号是否变成目标版本；
- `local-quota.log` / 引擎日志里 `local-quota: 在线更新失败 …` 的具体原因。

### 4.4 失败时怎么判断路径

- 如果 `pluginManager` 不存在：宿主太旧，只能回退直接写文件，风险仍在；
- 如果 `installBundle` 返回/抛出 `already-installed`：宿主有 HMR，管理器拒绝覆盖同名依赖。
  此时代码会回退直接写文件；若直接写仍导致“插件已停用或找不到”，需要改更新方案
  （例如让 App 自己的更新入口来卸载/安装，或先停用再重启引擎），**不要在插件内部
  调用 removeBundle 把自己卸掉**——面板和提示会一起消失，用户无法看到结果；
- 如果管理器路径成功但仍提示找不到，先收集返回的 `application` 和日志，再检查是否需要
  App 重启/引擎重启，以及新包的 `package.json` 与原生贡献 id 是否还在。

### 4.5 不要做什么

- 不要在未确认前下载或覆盖文件；
- 不要把最终结果只放在 `pending` 里（60 秒上限）；
- 不要在插件仍运行时直接把 `package.json`/`lib/native.js` 逐个覆盖到安装目录后，
  在没有 HMR 锁的情况下就断言完成；
- 不要自动改用户的插件市场、发 npm 包或卸载重装用户配置。

## 5. 验收标准

- 第一次点击「在线更新」不下载、不写文件；
- 取消不会改变任何状态；
- 成功、已是最新、下载失败、校验失败、管理器失败都有可见提示；
- 更新后重启 App，插件贡献恢复、版本号为目标版本，原生面板可用；
- 如果失败，至少原插件仍能用，或者用户能用 `.tgz` 直接重装恢复；
- 以上需要在手机真机上通过，`npm test` 通过不等于手机宿主行为通过。
