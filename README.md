# local-quota

一个包，两套界面：

- **dsh-go 手机原生界面**：输入框上方余量胶囊（`quota-strip`）+ 两个原生面板（余量 / 模型分组）。
- **官方 Harness 网页版**：侧边栏「额度」入口 + 输入框上方居中的余量条（`conversation.input.dock`，与官方「任务」面板同槽位、同宽度），一个面板两个页签（账号 / 模型分组）。

开发、扩展、测试、发布流程和当前进度见 [DEV.md](./DEV.md)（接手的新 AI 先读它）。

## 界面分工

- **余量 / 账号页（只看）**：每个账号一行，显示剩余额度、进度条、归类；页尾一行提示
  「这一页只看额度，要改请到「模型分组」」。没有任何编辑入口。
- **模型分组页（全部编辑）**：添加账号、改名、改归类、换 Token、加模型、删模型、调档位、删除账号都在这里。
  「添加账号」是按钮，点开后表单里写明「Token 和模型 ID 都必须填」，缺项点保存会直接提示。
- **手机端同样分工**：「剩余额度」面板只看额度（有「刷新额度」「在线更新」按钮 + 指路提示）；
  「模型路由」面板负责全部编辑。所有表单都渲染在面板顶层、点按钮切换 ——
  在 `collapsible` 里嵌套 `form` 时 dsh-go 会显示「这部分无法显示」，所以一律不嵌套。

## 分享与迁移

- **局域网互传（双方都要动手，类似互传）**：分享与「搜索附近」收进一个弹窗，账号页点「局域网分享」打开，不用再滑到底部找。
  - 弹窗里「本机正在分享」一栏有「开始分享」按钮：点了才起一个随机端口的临时服务（绑 `0.0.0.0`），只服务这一个文件，
    形如 `http://<局域网IP>:<随机端口>/<32位token>`；同时才开始在 UDP 上应答别人的搜索。
  - 需要的一端点「搜索附近」才发出一次探测；**没人在分享就是“没有发现”**，平时不广播、不轮询、不占端口。
  - 搜到设备后由自己点「导入」；不点就不会下载任何东西。浏览器只拿到设备名和 IP，
    真正的下载由主机完成，token 不出主机。
  - 安全边界没变：128 位随机 token、15 分钟过期、最多下载 5 次、停止分享/插件重载即关端口，
    只认那一条路径（其它路径 404）。
  - UDP 广播在部分 Wi-Fi（客户端隔离、企业网络、热点）会被拦；那时界面会提示自动发现没起来，
    仍然可以用复制出来的链接手动下载。
- **共享链接池**（网页版「共享链接」页签）：把常忘的供应商网站存成书签，可以写备注、
  **一条链接可以关联多个账号**（点一下切换，如账号1、账号2 同时挂上），点「打开」直接在新标签页打开网站。
  这里**只存网址和备注，不存也不发送任何 Token**；数据在 `$DSH_HOME/quota-links.json`，
  最多 40 条，可改可删。
- **同一个接口下加多个账号**：添加表单里 Token 一栏可以**一行一个**，一次就把同一个 baseURL
  的账号1、账号2… 建好，不用重复填接口。已有账号上还有「复制」：沿用它的接口、归类和模型，
  只清空 Token，粘一个新 Key 保存即可。
- **编辑里能直接换接口和 Token**：模型分组页每个账号点「编辑」，除名称/归类外还能改接口地址，
  以及填「新 Token（留空不改）」；Token 失效时不用删账号重加。
- **输入框上方的余量条（控制台）决定显示什么**：这条一直显示在聊天输入框上方，
  默认只列出**查得到余额**的账号，查不到余额（没有额度接口/读取失败）的不占位置；
  条尾的 ⚙ 可以设置「最多显示 N 个」（1–8，默认 6，存在 `$DSH_HOME/quota-prefs.json`，电脑和手机共用），
  超出上限的收成「还有 N 个」。
- **插件面板（侧边栏「余量」页）仍然列出全部账号**，包括查不到余额的；查不到余额就显示一行「未查询到余额」，
  方便你确认哪个账号没读到额度、要不要换 Token。手机「剩余额度」面板同理。
- **选文件导入**（网页版）：「选文件导入…」打开系统文件选择框，**文件名随便取**，读的是内容；
  解析失败会说「这个文件不像是导出包」。
- **手机端导入**：三种都行 —— ①「选择文件…」直接打开系统文件选择器（需要 App 支持 `files` 能力，
  App 不支持时这一行会显示提示）；②默认去下载目录找；③在「从文件导入（可填路径）」里直接贴路径。
- **导入方式：比对 / 覆盖**（网页和手机都有，默认比对）
  - **比对导入**（默认）：按 Token 去重，只把本机没有的账号补进来，原有账号一条不动；
    结果会说「补了几个 / 跳过几个」。把另一台设备的账号带过来用这个就行。
  - **覆盖导入**：用文件里的账号**替换**本机全部账号。这是破坏性操作，选中后会先提示，
    选完文件还要再确认一次；空文件会被拒绝，不会把账号删光。
- **手机端也能发起分享**：手机「模型路由」旁边多了一个「局域网分享」面板，可以发起/停止分享、
  复制链接、搜索附近设备并导入。手机发起的分享和电脑端看到的是同一份状态（互相可见、可停）。

## 在线更新

电脑端在标题栏最右侧、手机在「剩余额度」面板底部有「在线更新」按钮，会公开访问本仓库的 GitHub Releases：

1. 取最新 Release 与它的 `-manifest.json`；
2. 按当前平台选包：**手机 dsh-go → `.tgz`，电脑 DeepSeek Harness → `-desktop.zip`**（不会混用）；
3. 校验版本、字节数与 SHA-256；电脑端解包覆盖插件文件（旧文件备份在 `$DSH_HOME/local-quota-backups/`），
   手机端优先交给 DSH 的插件管理器安装下载并校验过的 `.tgz`；
4. **点一次只打开展示确认，不更新**；确认后才开始，面板会显示成功、已是最新或失败原因。
   更新完成后请重启 DSH / App。

只需要联网，不需要登录 GitHub，也不需要 npm。**第一次**装带更新器的版本仍需手动安装
`local-quota-<版本>.tgz`（手机）或 `local-quota-<版本>-desktop.zip`（电脑），之后才能点在线更新。

> **DSH 0.4 用户从 v1.3.0 升级到 v1.3.1**：v1.3.0 仍调用 DSH 0.4 已移除的 `connection.requestRejection`，
> 会让网页版 `/quota/*`（包括额度读取和在线更新）全部报 HTTP 400。装的是 v1.3.0 时请先手动安装一次
> 当时最新版的 `local-quota-<版本>.tgz` 或 `local-quota-<版本>-desktop.zip`（至少 v1.3.1）；
> 到 v1.3.1 及以上在线更新才恢复正常。

手机真机上的原生面板/自我更新问题排查、接口和测试步骤见
[PHONE-UPDATE-DEV.md](./PHONE-UPDATE-DEV.md)。给手机 AI 的完整施工单（含排查、选文件导入、
局域网自动发现/手机发起分享）见 [PHONE-AI-CHECKLIST.md](./PHONE-AI-CHECKLIST.md)。

## 隐私

- API Key 只保存在本机 `$DSH_HOME/quota-accounts.json`，只在请求对应供应商时发送给该供应商；本仓库从未包含任何真实 Key
  （`.gitignore` 排除了账号文件、日志和导出包，测试只用占位 token）。
- 除供应商接口外，插件只在点击「在线更新」时访问本仓库的公开 GitHub Releases；没有遥测，也不会把账号发到别处。
- 「导出」「局域网分享」产生的是含明文 Token 的配置文件，只在你主动操作时生成；分享链接是有期限和次数限制的临时链接，
  **不要公开传播导出的文件或分享链接**。

## 分组怎么工作

一句话：**一个「归类」= 模型选择器里一个分组**。

Harness 的模型选择器严格按 provider 路由分组（`dsh-api-session-controller/src/catalog.ts` 里每个路由生成一个
`ModelProviderGroup`），没有第二个分组字段可用。而 `llm-pi-ai` 一个路由只能配一个 `apiKeyEnv`，
所以用 pi-ai 时「两个账号都想叫 XHH」必然裂成两个分组。

这个插件改成自己注册 `LlmAdapter`（见 `lib/adapter.js`），一个归类只占一个路由，组内按账号×模型展开条目：

```
XHH                     ← 选择器里唯一的一个分组
  ├─ 账号1-deepseek-v4.1-flash-free   → 用账号1 的 Token
  └─ 账号2-deepseek-v4.1-flash-free   → 用账号2 的 Token
```

条目 id 是 `账号id#上游模型id`，`stream()` 时按这个 id 取出对应账号的接口地址与 Token 再发请求，
所以两个账号能共用同一个分组、各记各的额度。

账号写在 `$DSH_HOME/quota-accounts.json`（唯一真相源，两个界面共用）：

```json
{ "accounts": [
  { "id": "uuid", "label": "账号1", "group": "XHH",
    "base": "https://your-provider.example/v1", "token": "hms-…",
    "models": [{ "id": "deepseek-v4.1-flash-free", "name": "…", "top": "max" }] }
] }
```

`group` 改完立刻生效（适配器每 4 秒比对一次路由集合，走 `registration.replace()`），不用重启。

## 安装

包是**自包含**的：只用 Node 内置模块，没有 npm 依赖，装上就能用。

每个版本发布两种平台包，**不要下错**（Release 页的说明表也写了）：

| 文件 | 给谁 | 为什么 |
| --- | --- | --- |
| `local-quota-<版本>.tgz` | **手机 dsh-go 的插件安装入口**（只认这个）；电脑也可以用 npm 安装 | dsh-go 的「安装 / 从文件安装」读的是 npm tarball（`npm pack` 产物，根目录是 `package/`），zip 它不认 |
| `local-quota-<版本>-desktop.zip` | **电脑手动安装** | 解压得到 `local-quota/` 目录，路径自己控制，不需要 npm。**手机不要用它** |
| `local-quota-<版本>-manifest.json` | 更新器（机器可读） | 把平台映射到资产名与 SHA-256：`platforms['dsh-go']` → `.tgz`，`platforms.desktop` → `-desktop.zip` |

> 面板标题旁的「在线更新」会按上面的平台清单自动选对包（手机取 `.tgz`，电脑取 `-desktop.zip`），
> 校验 sha256 后装入插件目录，重启 DSH/dsh-go 后生效。构建命令：`npm run release:assets -- --out dist`。

### A. 手机（dsh-go）

在 App 的插件页面选「安装 / 从文件安装」，挑 `local-quota-<版本>.tgz` 即可；装完重启 App
（或在插件列表里禁用再启用）。状态条和两个面板由 `package.json` 里的 `dshGo.contributes`
声明，启动时自动挂上，不需要额外配置。

手工安装（没有安装入口时）也可以自己解开：

```sh
mkdir -p "$DSH_HOME/dsh-go/plugins/local-quota"
tar -xzf local-quota-<版本>.tgz -C "$DSH_HOME/dsh-go/plugins/local-quota" --strip-components=1
```

结果应为 `$DSH_HOME/dsh-go/plugins/local-quota/package.json`（`--strip-components=1` 去掉 tarball 里的 `package/` 一层）。

### B. 电脑（官方 Harness 网页版）

两种都行，选一种。

**B1. 用 npm 装（推荐，路径最短）** —— 在该设备的 profile 目录里：

```sh
cd "$DSH_HOME/profiles/<profile>"
npm install /path/to/local-quota-<版本>.tgz
```

然后在该 `package.json` 的 `dsh.profile.bundles` 数组里加上 `"local-quota"`：

```json
{ "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "local-quota"] } } }
```

**B2. 用 zip 手动放（机器上没有 npm 时）**

1. 解压到固定目录（不要放在会自动清理的临时目录）：

   ```sh
   unzip local-quota-<版本>-desktop.zip -d ~/.dsh/plugins/
   ```

   结果应为 `~/.dsh/plugins/local-quota/package.json`。

2. 在该设备的 profile 目录（`$DSH_HOME/profiles/<profile>`，桌面版一般是 `desktop`）里登记。
   编辑 `package.json`：

   ```json
   {
     "dependencies": {
       "local-quota": "link:/home/you/.dsh/plugins/local-quota"
     },
     "dsh": {
       "profile": {
         "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "local-quota"]
       }
     }
   }
   ```

   要点两个：`dependencies` 里用 `link:` 指到解压目录，`dsh.profile.bundles` 数组里加上 `"local-quota"`。
   （Windows 路径写成 `link:E:/path/to/local-quota` 这种正斜杠形式，指向你实际解压的目录。）

3. 重启 Harness 引擎。插件源码改动只在启动时读取，重载插件不算。

### 装完怎么确认

- 侧边栏出现「余量」入口；输入框上方出现一条余量条（有账号时才有）；
- 模型选择器里出现以归类名命名的分组（默认 `XHH`），组内是 `账号1-模型ID`、`账号2-模型ID`；
- `$DSH_HOME/local-quota.log` 里会有 `apply start` → `registered routes=[...]` → `host routes registered …`。
  没有日志或只有第一行，说明插件没被加载 / 适配器注册失败，日志里会写明原因。

## 获取模型列表

不用手打模型 ID：表单里有「获取模型列表」按钮，点一下向供应商发一次 `GET {base}/models`，
把结果变成下拉，选一个就填进模型 ID。

- 网页版：`添加账号` 和每个账号的编辑区各有一个按钮 + 下拉，拉完显示「共 N 个模型」；
- 手机 dsh-go：「模型路由」面板里每个账号有「获取模型列表」，新增账号的表单下方也有一个；
  拉完列表按接口地址缓存，视图重建后「模型 ID」输入框会变成下拉（选「添加」时用的就是选中项）；
  「剩余额度」面板只读（只有「刷新额度」），不提供编辑入口；
- 后端接口：`POST /quota/models-list`，body 是 `{ base, token }` 或 `{ id }`（用该账号已存的 Token），
  返回 `{ ok, base, models: [...] }`；
- 认三种返回形状：`{data:[{id}]}`、`{models:[{id|name}]}`、裸数组；自动去重，最多 500 条；
- 失败会说清原因：`Token 被拒绝`（401/403）、`接口返回 HTTP 500`、`返回的不是 JSON`、
  `这个接口没有列出模型`。

## 别的供应商也能加（额度是可选的）

额度是这个插件顺带读的东西，不是添加账号的前提。任何 **OpenAI 兼容**（`{base}/chat/completions`）
的供应商都可以加进来，哪怕它不提供 `/models`、也没有 `x-quota-*` 响应头：

- 「添加账号」不会因为读不到额度而失败，账号照常落盘、照常出现在模型选择器里；
- 读不到额度的账号在列表里显示中性提示「这个供应商不提供额度信息」，用量栏显示 `—`，不标红；
- 接口返回里带 `probe: <原因>`，界面据此提示「已添加 · 这个供应商没读到额度（HTTP 404）」；
- 唯一会拦的情况：**改已有账号的 Token 时遇到 401/403**——那是 Key 不成立，拦住免得把能用的配置覆盖掉。
  要给这种口加号，直接新增一个账号即可（新增永远不拦）。

`MAX_ACCOUNTS` 目前是 8，`MAX_MODELS` 是每个账号 8 个，写在 `lib/store.js` 顶部。

## 排错：输完密钥就报连接错误

三种都踩过，按顺序看：

1. **接口地址不对**。官方 `dsh-llm-deepseek-api-key` 默认打 `https://api.deepseek.com/anthropic`，
   拿中转站的 Key 去请求必然 401。中转站 Key 必须把 `baseURL` 指到该中转站自己的 `/v1` 地址
   （用同一把 Key 访问 `GET {base}/models` 返回 200 的那个地址）。
2. **模型 ID 不存在**。中转站只上架了它自己有的模型：`GET /v1/models` 里没有的 id，选中就 404
   `model_not_found`，界面上看就是「连不上」。配之前先用同一把 Key 拉一次 `/v1/models`。
3. **Key 串了环境变量**。每个路由一个 `apiKeyEnv`，两把 Key 不能互换——`sk-…` 与 `hms-…` 各自只对自家站点有效。

## 配置迁移

「导出」会**下载一个文件** `quota-accounts.json`（账号 + 归类 + 模型 + **明文 token**），
同时主机自己也写一份，三处行为分别是：

- 网页版：浏览器下载（走 Blob，落进你的下载目录），主机另存于 `$DSH_HOME/exports/quota-accounts.json`；
- 手机 dsh-go：写到 `/sdcard/Download/DSH-Go/quota-accounts.json`，提示里会给出路径；
- 浏览器不允许下载时退回剪贴板，提示会写明「已复制」。

「导入」按这个顺序找：剪贴板里的导出包 → 表单里填的文件路径 → 默认目录。默认目录依次是
`/sdcard/Download/DSH-Go`、`/storage/emulated/0/Download/DSH-Go`、`/sdcard/Download`、
`/storage/emulated/0/Download`、`$DSH_HOME/exports`，都找 `quota-accounts.json`。

所以手机上把文件丢进「下载」就够；文件在别处（比如微信/QQ 存的目录、文件管理器里的自定义位置）
时，在面板的「导入配置（可填文件路径）」里把那串路径贴进去就行。导入按 Token 去重，重复的跳过。
**文件里是明文 token，别外传。**

## HTTP 接口（网页版用）

| 路径 | 方法 | 作用 |
| --- | --- | --- |
| `/quota/state` | GET | 账号与余量（`?fresh=1` 跳过 60 秒缓存） |
| `/quota/add` | POST | 加账号（会探测一次额度；读不到额度不阻止添加，只提示） |
| `/quota/update` | POST | 改名称 / 归类 / 接口 / 换 Token（只有 401/403 会拦住，其它探测失败仍保存并提示） |
| `/quota/remove` | POST | 删账号 |
| `/quota/export` | POST | 导出账号 |
| `/quota/share` | POST | 生成局域网下载链接（插件临时端口，15 分钟 / 最多 5 次） |
| `/quota/share/stop` | POST | 停止分享（关临时端口、停 UDP 应答） |
| `/quota/nearby` | POST | 搜索局域网内正在分享的设备（点一次才发一次 UDP 探测，返回设备名/IP/剩余时间） |
| `/quota/nearby` | GET | 只读上一次搜索结果，不发探测 |
| `/quota/nearby/import` | POST | `{id}`：从搜到的设备导入（主机下载并合并账号；token 不出主机） |
| `/quota/links` | GET | 共享链接池列表 |
| `/quota/links` | POST | `action`: `add` `update` `remove` `move`（网址 + 备注 + 关联账号） |
| `/quota/prefs` | GET | 显示偏好（`maxVisibleAccounts` 余额页最多显示几个账号，默认 6，范围 1–8） |
| `/quota/prefs` | POST | `{maxVisibleAccounts}`：改余额页显示上限（电脑和手机共用） |
| `/quota/import` | POST | 导入账号（`{pack}` / `{path}` / 空=默认目录，文件名不限） |
| `/quota/models-list` | POST | 问供应商要模型列表（`{base,token}` 或 `{id}`） |
| `/quota/upgrade` | POST | 在线检查并更新插件（按平台选 Release 资产、校验后覆盖，重启生效） |
| `/quota/models` | GET | 分组 / 账号 / 条目 / 当前模型 / 可选档位 |
| `/quota/models` | POST | `action`: `addAccount` `addModel` `effort` `update` `removeModel` `drop` `use` `group` `export` `import` |

## 面板动作（dsh-go）

`usage` 面板（只看额度）：`refreshAll` `updatePlugin`。

`routes` 面板：`openAdd` `openImport` `openEdit` `openModel` `openEffort` `closeTarget`
`add` `addModel` `edit` `effort` `group` `use` `drop` `dropModel` `listModels` `exportModels` `importModels`。
