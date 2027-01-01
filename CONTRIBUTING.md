# local-quota-1.4.3

按账号读取供应商额度的 DSH 插件：官方 Harness 网页版 + dsh-go 手机原生界面，共用一份配置。

**接手前先读 [DEV.md](./DEV.md)**：那里有完整架构、扩展方法、发布流程、踩坑记录和进度日志。

- 一个「归类」= 模型选择器里一个分组；同组账号在同一下拉里变成 `账号1-模型`、`账号2-模型`
- 支持任意 OpenAI 兼容供应商（没有额度接口也能加，只是额度显示 `—`）
- 表单里可一键拉取供应商模型列表
- 局域网一键分享配置（插件自己起临时端口，不受引擎绑定限制）
- 选文件导入，文件名不限

## 目录结构

```
index.js            入口：inject ['llm']，挂原生面板 / 适配器 / HTTP 路由
client.js           网页版界面（侧栏面板 + 输入框上方余量条）
cordis.patch.yml    自动插入 bundle 的补丁
lib/
  store.js          账号存储（$DSH_HOME/quota-accounts.json，唯一真相源）
  listing.js        问供应商要模型列表
  wire.js           OpenAI Chat Completions 协议投影（消息 / 工具 / 流解析）
  adapter.js        自注册 LlmAdapter：一个归类一个路由，按条目取账号 Token
  models.js         适配器注册 + 路由集合跟随账号文件
  panel.js          dsh-go「模型路由」面板
  native.js         dsh-go「剩余额度」面板 + 输入框余量胶囊
  host.js           网页版 HTTP 路由（/quota/*）
locale/             中英文案（与 client.js 内联词典保持一致）
```

## 安装

包是自包含的：只用 Node 内置模块，没有 npm 依赖。

### 手机（dsh-go）

App 插件页 → 安装插件 → 选 `local-quota-1.4.3.tgz` → 重启 App。

手工安装：

```sh
mkdir -p "$DSH_HOME/dsh-go/plugins/local-quota"
tar -xzf local-quota-1.4.3.tgz -C "$DSH_HOME/dsh-go/plugins/local-quota" --strip-components=1
```

### 电脑（Harness 网页版）

```sh
cd "$DSH_HOME/profiles/<profile>"
npm install /path/to/local-quota-1.4.3.tgz
```

再把 `"local-quota"` 加进该 `package.json` 的 `dsh.profile.bundles`，重启引擎。

没有 npm 时用 zip 解压，然后 `"local-quota": "link:/绝对路径/local-quota"`。

## 开发

```sh
npm test          # 语法检查 + 冒烟（无网络）
npm run pack:tgz  # 生成 local-quota-<version>.tgz
```

改完插件源码要重启引擎才生效（`--host` 之类无关）。面板里的 `v1.4.3` 就是当前版本，
用来确认设备上装的是哪一版。

## 排错

见 README.md 与 `$DSH_HOME/local-quota.log`（每次注册路由/分享端口都会记一行）。
