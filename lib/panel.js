/* ---------- 原生面板（dsh-go） ---------- */

import {
  DEFAULT_BASE,
  DEFAULT_GROUP,
  EXPORT_NAME,
  LEVELS,
  LEVEL_LABEL,
  MAX_ACCOUNTS,
  VERSION,
  addAccount,
  addModel,
  exportAccounts,
  groupAccounts,
  groupAll,
  importAccounts,
  importCandidates,
  matchAccountId,
  readAccounts,
  readExportAt,
  readExportFile,
  removeAccount,
  removeModel,
  setModelTop,
  trimBase,
  updateAccount,
  validToken,
} from './store.js'
import { buildRoutesView, deps, readCurrent, setDefault } from './models.js'
import { fetchModelIds } from './listing.js'

/** 面板里「正在操作哪个账号」：mode 是 add / import / edit / model / effort。 */
let target = { id: '', mode: '' }

/** 「获取模型列表」的结果，按接口地址缓存，视图重建后表单变成下拉。 */
const modelLists = new Map()
/** 添加表单最近一次「获取模型列表」用的接口地址。 */
let addBase = DEFAULT_BASE

/** 导入模式：默认「比对」（只补缺的），可切换成「覆盖」；覆盖需要再点一次确认。 */
let importMode = 'merge'
let replaceArmed = false

function modelListFor(base) {
  return modelLists.get(base) ?? []
}

/** 视图里的按钮一行最多 4 个，超过会被 App 截掉。 */
function actionRows(items) {
  const rows = []
  for (let i = 0; i < items.length; i += 4) {
    rows.push({ type: 'actions', items: items.slice(i, i + 4) })
  }
  return rows
}

/**
 * 面板：一个账号一块，账号下面挂它的模型；「归类」决定这些账号在模型选择器里
 * 挤进同一个分组。
 */
export function panel(ctx) {
  ctx.inject(['dshGo'], (scope) => {
    scope.dshGo.panel('routes', {
      view: (s, caps) => {
        try {
          return buildPanelView(caps, scope)
        } catch (err) {
          const zh = !String(caps?.locale ?? 'zh').startsWith('en')
          return {
            v: 2,
            type: 'stack',
            title: zh ? '模型路由' : 'Model routes',
            children: [
              {
                type: 'callout',
                tone: 'warn',
                text: (zh ? '面板暂不可用：' : 'Panel unavailable: ') + String(err?.message ?? err).slice(0, 80),
              },
            ],
          }
        }
      },
      actions: {
        /** 打开顶层「添加账号」表单。 */
        async openAdd() {
          target = { id: '', mode: 'add' }
          addBase = DEFAULT_BASE
          return { refresh: true }
        },

        /** 打开顶层「从文件导入」表单。 */
        async openImport() {
          target = { id: '', mode: 'import' }
          replaceArmed = false
          return { refresh: true }
        },

        /** 切换导入模式（比对 / 覆盖）；切到覆盖时清掉上一次的确认状态。 */
        setImportMode(s, event) {
          const value = String(event?.value?.value ?? event?.value ?? '')
          importMode = value === 'replace' ? 'replace' : 'merge'
          replaceArmed = false
          return { refresh: true }
        },

        /** 打开系统文件选择器，选完由 App 回调 importPicked。 */
        pickImportFile() {
          return { type: 'pickFile', action: 'importPicked', maxFiles: 1 }
        },

        /** 系统文件选择器回调：文件字节只在这一次回调里有效。 */
        async importPicked(s, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const t = (z, e) => (zh ? z : e)
          const value = event?.value
          if (value?.status === 'cancelled') return {}
          if (value?.status === 'error') return { toast: t('选择文件失败', 'File pick failed') }
          if (value?.status !== 'selected') return { toast: t('没有选中文件', 'No file selected') }
          const file = Array.isArray(value.files) ? value.files[0] : undefined
          if (file === undefined || typeof file.handle !== 'string') {
            return { toast: t('没有选中文件', 'No file selected') }
          }
          if (typeof scope.dshGo?.readPickedFile !== 'function') {
            return { toast: t('当前版本不支持选择文件', 'This app cannot pick files') }
          }
          try {
            const bytes = scope.dshGo.readPickedFile(file.handle)
            if (!(bytes instanceof Uint8Array)) return { toast: t('读取文件失败', 'Read failed') }
            if (bytes.byteLength > 2 * 1024 * 1024) return { toast: t('文件太大，最多 2MB', 'File too large (max 2MB)') }
            let parsed
            try {
              parsed = JSON.parse(new TextDecoder().decode(bytes))
            } catch {
              return { toast: t('不是合法的 JSON', 'Not valid JSON') }
            }
            const rows = Array.isArray(parsed) ? parsed : parsed?.accounts
            if (!Array.isArray(rows)) return { toast: t('不像是导出包（缺 accounts）', 'Not an export file') }
            const pack = Array.isArray(parsed) ? { accounts: parsed } : parsed
            // 在系统选择器里选到的包，按「比对」还是「覆盖」由页面上选好的模式决定。
            if (importMode === 'replace') {
              if (!replaceArmed) {
                // 覆盖是破坏性的：第一次点只切换成「确认覆盖」，再点一次才真的覆盖。
                replaceArmed = true
                return {
                  toast: t(
                    `确认覆盖？本机现有 ${readAccounts().length} 个账号会被替换成文件里的`,
                    `Replace? Your ${readAccounts().length} local accounts will be replaced by the file`,
                  ),
                  refresh: true,
                }
              }
              replaceArmed = false
              const r = importAccounts(pack, { mode: 'replace' })
              return {
                toast: t(`已覆盖导入 ${r.total} 个账号`, `Replaced with ${r.total} accounts`),
                refresh: true,
              }
            }
            const r = importAccounts(pack, { mode: 'merge' })
            return {
              toast: r.added > 0
                ? t(`已比对导入 ${r.added} 个，共 ${r.total} 个`, `Merged ${r.added}, ${r.total} total`)
                : t(`账号都已在列表里（跳过 ${r.skipped} 个）`, `All accounts already present (${r.skipped} skipped)`),
              refresh: true,
            }
          } catch (err) {
            return { toast: (zh ? '导入失败：' : 'Import failed: ') + String(err?.message ?? err).slice(0, 20) }
          }
        },

        /** 打开某个账号的编辑表单。 */
        async openEdit(s, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const id = accountIdOf(event)
          if (id === '') return { toast: zh ? '没找到账号' : 'No account' }
          target = { id, mode: 'edit' }
          return { refresh: true }
        },

        /** 打开某个账号的「加模型」表单。 */
        async openModel(s, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const id = accountIdOf(event)
          if (id === '') return { toast: zh ? '没找到账号' : 'No account' }
          target = { id, mode: 'model' }
          return { refresh: true }
        },

        /** 打开某个账号的模型操作表单（设为当前 / 删除模型）。 */
        async openModels(s, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const id = accountIdOf(event)
          if (id === '') return { toast: zh ? '没找到账号' : 'No account' }
          target = { id, mode: 'models' }
          return { refresh: true }
        },

        /** 打开某个账号的思考档位表单。 */
        async openEffort(s, event) {
          const id = accountIdOf(event)
          if (id === '') return { toast: 'No account' }
          target = { id, mode: 'effort' }
          return { refresh: true }
        },

        /** 关掉顶层表单。 */
        async closeTarget() {
          target = { id: '', mode: '' }
          return { refresh: true }
        },

        async add(s, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const f = flattenFields(event?.value)
          // 同一个接口下可以一次加多个 Token（一行一个），账号名自动编号。
          const rawToken = field(f, 'newToken', 'token', 'apikey')
          const tokens = rawToken.split(/\r?\n|,|;|\s+/).map((v) => v.trim())
            .filter((v, i, all) => v !== '' && all.indexOf(v) === i)
          const modelId = field(f, 'newModel', 'modelid', 'model')
          if (tokens.length === 0 || !tokens.every((v) => validToken(v))) {
            return { toast: zh ? '请填 API Token（格式像 hms-… 或 sk-…）' : 'API token required (hms-… / sk-…)' }
          }
          if (modelId === '') return { toast: zh ? '请填模型 ID，否则选择器里看不到这个账号' : 'Model id required, or the picker never shows it' }
          try {
            const baseLabel = field(f, 'newLabel', 'label', 'name')
            const group = field(f, 'newGroup', 'group') || DEFAULT_GROUP
            const base = field(f, 'newBase', 'base', 'baseurl', 'url')
            const models = [{ id: modelId, name: field(f, 'newName', 'displayname'), top: field(f, 'newTop', 'top') || 'max' }]
            const added = []
            for (const [index, token] of tokens.entries()) {
              added.push(addAccount({
                label: tokens.length === 1 ? baseLabel : `${baseLabel || '账号'}${index + 1}`,
                group,
                base,
                token,
                models,
              }))
            }
            return {
              toast: added.length > 1
                ? (zh ? `已添加 ${added.length} 个账号` : `Added ${added.length} accounts`)
                : (zh ? '已添加 ' : 'Added ') + added[0].label,
              refresh: true,
            }
          } catch (err) {
            return { toast: String(err?.message ?? err).slice(0, 40) }
          }
        },

            /** 改账号的名称 / 归类 / 接口 / Token（面板里每个账号一个表单）。 */
            async edit(s, event) {
              const zh = !String(event?.locale ?? 'zh').startsWith('en')
              const f = flattenFields(event?.value)
              const edits = new Map()
              for (const [key, value] of Object.entries(f)) {
                const m = /(?:^|\.)m\.([^.]+)\.(label|group|base|baseurl|url|token)$/i.exec(key)
                if (m === null) continue
                const id = matchAccountId(m[1])
                if (id === '') continue
                const row = edits.get(id) ?? {}
                row[m[2].toLowerCase() === 'base' || m[2].toLowerCase() === 'baseurl' || m[2].toLowerCase() === 'url'
                  ? 'base'
                  : m[2].toLowerCase()] = value
                edits.set(id, row)
              }
          if (edits.size === 0) return { toast: zh ? '没读到表单' : 'No form data' }
          let ok = 0
          let firstError = ''
          for (const [id, patch] of edits) {
            try {
                  updateAccount(id, {
                    ...(patch.label === undefined ? {} : { label: patch.label }),
                    ...(patch.group === undefined || patch.group === '' ? {} : { group: patch.group }),
                    ...(patch.base === undefined || String(patch.base).trim() === '' ? {} : { base: patch.base }),
                    // Token 留空 = 不换；只有真的填了才覆盖。
                    ...(patch.token === undefined || String(patch.token).trim() === '' ? {} : { token: patch.token }),
                  })
              ok += 1
            } catch (err) {
              firstError ||= String(err?.message ?? err)
            }
          }
          if (ok === 0) return { toast: (zh ? '保存失败：' : 'Failed: ') + firstError.slice(0, 30) }
          return { toast: (zh ? '已保存 ' : 'Saved ') + `${ok}/${edits.size}`, refresh: true }
        },

        /**
         * 问供应商要模型列表：`{ account }` 用已存的接口和 Token；否则用表单里的
         * `newBase` + `newToken`。拉到的结果按接口地址缓存，refresh 之后表单变下拉。
         */
        async listModels(s, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const f = flattenFields(event?.value)
          const accountId = matchAccountId(field(f, 'account', 'accountid', 'id'))
          const account = accountId === '' ? undefined : readAccounts().find((a) => a.id === accountId)
          if (accountId !== '' && account === undefined) return { toast: zh ? '没找到这个账号' : 'No such account' }
          const base = trimBase(field(f, 'newBase', 'base') || account?.base || DEFAULT_BASE)
          const token = field(f, 'newToken', 'token') || account?.token || ''
          if (!validToken(token)) return { toast: zh ? '请先填 API Token' : 'Fill the API token first' }
          if (accountId === '') addBase = base
          // 拉模型列表可能要十几秒，超过直接 invoke 的 3 秒窗口，所以用 pending。
          return {
            pending: { label: zh ? '正在获取模型' : 'Fetching models', timeoutMs: 30_000 },
            result: async (signal) => {
              try {
                const ids = await fetchModelIds(base, token, signal)
                modelLists.set(base, ids)
                try { scope.dshGo.refresh('routes') } catch {}
                return {
                  toast: zh ? `获取到 ${ids.length} 个模型` : `Got ${ids.length} models`,
                }
              } catch (err) {
                return { toast: (zh ? '获取失败：' : 'Failed: ') + String(err?.message ?? err).slice(0, 28) }
              }
            },
          }
        },

        async addModel(s, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const f = flattenFields(event?.value)
          const rows = new Map()
          for (const [key, value] of Object.entries(f)) {
            const m = /(?:^|\.)m\.([^.]+)\.(model|modelid|top)$/i.exec(key)
            if (m === null) continue
            const id = matchAccountId(m[1])
            if (id === '') continue
            const row = rows.get(id) ?? {}
            row[m[2].toLowerCase()] = value
            rows.set(id, row)
          }
          if (rows.size === 0) {
            // 兼容顶层「给账号加模型」的旧表单
            const accountId = matchAccountId(field(f, 'account', 'accountid', 'id'))
            const modelId = field(f, 'model', 'modelid')
            if (accountId === '' || modelId === '') return { toast: zh ? '选账号 + 填模型 ID' : 'Pick an account and a model id' }
            rows.set(accountId, { model: modelId, top: field(f, 'top') || 'max' })
          }
          let ok = 0
          let firstError = ''
          for (const [id, row] of rows) {
            const modelId = String(row.model ?? row.modelid ?? '').trim()
            if (modelId === '') return { toast: zh ? '请填模型 ID，否则选择器里看不到它' : 'Model id required, or the picker hides it' }
            try {
              addModel(id, { id: modelId, top: row.top || 'max' })
              ok += 1
            } catch (err) {
              firstError ||= String(err?.message ?? err)
            }
          }
          if (ok === 0) return { toast: (zh ? '添加失败：' : 'Failed: ') + firstError.slice(0, 30) }
          return { toast: (zh ? '已加模型 ' : 'Added ') + `${ok}`, refresh: true }
        },

        async effort(s, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const f = flattenFields(event?.value)
          const changes = []
          for (const [key, value] of Object.entries(f)) {
            const m = /(?:^|\.)(?:eff|top)\.([^.]+)\.(.+)$/.exec(key)
            if (m === null || !LEVELS.includes(value)) continue
            const id = matchAccountId(m[1])
            if (id === '') continue
            changes.push({ accountId: id, modelId: m[2], level: value })
          }
          if (changes.length === 0) return { toast: zh ? '没读到档位' : 'No effort value' }
          let ok = 0
          let firstError = ''
          for (const c of changes) {
            try {
              setModelTop(c.accountId, c.modelId, c.level)
              ok += 1
            } catch (err) {
              firstError ||= String(err?.message ?? err)
            }
          }
          if (ok === 0) return { toast: (zh ? '保存失败：' : 'Failed: ') + firstError.slice(0, 30) }
          return { toast: (zh ? '档位已保存 ' : 'Saved ') + `${ok}/${changes.length}`, refresh: true }
        },

        async group(s, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const f = flattenFields(event?.value)
          const name = field(f, 'group', 'newGroup') || DEFAULT_GROUP
          try {
            const r = groupAll(name)
            if (r.changed === 0) return { toast: (zh ? '都已经是 ' : 'Already ') + r.group }
            return { toast: (zh ? `已归类 ${r.changed}/${r.total} → ` : `Grouped ${r.changed}/${r.total} → `) + r.group, refresh: true }
          } catch (err) {
            return { toast: String(err?.message ?? err).slice(0, 40) }
          }
        },

        async use(s, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const v = event?.value !== null && typeof event?.value === 'object' ? event.value : {}
          const f = flattenFields(event?.value, {})
          const raw = String(v.m ?? '')
          let accountId = matchAccountId(field(f, 'account', 'accountid', 'id') || target.id || String(v.account ?? ''))
          let modelId = field(f, 'modelId', 'model')
          if (raw.includes('#')) {
            if (accountId === '') accountId = matchAccountId(raw.slice(0, raw.indexOf('#')))
            if (modelId === '') modelId = raw.slice(raw.indexOf('#') + 1)
          } else if (modelId === '') {
            modelId = raw
          }
          const account = readAccounts().find((a) => a.id === accountId)
          const route = account === undefined ? String(v.p ?? '') : routeOf(account.group)
          if (accountId === '' || modelId === '' || route === '') return { toast: zh ? '没找到路由' : 'No route' }
          const model = account?.models.find((m) => m.id === modelId)
          const effort = model?.top ?? String(v.e ?? '')
          try {
            await setDefault(scope, route, `${accountId}#${modelId}`, effort)
            return { toast: (zh ? '当前模型 → ' : 'Current → ') + modelId.slice(0, 28), refresh: true }
          } catch (err) {
            return { toast: String(err?.message ?? err).slice(0, 40) }
          }
        },

        async drop(s, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const v = event?.value !== null && typeof event?.value === 'object' ? event.value : {}
          const id = String(v.account ?? v.p ?? '')
          if (id === '') return { toast: zh ? '没找到账号' : 'No account' }
          try {
            const gone = removeAccount(id)
            return { toast: (zh ? '已删除 ' : 'Removed ') + String(gone?.label ?? ''), refresh: true }
          } catch (err) {
            return { toast: String(err?.message ?? err).slice(0, 40) }
          }
        },

        async dropModel(s, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const v = event?.value !== null && typeof event?.value === 'object' ? event.value : {}
          const f = flattenFields(event?.value, {})
          const accountId = matchAccountId(field(f, 'account', 'accountid', 'id') || target.id || String(v.account ?? ''))
          const modelId = field(f, 'deleteModelId', 'modelId', 'model') || String(v.model ?? '')
          if (accountId === '' || modelId === '') return { toast: zh ? '没找到模型' : 'No model' }
          try {
            removeModel(accountId, modelId)
            return { toast: (zh ? '已删除模型 ' : 'Removed ') + modelId.slice(0, 24), refresh: true }
          } catch (err) {
            return { toast: String(err?.message ?? err).slice(0, 40) }
          }
        },

        async exportModels(s, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          try {
            const accounts = readAccounts()
            if (accounts.length === 0) return { toast: zh ? '还没有账号可导出' : 'Nothing to export' }
            const file = exportAccounts(accounts)
            if (file === null) return { toast: zh ? '写文件失败' : 'Write failed' }
            return { toast: (zh ? `已导出 ${accounts.length} 个 → ` : `Exported ${accounts.length} → `) + (file.split('/').pop() ?? EXPORT_NAME) }
          } catch (err) {
            return { toast: String(err?.message ?? err).slice(0, 40) }
          }
        },

        /** 导入：表单里填了路径就读那个文件（文件名不限），否则去默认下载目录找。 */
        async importModels(s, event) {
          const zh = !String(event?.locale ?? 'zh').startsWith('en')
          const f = flattenFields(event?.value)
          const wanted = field(f, 'path', 'file', 'filepath', 'filename')
          let found
          try {
            found = wanted === '' ? readExportFile() : readExportAt(wanted)
          } catch (err) {
            return { toast: String(err?.message ?? err).slice(0, 60) }
          }
          if (found === null) {
            return { toast: (zh ? '没找到，可填路径：' : 'Not found; type a path: ') + importCandidates()[0] }
          }
          try {
            // 默认比对导入（只补缺的）；「覆盖导入」由单独动作 replaceImport 处理，先要求确认。
            const r = importAccounts(found.pack, { mode: 'merge' })
            return {
              toast: r.added > 0
                ? (zh ? `已比对导入 ${r.added} 个，共 ${r.total} 个` : `Merged ${r.added}, ${r.total} total`)
                : (zh ? `账号都已在列表里（跳过 ${r.skipped} 个）` : `All accounts already present (${r.skipped} skipped)`),
              refresh: true,
            }
          } catch (err) {
            return { toast: String(err?.message ?? err).slice(0, 60) }
          }
        },
      },
    })
  })
}

/* ---------- 面板视图 ---------- */

function buildPanelView(caps, ctx) {
  const zh = !String(caps?.locale ?? 'zh').startsWith('en')
  const t = (z, e) => (zh ? z : e)
  const data = buildRoutesView()
  const current = readCurrent(deps(ctx).settings)
  const accounts = data.accounts
  const totalModels = accounts.reduce((n, a) => n + a.models.length, 0)

  const children = []
  children.push({
    type: 'row',
    children: [
      { type: 'metric', label: t('账号', 'Accounts'), value: String(accounts.length) },
      { type: 'metric', label: t('模型', 'Models'), value: String(totalModels) },
      { type: 'metric', label: t('分组', 'Groups'), value: String(data.groups.length) },
    ],
  })

  const cur = current.provider === ''
    ? t('未设置', 'Not set')
    : `${current.provider} / ${current.model}${current.effort === '' ? '' : ` · ${current.effort}`}`
  children.push({ type: 'keyValue', items: [[t('当前模型', 'Current'), cur]] })

  if (accounts.length === 0) {
    children.push({
      type: 'emptyState',
      title: t('还没有账号', 'No account yet'),
      message: t(
        '在下面填一个 Token 和一个模型 ID。同一归类的账号会挤进模型选择器的同一个分组。',
        'Add a token and a model id below. Accounts sharing a group collapse into one picker section.',
      ),
    })
  }

  for (const account of accounts) {
    // 折叠块里只放只读信息和按钮：手机上 collapsible 里放 form 会显示「这部分无法显示」，
    // 所有表单统一渲染在顶层，由下面这些按钮切换。
    const modelPairs = account.models.map((model) => [`${account.label}-${model.id}`, LEVEL_LABEL[model.top] ?? model.top])

    const inner = [
      {
        type: 'keyValue',
        items: [
          [t('归类', 'Group'), account.group],
          [t('接口', 'Base'), account.base],
          [t('Token', 'Token'), account.masked],
        ],
      },
      ...(modelPairs.length > 0
        ? [{ type: 'keyValue', items: modelPairs }]
        : [{ type: 'text', tone: 'muted', text: t('还没加模型', 'No model yet') }]),
      ...actionRows([
          { label: t('编辑', 'Edit'), icon: 'edit', action: { id: 'openEdit', args: { account: account.id } } },
          { label: t('加模型', 'Add model'), icon: 'model', action: { id: 'openModel', args: { account: account.id } } },
          { label: t('思考档位', 'Effort'), icon: 'chart', action: { id: 'openEffort', args: { account: account.id } } },
          { label: t('获取模型列表', 'Fetch models'), icon: 'model', action: { id: 'listModels', args: { account: account.id } } },
          { label: t('删除账号', 'Remove'), icon: 'remove', action: { id: 'drop', args: { account: account.id } } },
          { label: t('模型操作', 'Models'), icon: 'model', action: { id: 'openModels', args: { account: account.id } } },
      ]),
    ]

    children.push({
      type: 'collapsible',
      label: `${account.label} · ${account.group} · ${account.models.length}`,
      expanded: accounts.length <= 2,
      children: inner,
    })
  }

  // ---- 顶层表单：一次只显示一个 ----
  const editing = target.id === '' ? undefined : accounts.find((a) => a.id === target.id)

  if (target.mode === 'add' && accounts.length < MAX_ACCOUNTS) {
    children.push({
      type: 'form',
      label: t('添加账号（Token 和模型 ID 都要填）', 'Add account (token and model id required)'),
      submitLabel: t('保存', 'Save'),
      submit: { id: 'add' },
      children: [
        { type: 'textField', label: t('归类', 'Group'), bind: 'data.newGroup', placeholder: DEFAULT_GROUP, value: DEFAULT_GROUP, maxLength: 16 },
        { type: 'textField', label: t('账号名', 'Account'), bind: 'data.newLabel', placeholder: '账号1', maxLength: 24 },
        { type: 'textField', label: t('接口地址', 'Base URL'), bind: 'data.newBase', placeholder: DEFAULT_BASE, value: DEFAULT_BASE, maxLength: 200 },
        { type: 'textField', label: t('API Token', 'API token'), bind: 'data.newToken', placeholder: 'hms-…', maxLength: 200, required: true },
        modelListFor(addBase).length > 0
          ? { type: 'select', label: t('模型（已获取列表）', 'Model (fetched)'), bind: 'data.newModel', value: modelListFor(addBase)[0], options: modelListFor(addBase).map((id) => ({ label: id, value: id })) }
          : { type: 'textField', label: t('模型 ID', 'Model id'), bind: 'data.newModel', placeholder: 'deepseek-v4.1-flash-free', maxLength: 64, required: true },
        { type: 'textField', label: t('显示名', 'Display name'), bind: 'data.newName', placeholder: t('留空用模型 ID', 'blank = model id'), maxLength: 40 },
        { type: 'select', label: t('最高档位', 'Top effort'), bind: 'data.newTop', value: 'max', options: LEVELS.map((lv) => ({ label: LEVEL_LABEL[lv] ?? lv, value: lv })) },
      ],
    })
  }

  if (target.mode === 'import') {
    // 导入模式：默认比对（只补本地没有的）；覆盖会替换本机全部账号，需要二次确认。
    children.push({
      type: 'options',
      id: 'setImportMode',
      options: [
        { label: t('比对导入（保留本机账号，只补缺的）', 'Merge (keep local, add missing)'), value: 'merge' },
        { label: t('覆盖导入（用文件替换本机全部账号）', 'Replace (overwrite local accounts)'), value: 'replace' },
      ],
      selected: importMode,
    })
    if (importMode === 'replace') {
      children.push({
        type: 'callout',
        tone: 'warn',
        text: t(
          `覆盖会删掉本机现有 ${accounts.length} 个账号，换成文件里的。选完文件后还要再点一次确认。`,
          `Replace deletes your ${accounts.length} local accounts and uses the file instead. You will be asked once more after picking the file.`,
        ),
      })
    }
    children.push({
      type: 'form',
      label: t('从文件导入（文件名不限）', 'Import from a file (any name)'),
      submitLabel: t('导入', 'Import'),
      submit: { id: 'importModels' },
      children: [
        {
          type: 'textField',
          label: t('文件路径（留空=默认下载目录）', 'File path (blank = default Download dir)'),
          bind: 'data.path',
          placeholder: importCandidates()[0],
          maxLength: 300,
        },
      ],
    })
    children.push({
      type: 'text',
      tone: 'muted',
      text: t('会自动尝试：', 'It looks in: ') + importCandidates().slice(0, 3).join('  '),
    })
    if (caps?.features?.includes('files')) {
      children.push({
        type: 'actions',
        items: [
          {
            label: importMode === 'replace' ? t('选文件并覆盖…', 'Pick a file and replace…') : t('选择文件…', 'Choose a file…'),
            icon: 'folder',
            action: { id: 'pickImportFile' },
          },
        ],
      })
    } else {
      children.push({
        type: 'text',
        tone: 'muted',
        text: t('当前 App 不支持选文件，请填路径或放到默认目录。', 'This app cannot pick files; type a path or use the default folder.'),
      })
    }
  }

  if (editing !== undefined && target.mode === 'edit') {
    children.push({
      type: 'form',
      label: t(`编辑：${editing.label}`, `Edit: ${editing.label}`),
      submitLabel: t('保存', 'Save'),
      submit: { id: 'edit' },
          children: [
            { type: 'textField', label: t('名称', 'Name'), bind: `data.m.${editing.id}.label`, value: editing.label, maxLength: 40 },
            { type: 'textField', label: t('归类', 'Group'), bind: `data.m.${editing.id}.group`, value: editing.group, maxLength: 24 },
            // Token 失效时直接在这儿换，不用删账号重加；留空表示不改。
            { type: 'textField', label: t('接口地址', 'Base URL'), bind: `data.m.${editing.id}.base`, value: editing.base, maxLength: 200 },
            { type: 'textField', label: t('新 Token（留空不改）', 'New token (blank = keep)'), bind: `data.m.${editing.id}.token`, placeholder: 'hms-…', maxLength: 200 },
          ],
    })
  }

  if (editing !== undefined && target.mode === 'models' && editing.models.length > 0) {
    const options = editing.models.map((model) => ({ label: model.id.slice(0, 40), value: model.id }))
    children.push({
      type: 'form',
      label: t(`设为当前模型：${editing.label}`, `Use model: ${editing.label}`),
      submitLabel: t('设为当前', 'Use'),
      submit: { id: 'use' },
      children: [
        {
          type: 'select',
          label: t('模型', 'Model'),
          bind: 'data.modelId',
          value: editing.models[0].id,
          options,
        },
      ],
    })
    children.push({
      type: 'form',
      label: t(`删除模型：${editing.label}`, `Remove model: ${editing.label}`),
      submitLabel: t('删除', 'Remove'),
      submit: { id: 'dropModel' },
      children: [
        {
          type: 'select',
          label: t('模型', 'Model'),
          bind: 'data.deleteModelId',
          value: editing.models[0].id,
          options,
        },
      ],
    })
  }

  if (editing !== undefined && target.mode === 'effort' && editing.models.length > 0) {
    children.push({
      type: 'form',
      label: t(`${editing.label} 的思考档位`, `Thinking effort for ${editing.label}`),
      submitLabel: t('保存档位', 'Save'),
      submit: { id: 'effort' },
      children: editing.models.map((model) => ({
        type: 'select',
        label: model.id,
        bind: `data.top.${editing.id}.${model.id}`,
        value: model.top,
        options: LEVELS.map((lv) => ({ label: LEVEL_LABEL[lv] ?? lv, value: lv })),
      })),
    })
  }

  if (editing !== undefined && target.mode === 'model') {
    children.push({
      type: 'form',
      label: t(`给 ${editing.label} 加模型`, `Add a model to ${editing.label}`),
      submitLabel: t('添加', 'Add'),
      submit: { id: 'addModel' },
      children: [
        modelListFor(editing.base).length > 0
          ? { type: 'select', label: t('模型（已获取列表）', 'Model (fetched)'), bind: `data.m.${editing.id}.model`, value: modelListFor(editing.base)[0], options: modelListFor(editing.base).map((id) => ({ label: id, value: id })) }
          : { type: 'textField', label: t('模型 ID', 'Model id'), bind: `data.m.${editing.id}.model`, placeholder: 'deepseek-v4.1-flash-free', maxLength: 64 },
        { type: 'select', label: t('档位', 'Effort'), bind: `data.m.${editing.id}.top`, value: 'max', options: LEVELS.map((lv) => ({ label: LEVEL_LABEL[lv] ?? lv, value: lv })) },
      ],
    })
  }

  if (target.mode !== '') {
    children.push({
      type: 'actions',
      items: [
        { label: t('获取模型列表', 'Fetch models'), icon: 'model', action: { id: 'listModels' } },
        { label: t('关闭表单', 'Close'), icon: 'remove', action: { id: 'closeTarget' } },
      ],
    })
  }

  children.push(...actionRows([
      ...(accounts.length < MAX_ACCOUNTS ? [{ label: t('＋ 添加账号', '+ Add account'), icon: 'add', action: { id: 'openAdd' } }] : []),
      { label: t('从文件导入（可填路径）', 'Import from file'), icon: 'save', action: { id: 'openImport' } },
      { label: t('统一归类', 'Group all'), icon: 'chart', action: { id: 'group' } },
      { label: t('导出', 'Export'), icon: 'download', action: { id: 'exportModels' } },
      { label: t('导入（默认目录）', 'Import (default dir)'), icon: 'save', action: { id: 'importModels' } },
  ]))

  children.push({
    type: 'text',
    tone: 'muted',
    text: t(
      '一个归类 = 选择器里一个分组，标题就是归类名。同组的账号会变成「账号1-模型」「账号2-模型」两个条目，各自用自己的 Token。改完立刻生效，不用重启。',
      'One group = one picker section named after it. Same-group accounts become "account1-model" / "account2-model" entries, each with its own token. Changes apply live.',
    ),
  })

  return { v: 2, type: 'stack', title: t(`模型路由 · v${VERSION}`, `Model routes · v${VERSION}`), children }
}

/** 面板动作里的账号 id：`{ account }`、`{ id }` 或 `{ p }` 都认。 */
function accountIdOf(event) {
  const v = event?.value !== null && typeof event?.value === 'object' ? event.value : {}
  const raw = String(v.account ?? v.id ?? v.p ?? '')
  if (raw === '') return ''
  return matchAccountId(raw) || raw
}

/** 账号所属归类对应的路由 id（面板「设为当前」要写它）。 */
function routeOf(groupName) {
  for (const group of groupAccounts(readAccounts())) {
    if (group.name === groupName) return group.route
  }
  return ''
}

/* ---------- 表单工具 ---------- */

/** 取一个字段：`data.x`、`x`、大小写不同都认。 */
export function flattenFields(value, out = {}, prefix = '', depth = 0) {
  if (depth > 6 || value === null || value === undefined) return out
  if (Array.isArray(value)) {
    for (const item of value) {
      if (Array.isArray(item) && item.length === 2) {
        const key = `${prefix}${String(item[0])}`
        if (typeof item[1] === 'string' || typeof item[1] === 'number') out[key] = String(item[1])
        else flattenFields(item[1], out, `${key}.`, depth + 1)
      } else {
        flattenFields(item, out, prefix, depth + 1)
      }
    }
    return out
  }
  if (typeof value !== 'object') return out
  const alias = value.name ?? value.key ?? value.field
  if (typeof alias === 'string' && (typeof value.value === 'string' || typeof value.value === 'number')) {
    out[`${prefix}${alias}`] = String(value.value)
    return out
  }
  for (const [key, v] of Object.entries(value)) {
    const full = `${prefix}${key}`
    if (typeof v === 'string' || typeof v === 'number') out[full] = String(v)
    else flattenFields(v, out, `${full}.`, depth + 1)
  }
  return out
}

/** 取一个字段：`data.x`、`x`、大小写不同都认。 */
export function field(fields, ...names) {
  for (const name of names) {
    for (const prefix of ['data.', '']) {
      const direct = fields[`${prefix}${name}`]
      if (typeof direct === 'string' && direct.trim() !== '') return direct.trim()
    }
  }
  const lower = new Map(Object.entries(fields).map(([k, v]) => [k.toLowerCase(), v]))
  for (const name of names) {
    for (const prefix of ['data.', '']) {
      const v = lower.get(`${prefix}${name}`.toLowerCase())
      if (typeof v === 'string' && v.trim() !== '') return v.trim()
    }
  }
  return ''
}
