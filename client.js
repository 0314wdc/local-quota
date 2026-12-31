window.__ModuleLoader__.load({
  id: 'local-quota',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const NS = 'plugin.quota';
    const PANEL_ID = 'quota';
    const STATE_PATH = '/quota/state';
    const EXPORT_PATH = '/quota/export';
    const IMPORT_PATH = '/quota/import';
    const SHARE_PATH = '/quota/share';
    const MODELS_PATH = '/quota/models';
    const LIST_PATH = '/quota/models-list';
    const UPGRADE_PATH = '/quota/upgrade';
    /**
     * 打包时由构建脚本写死的版本号，和 package.json 的 version 一致。
     * 面板里显示它，用来确认手机/另一台电脑装的是哪一版。
     */
    const PLUGIN_VERSION = '1.3.2';
    const REFRESH_MS = 60_000;
    const EXPORT_FILE = 'quota-accounts.json';

    /** Localized strings; the table keeps the panel independent of the host locale service. */
    const DICTS = {
      en: {
        panel: 'Quota',
        strip: 'Left',
        total: 'Total left',
        accounts: 'Accounts',
        empty: 'No account yet. Paste an API token below to read its daily allowance.',
        add: 'Add account',
        name: 'Name',
        nameHint: 'Optional, e.g. main account',
        base: 'Endpoint',
        baseHint: 'Leave empty for the default',
        token: 'API token',
        tokenHint: 'Stored on the host only',
        refresh: 'Refresh',
        remove: 'Remove',
        saved: 'Added',
        removed: 'Removed',
        adding: 'Reading quota…',
        export: 'Export',
        share: 'Share on LAN',
        import: 'Import',
        exported: 'Saved to {file}',
        downloaded: 'Downloaded {file} · host copy at {host}',
        copied: 'copied',
        imported: 'Imported {n}',
        importedNone: 'Every account was already here.',
        noExport: 'No account to export yet.',
        noFile: 'No export file found. Put quota-accounts.json in Download/DSH-Go first.',
        badPack: 'That JSON does not look like an export.',
        used: 'used',
        left: 'left',
        resets: 'resets',
        never: 'never',
        stale: 'cached',
        approximate: 'site-wide allowance',
        tabQuota: 'Accounts',
        tabRoutes: 'Model groups',
        routes: 'Picker groups',
        routeEmpty: 'No account yet. Add one below: one token plus one model id is enough, and it shows up in the model picker right away.',
        routeAddAccount: 'Add account',
        routeAddModel: 'Add model to account',
        routeGroup: 'Group',
        routeGroupHint: 'Picker section name, e.g. XHH',
        routeLabel: 'Account name',
        routeLabelHint: 'e.g. 账号1 — the picker entry becomes 账号1-<model>',
        routeBase: 'Endpoint',
        routeToken: 'API token',
        routeModel: 'Model id',
        routeModelHint: 'e.g. deepseek-v4.1-flash-free',
        routeEffort: 'Thinking effort',
        routeUse: 'Use',
        routeDrop: 'Remove account',
        routeDropModel: 'Remove',
        routeNoModel: 'No model on this account yet.',
        routeCurrent: 'Current',
        routeSaved: 'Account saved',
        routeModelSaved: 'Model added',
        routeUsed: 'Switched',
        routeDropped: 'Account removed',
        routeModelDropped: 'Model removed',
        routeGrouped: 'Grouped {n}/{total}',
        routeExported: 'Exported {n} → {file}',
        routeImported: 'Imported {n} · {total} total',
        routeNoExport: 'No account to export yet.',
        routeNoFile: 'No quota-accounts.json in Download/DSH-Go.',
        routeGroupAll: 'Group all',
        routeExport: 'Export',
        routeImport: 'Import',
        routeNone: 'not set',
        routeAccounts: 'accounts',
        routeModels: 'models',
        routeGroups: 'groups',
        routeAliasHint: 'One group = one picker section. Same-group accounts become 账号1-<model> / 账号2-<model>, each with its own token.',
        routePicker: 'Model picker',
        edit: 'Edit',
        save: 'Save',
        cancel: 'Cancel',
        updated: 'Saved',
        editTitle: 'Edit account',
        editModels: 'Models',
        tokenEditHint: 'Leave blank to keep the current token',
        addShow: '+ Add account',
        addHide: 'Collapse',
        addHint: 'Token and model id are both required',
        noQuota: 'No quota info from this provider',
        addedNoQuota: 'Added · no quota from this provider ({code})',
        fetchModels: 'Fetch model list',
        fetching: 'Fetching…',
        fetchFailed: 'Could not fetch: {reason}',
        modelCount: '{n} models',
        pickModel: 'Pick from the list',
        needToken: 'API token is required',
        needModel: 'Model id is required, otherwise the picker never shows this account',
        goRoutes: 'This tab only shows usage. Add, edit and remove accounts on the “Model groups” tab.',
        pickFile: 'Import from file…',
        badFile: 'That file is not an export pack',
        versionTip: 'Plugin version',
        updateOnline: 'Online update',
        updatingPlugin: 'Checking & updating…',
        updateFailed: 'Update failed: {reason}',
        updateInstalled: 'Updated to v{version}. Restart DSH to apply.',
        updateUpToDate: 'Already up to date (v{version}).',
        updateConfirm: 'Update the plugin to the latest version? Restart DSH after the update.',
        shareReady: 'LAN link ready:',
        shareNoUrl: 'No LAN address found — connect this machine to Wi-Fi or Ethernet first',
        shareAlts: 'other addresses available',
        shareMinutes: 'min left',
        errors: {
          network: 'Cannot reach the endpoint.',
          'token-invalid': 'The token was refused.',
          'token-format': 'That does not look like a token.',
          duplicate: 'This token is already added.',
          'too-many': 'Account limit reached.',
          body: 'The request body was rejected.',
          'no-account': 'No account to export yet.',
          'no-file': 'No export file found in Download/DSH-Go.',
          'bad-pack': 'That JSON does not look like an export.',
          'write-failed': 'The host could not write the export file.',
          'bad-action': 'The host did not recognise that action.',
        },
      },
      zh: {
        panel: '余量',
        strip: '余量',
        total: '合计剩余',
        accounts: '账号',
        empty: '还没有账号。在下面粘贴 API Token，就能读到每天剩余的免费额度。',
        add: '添加账号',
        name: '名称',
        nameHint: '可留空，例如「主号」',
        base: '接口地址',
        baseHint: '留空使用默认地址',
        token: 'API Token',
        tokenHint: '只保存在主机上',
        refresh: '刷新',
        remove: '删除',
        saved: '已添加',
        removed: '已删除',
        adding: '正在读取额度…',
        export: '导出',
        share: '局域网分享',
        import: '导入',
        exported: '已保存到 {file}',
        downloaded: '已下载 {file} · 主机另存于 {host}',
        copied: '已复制',
        imported: '已导入 {n} 个',
        importedNone: '这些账号都已经在列表里了。',
        noExport: '还没有账号可以导出。',
        noFile: '没找到导出文件。先把 quota-accounts.json 放进 Download/DSH-Go。',
        badPack: '这段 JSON 不像是导出包。',
        used: '已用',
        left: '剩余',
        resets: '重置',
        never: '不重置',
        stale: '缓存',
        approximate: '站点总额度',
        tabQuota: '账号',
        tabRoutes: '模型分组',
        routes: '选择器分组',
        routeEmpty: '还没有账号。下面填一个 Token + 一个模型 ID 就够了，保存后立刻出现在模型选择器里。',
        routeAddAccount: '添加账号',
        routeAddModel: '给账号加模型',
        routeGroup: '归类',
        routeGroupHint: '模型选择器里的分组名，例如 XHH',
        routeLabel: '账号名',
        routeLabelHint: '例如 账号1 —— 选择器里就长成 账号1-<模型>',
        routeBase: '接口地址',
        routeToken: 'API Token',
        routeModel: '模型 ID',
        routeModelHint: '例如 deepseek-v4.1-flash-free',
        routeEffort: '思考档位',
        routeUse: '设为当前',
        routeDrop: '删除账号',
        routeDropModel: '删除',
        routeNoModel: '这个账号还没加模型。',
        routeCurrent: '当前模型',
        routeSaved: '账号已保存',
        routeModelSaved: '模型已添加',
        routeUsed: '已切换',
        routeDropped: '账号已删除',
        routeModelDropped: '模型已删除',
        routeGrouped: '已归类 {n}/{total}',
        routeExported: '已导出 {n} 个 → {file}',
        routeImported: '导入 {n} 个 · 共 {total} 个',
        routeNoExport: '还没有账号可以导出。',
        routeNoFile: 'Download/DSH-Go 里没找到 quota-accounts.json。',
        routeGroupAll: '全部归类',
        routeExport: '导出',
        routeImport: '导入',
        routeNone: '未设置',
        routeAccounts: '账号',
        routeModels: '模型',
        routeGroups: '分组',
        routeAliasHint: '一个归类 = 选择器里一个分组。同组的账号会变成「账号1-模型」「账号2-模型」，各用各的 Token。',
        routePicker: '模型选择器',
        edit: '编辑',
        save: '保存',
        cancel: '取消',
        updated: '已保存',
        editTitle: '编辑账号',
        editModels: '模型',
        tokenEditHint: '留空表示不改 Token',
        addShow: '＋ 添加账号',
        addHide: '收起',
        addHint: 'Token 和模型 ID 都必须填',
        noQuota: '这个供应商不提供额度信息',
        addedNoQuota: '已添加 · 这个供应商没读到额度（{code}）',
        fetchModels: '获取模型列表',
        fetching: '正在获取…',
        fetchFailed: '获取失败：{reason}',
        modelCount: '共 {n} 个模型',
        pickModel: '从列表选择',
        needToken: '请填 API Token',
        needModel: '请填模型 ID，否则选择器里看不到这个账号',
        goRoutes: '这一页只看额度。添加账号、编辑、加模型、删除都在「模型分组」页签里。',
        pickFile: '选文件导入…',
        badFile: '这个文件不像是导出包',
        versionTip: '插件版本',
        updateOnline: '在线更新',
        updatingPlugin: '正在检查并更新…',
        updateFailed: '更新失败：{reason}',
        updateInstalled: '已更新到 v{version}，重启 DSH 后生效。',
        updateUpToDate: '已是最新版本（v{version}）。',
        updateConfirm: '确认在线更新到最新版本吗？更新完成后需要重启 DSH。',
        shareReady: '局域网链接已生成：',
        shareNoUrl: '没找到局域网地址——先把这台机器连上 Wi-Fi 或网线',
        shareAlts: '个备用地址',
        shareMinutes: '分钟后失效',
        errors: {
          network: '连不上这个接口。',
          'token-invalid': 'Token 无效。',
          'token-format': '这不像一个 Token。',
          duplicate: '这个 Token 已经添加过了。',
          'too-many': '账号数量已达上限。',
          'no-account': '还没有账号可以导出。',
          'no-file': 'Download/DSH-Go 里没找到导出文件。',
          'bad-pack': '这段 JSON 不像是导出包。',
          body: '请求内容被拒绝。',
          'write-failed': '主机写不了导出文件。',
          'bad-action': '主机不认识这个动作。',
        },
      },
    };

    /**
     * Bind this plugin's translator to a locale snapshot.
     * @param snapshot - the locale service snapshot.
     * @returns a translate function with English fallback.
     */
    function bindTranslator(snapshot) {
      const active = snapshot !== undefined && typeof snapshot.active === 'string' ? snapshot.active : 'en';
      const dict = (lang) => DICTS[lang] ?? DICTS.en;
      return (key, params) => {
        const pick = (table) => {
          const parts = key.split('.');
          let node = table;
          for (const part of parts) {
            if (node === undefined || node === null) return undefined;
            node = node[part];
          }
          return typeof node === 'string' ? node : undefined;
        };
        let template = pick(dict(active)) ?? pick(DICTS.en);
        if (template === undefined) return key;
        if (params === undefined) return template;
        return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
      };
    }

    /**
     * 让浏览器把内容存成文件（走 Blob + a[download]，不联网、不弹窗）。
     * 主机会同时把同一份写到自己的目录；浏览器下载是为了让用户直接拿到文件。
     */
    function saveFile(name, text) {
      try {
        const blob = new Blob([text], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = name;
        anchor.rel = 'noopener';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        return true;
      } catch {
        return false;
      }
    }

    /** 统一的错误文案：认识的码查词典，`http-503` 说成人话，其它原样显示。 */
    function errorText(t, code) {
      const text = t(`errors.${code}`);
      if (text !== `errors.${code}`) return text;
      const http = /^http-(\d{3})$/.exec(String(code));
      if (http !== null) return `HTTP ${http[1]}`;
      return String(code);
    }

    /**
     * 有些供应商根本没有额度接口（或用的不是这套响应头）。这类情况不是错误，
     * 只是「没有额度可看」，界面用中性色提示，不要标红。
     */
    function softQuotaError(code) {
      const text = String(code ?? '');
      if (text === '') return false;
      if (text === 'network' || text === 'no-quota') return true;
      const http = /^http-(\d{3})$/.exec(text);
      return http !== null && Number(http[1]) >= 400 && Number(http[1]) !== 401 && Number(http[1]) !== 403 && Number(http[1]) !== 402 && Number(http[1]) !== 429;
    }

    /** Format a token count as K / M / B for a narrow strip. */
    function fmt(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
      const abs = Math.abs(value);
      const scale = abs >= 1e9 ? [1e9, 'B'] : abs >= 1e6 ? [1e6, 'M'] : abs >= 1e3 ? [1e3, 'K'] : undefined;
      if (scale === undefined) return String(Math.round(value));
      const scaled = abs / scale[0];
      const digits = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
      return `${(value / scale[0]).toFixed(digits)}${scale[1]}`;
    }

    /** Format an ISO reset instant in local time; a bad value reads as absent. */
    function clock(iso) {
      if (typeof iso !== 'string' || iso === '') return undefined;
      const at = new Date(iso);
      if (Number.isNaN(at.getTime())) return undefined;
      const pad = (n) => String(n).padStart(2, '0');
      return `${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
    }

    /** Shared state so the dock and the panel read the same snapshot. */
    const store = (() => {
      let current = { phase: 'idle', data: undefined, error: undefined };
      const listeners = new Set();
      const emit = () => {
        for (const listener of listeners) listener(current);
      };
      return {
        get: () => current,
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        set(next) {
          current = next;
          emit();
        },
      };
    })();

    let inflight;

    /** Load the host snapshot; concurrent callers share one request. */
    function fetchState(fresh) {
      if (inflight !== undefined) return inflight;
      if (store.get().data === undefined) store.set({ ...store.get(), phase: 'loading' });
      inflight = fetch(`${STATE_PATH}${fresh === true ? '?fresh=1' : ''}`, { headers: { accept: 'application/json' } })
        .then(async (response) => {
          const payload = await response.json().catch(() => undefined);
          if (!response.ok || payload?.ok !== true) throw new Error(payload?.error ?? `http-${response.status}`);
          store.set({ phase: 'ready', data: payload, error: undefined });
          return payload;
        })
        .catch((error) => {
          store.set({ ...store.get(), phase: 'failed', error: String(error?.message ?? error) });
          return undefined;
        })
        .finally(() => {
          inflight = undefined;
        });
      return inflight;
    }

    /** Use the shared quota snapshot, polling while the entry stays mounted. */
    function useQuota() {
      const [state, setState] = React.useState(store.get());
      React.useEffect(() => {
        const stop = store.subscribe(setState);
        fetchState(false);
        const timer = setInterval(() => {
          fetchState(false);
        }, REFRESH_MS);
        return () => {
          stop();
          clearInterval(timer);
        };
      }, []);
      return state;
    }

    const TONE = {
      good: 'var(--dsw-alias-status-success, #2f9e44)',
      warn: 'var(--dsw-alias-status-warning, #e8a33d)',
      bad: 'var(--dsw-alias-status-danger, #e03131)',
      mute: 'var(--dsw-alias-label-tertiary)',
    };

    /**
     * 一行账号：只读展示额度（名称、打码 Token、剩余、进度条）。
     * 账号页只看；增删改都在「模型分组」页。
     */
    function AccountRow({ row, t }) {
      const quota = row.quota ?? {};
      const code = typeof quota.error === 'string' ? quota.error : '';
      // 没有额度接口的供应商：中性提示，不当成故障。
      const noQuota = softQuotaError(code);
      const failed = code !== '' && !noQuota;
      const used = typeof quota.used === 'number' ? quota.used : undefined;
      const limit = typeof quota.limit === 'number' ? quota.limit : undefined;
      const remaining = typeof quota.remaining === 'number' ? quota.remaining : undefined;
      const pct = limit !== undefined && limit > 0 && remaining !== undefined ? Math.max(0, Math.min(100, (remaining / limit) * 100)) : undefined;
      const tone = failed ? TONE.bad : noQuota || pct === undefined ? TONE.mute : pct <= 10 ? TONE.bad : pct <= 30 ? TONE.warn : TONE.good;
      const reset = clock(quota.reset);
      return h('div', {
        style: {
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          padding: '12px 14px',
          borderRadius: '10px',
          border: '1px solid var(--dsw-alias-border-l1)',
          background: 'var(--dsw-alias-bg-layer-1)',
        },
      },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 } },
        h('span', {
          style: {
            fontSize: '14px',
            fontWeight: 600,
            color: 'var(--dsw-alias-label-primary)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          },
        }, row.label),
        h('span', {
          style: {
            fontSize: '12px',
            color: 'var(--dsw-alias-label-tertiary)',
            fontVariantNumeric: 'tabular-nums',
          },
        }, row.masked),
        h('span', {
          style: { marginLeft: 'auto', fontSize: '14px', fontWeight: 600, color: tone, fontVariantNumeric: 'tabular-nums' },
        }, failed ? '—' : fmt(remaining))),
      failed
        ? h('div', { style: { fontSize: '12px', color: TONE.bad } }, errorText(t, code))
        : h('div', {
            style: {
              height: '6px',
              borderRadius: '999px',
              background: 'var(--dsw-alias-bg-layer-2)',
              overflow: 'hidden',
            },
          },
          h('div', {
            style: {
              width: `${pct === undefined ? 0 : pct}%`,
              height: '100%',
              borderRadius: '999px',
              background: tone,
              transition: 'width .2s ease',
            },
          })),
      // 没有额度可看时也要说明一句，别留一排行内空白。
      noQuota ? h('div', { style: { fontSize: '12px', color: TONE.mute } }, t('noQuota')) : null,
      h('div', {
        style: {
          display: 'flex',
          gap: '12px',
          flexWrap: 'wrap',
          fontSize: '12px',
          color: 'var(--dsw-alias-label-tertiary)',
          fontVariantNumeric: 'tabular-nums',
        },
      },
      !failed && h('span', null, `${t('left')} ${fmt(remaining)} / ${fmt(limit)}`),
      !failed && used !== undefined && h('span', null, `${t('used')} ${fmt(used)}`),
      reset !== undefined && h('span', null, `${t('resets')} ${reset}`),
      quota.approximate === true && h('span', null, t('approximate')),
      h('span', null, `${t('routeGroup')} ${row.group ?? ''}`)));
    }

    /**
     * 输入框上沿的余量条。
     *
     * `conversation.input.dock` 的契约就是「full-width entries above the composer card」，
     * 官方「任务」面板也在同一个槽位，所以这里按整宽 + 与输入框同宽 + 居中来排，
     * 位置天然在输入框上方，不会缩在角落。
     */
    function QuotaDock({ t }) {
      const state = useQuota();
      const data = state.data;
      if (data === undefined) return null;
      const rows = Array.isArray(data.accounts) ? data.accounts : [];
      if (rows.length === 0) return null;
      const total = typeof data.total === 'number' ? data.total : undefined;
      return h('div', {
        'data-plugin': 'quota-dock',
        style: {
          boxSizing: 'border-box',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '8px',
          flexWrap: 'wrap',
          width: '100%',
          flex: '1 1 100%',
          minWidth: 0,
          maxWidth: 'var(--dsh-composer-card-max-width, 100%)',
          margin: '0 auto',
          padding: '0 2px 6px',
          fontSize: '12px',
          color: 'var(--dsw-alias-label-secondary)',
        },
      },
      h('span', { style: { fontWeight: 600, color: 'var(--dsw-alias-label-primary)', whiteSpace: 'nowrap' } },
        `${t('strip')} ${fmt(total)}`),
      ...rows.map((row) => {
        const quota = row.quota ?? {};
        const failed = typeof quota.error === 'string';
        const pct = typeof quota.limit === 'number' && quota.limit > 0 && typeof quota.remaining === 'number'
          ? (quota.remaining / quota.limit) * 100
          : undefined;
        const tone = failed ? TONE.bad : pct === undefined ? TONE.mute : pct <= 10 ? TONE.bad : pct <= 30 ? TONE.warn : TONE.good;
        return h('span', {
          key: row.id,
          title: `${row.label} · ${row.base}`,
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '2px 8px',
            borderRadius: '999px',
            border: '1px solid var(--dsw-alias-border-l1)',
            background: 'var(--dsw-alias-bg-layer-1)',
            fontVariantNumeric: 'tabular-nums',
            whiteSpace: 'nowrap',
            maxWidth: '100%',
            overflow: 'hidden',
          },
        },
        h('span', { style: { color: 'var(--dsw-alias-label-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis' } }, row.label),
        h('span', { style: { fontWeight: 600, color: tone } }, failed ? '—' : fmt(quota.remaining)));
      }));
    }

    /**
     * 侧边栏「账号」页：以看为主 —— 每行显示额度，可编辑（名称 / 接口 / Token）和删除。
     * 加账号在「模型分组」页，因为一个账号必须至少有一个模型才有意义。
     */
    function QuotaTab({ t }) {
      const state = useQuota();
      const data = state.data;
      const [busy, setBusy] = React.useState(false);
      const [note, setNote] = React.useState(undefined);
      const rows = data !== undefined && Array.isArray(data.accounts) ? data.accounts : [];

      /** Post one management action and refresh the shared snapshot from the reply. */
      const post = async (path, body) => {
        setBusy(true);
        setNote(undefined);
        try {
          const response = await fetch(path, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(body),
          });
          const payload = await response.json().catch(() => undefined);
          if (!response.ok || payload?.ok !== true) {
            setNote({ tone: 'bad', text: errorText(t, String(payload?.error ?? `http-${response.status}`)) });
            return false;
          }
          store.set({ phase: 'ready', data: payload, error: undefined });
          return true;
        } catch (error) {
          setNote({ tone: 'bad', text: String(error?.message ?? error) });
          return false;
        } finally {
          setBusy(false);
        }
      };

      const refresh = () => {
        fetchState(true);
      };

      /**
       * 导出：主机把文件写到自己目录，同时回一份内容；页面再把同一份存成本地文件。
       * 浏览器存不了盘（受限于权限）才退回剪贴板，并如实说明走了哪条路。
       */
      const doExport = async () => {
        setBusy(true);
        setNote(undefined);
        try {
          const response = await fetch(EXPORT_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: '{}',
          });
          const payload = await response.json().catch(() => undefined);
          if (!response.ok || payload?.ok !== true) {
            setNote({ tone: 'bad', text: errorText(t, String(payload?.error ?? `http-${response.status}`)) });
            return;
          }
          const hostFile = String(payload.file ?? '') || t('routeNone');
          const name = String(payload.name ?? '') || EXPORT_FILE;
          if (payload.pack === undefined || payload.pack === null) {
            setNote({ tone: 'good', text: t('exported', { file: hostFile }) });
            return;
          }
          const text = JSON.stringify(payload.pack, null, 2);
          if (saveFile(name, text)) {
            setNote({ tone: 'good', text: t('downloaded', { file: name, host: hostFile }) });
            return;
          }
          try {
            await navigator.clipboard?.writeText?.(text);
            setNote({ tone: 'good', text: `${t('exported', { file: hostFile })} · ${t('copied')}` });
          } catch {
            setNote({ tone: 'good', text: t('exported', { file: hostFile }) });
          }
        } catch (error) {
          setNote({ tone: 'bad', text: String(error?.message ?? error) });
        } finally {
          setBusy(false);
        }
      };

      /** 导入：优先用剪贴板里的导出包，没有就用下载目录里那份文件。 */
      const doImport = async () => {
        setBusy(true);
        setNote(undefined);
        try {
          let pack;
          try {
            const text = await navigator.clipboard?.readText?.();
            if (typeof text === 'string' && text.includes('accounts')) {
              const parsed = JSON.parse(text);
              if (Array.isArray(parsed?.accounts) || Array.isArray(parsed)) pack = parsed;
            }
          } catch {}
          const response = await fetch(IMPORT_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(pack === undefined ? {} : { pack }),
          });
          const payload = await response.json().catch(() => undefined);
          if (!response.ok || payload?.ok !== true) {
            setNote({ tone: 'bad', text: errorText(t, String(payload?.error ?? `http-${response.status}`)) });
            return;
          }
          store.set({ phase: 'ready', data: payload, error: undefined });
          setNote({
            tone: 'good',
            text: payload.added > 0 ? t('imported', { n: payload.added }) : t('importedNone'),
          });
        } catch (error) {
          setNote({ tone: 'bad', text: String(error?.message ?? error) });
        } finally {
          setBusy(false);
        }
      };

      /**
       * 从用户自己挑的文件导入：文件名随便取，读的是内容。
       * `<input type=file>` 打开系统选择框，选完读文本、解析、交给主机入库。
       */
      const fileInput = React.useRef(null);

      const importFromFile = async (event) => {
        const file = event?.target?.files?.[0];
        if (file === undefined) return;
        setBusy(true);
        setNote(undefined);
        try {
          const text = await file.text();
          let pack;
          try {
            pack = JSON.parse(text);
          } catch {
            setNote({ tone: 'bad', text: t('badFile') });
            return;
          }
          if (!Array.isArray(pack?.accounts) && !Array.isArray(pack)) {
            setNote({ tone: 'bad', text: t('badFile') });
            return;
          }
          const response = await fetch(IMPORT_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ pack }),
          });
          const payload = await response.json().catch(() => undefined);
          if (!response.ok || payload?.ok !== true) {
            setNote({ tone: 'bad', text: errorText(t, String(payload?.error ?? `http-${response.status}`)) });
            return;
          }
          store.set({ phase: 'ready', data: payload, error: undefined });
          setNote({
            tone: payload.added > 0 ? 'good' : 'info',
            text: payload.added > 0
              ? `${t('imported', { n: payload.added })} · ${file.name}`
              : `${t('importedNone')} · ${file.name}`,
          });
        } catch (error) {
          setNote({ tone: 'bad', text: String(error?.message ?? error) });
        } finally {
          setBusy(false);
          if (fileInput.current !== null && fileInput.current !== undefined) fileInput.current.value = '';
        }
      };

      /** 局域网一键分享：让主机生成短链接，别的设备打开就下载。 */
      const doShare = async () => {
        setBusy(true);
        setNote(undefined);
        try {
          const response = await fetch(SHARE_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: '{}',
          });
          const payload = await response.json().catch(() => undefined);
          if (!response.ok || payload?.ok !== true) {
            setNote({ tone: 'bad', text: errorText(t, String(payload?.error ?? `http-${response.status}`)) });
            return;
          }
          // 插件自己起的临时端口，所以引擎绑在哪都无所谓；urls 是每个局域网网卡各一条。
          const urls = Array.isArray(payload.urls) && payload.urls.length > 0
            ? payload.urls.map((u) => String(u))
            : [String(payload.url ?? '')].filter((u) => u !== '');
          const url = urls[0] ?? '';
          const minutes = Math.max(1, Math.round((new Date(String(payload.expiresAt ?? 0)).getTime() - Date.now()) / 60_000));
          if (url === '') {
            setNote({ tone: 'bad', text: t('shareNoUrl') });
            return;
          }
          const detail = `${url}${urls.length > 1 ? `  (${urls.length} ${t('shareAlts')})` : ''} · ${minutes} ${t('shareMinutes')}`;
          try {
            await navigator.clipboard?.writeText?.(url);
            setNote({ tone: 'good', text: `${t('shareReady')} ${detail} · ${t('copied')}` });
          } catch {
            setNote({ tone: 'good', text: `${t('shareReady')} ${detail}` });
          }
        } catch (error) {
          setNote({ tone: 'bad', text: String(error?.message ?? error) });
        } finally {
          setBusy(false);
        }
      };

      const field = (id, title, hint, value, onChange, type) => h('label', {
        htmlFor: `quota-${id}`,
        style: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 },
      },
      h('span', { style: { fontSize: '12px', fontWeight: 500, color: 'var(--dsw-alias-label-secondary)' } }, title),
      h('input', {
        id: `quota-${id}`,
        type: type ?? 'text',
        value,
        placeholder: hint,
        spellCheck: false,
        autoComplete: 'off',
        onChange: (event) => onChange(event.target.value),
        style: {
          boxSizing: 'border-box',
          width: '100%',
          height: '34px',
          padding: '0 10px',
          borderRadius: '8px',
          border: '1px solid var(--dsw-alias-border-l1)',
          background: 'var(--dsw-alias-bg-layer-2)',
          color: 'var(--dsw-alias-label-primary)',
          fontSize: '13px',
          font: 'inherit',
          outline: 'none',
        },
      }));

      const header = h('div', {
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          minHeight: '36px',
          paddingBottom: '6px',
        },
      },
      h('span', {
        style: { marginLeft: 'auto', fontSize: '13px', fontVariantNumeric: 'tabular-nums', color: 'var(--dsw-alias-label-secondary)' },
      }, `${t('total')} ${fmt(data?.total)}`),
      ...[
        ['refresh', refresh, state.phase === 'loading'],
        ['export', doExport, busy || rows.length === 0],
        ['share', doShare, busy || rows.length === 0],
        ['import', doImport, busy],
      ].map(([key, onClick, disabled]) => h('button', {
        key,
        type: 'button',
        onClick,
        disabled,
        style: {
          padding: '5px 11px',
          borderRadius: '8px',
          border: '1px solid var(--dsw-alias-border-l1)',
          background: 'var(--dsw-alias-bg-layer-2)',
          color: 'var(--dsw-alias-label-primary)',
          fontSize: '12px',
          cursor: disabled ? 'default' : 'pointer',
          opacity: disabled ? 0.55 : 1,
          font: 'inherit',
        },
      }, t(key))),
      // 选文件导入：文件名不限，读的是内容。
      h('input', {
        ref: fileInput,
        type: 'file',
        accept: '.json,application/json',
        style: { display: 'none' },
        onChange: importFromFile,
      }),
      Btn({ text: t('pickFile'), onClick: () => fileInput.current?.click?.(), disabled: busy }));

      // 这一页只看额度：改配置、加账号、管模型都在「模型分组」页签。
      const hint = h('div', {
        style: { fontSize: '12px', lineHeight: 1.7, color: 'var(--dsw-alias-label-tertiary)' },
      }, t('goRoutes'));

      return h('div', {
        'data-plugin': 'quota-tab',
        style: { display: 'flex', flexDirection: 'column', gap: '8px' },
      },
      header,
      h('div', {
        style: { display: 'flex', flexDirection: 'column', gap: '8px' },
      },
      rows.length === 0
        ? h('div', { style: { fontSize: '13px', lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary)' } }, t('empty'))
        : rows.map((row) => h(AccountRow, { key: row.id, row, t }))),
      state.phase === 'failed' && h('div', { style: { fontSize: '12px', color: TONE.bad } }, state.error),
      note !== undefined && h('div', {
        style: { fontSize: '12px', color: note.tone === 'bad' ? TONE.bad : note.tone === 'good' ? TONE.good : note.tone === 'warn' ? TONE.warn : 'var(--dsw-alias-label-secondary)' },
      }, note.text),
      hint);
    }

    /** 面板共用的输入框；id 前缀避免两个标签页撞车。 */
    function TextField({ id, title, hint, value, onChange, type }) {
      return h('label', {
        htmlFor: `quota-${id}`,
        style: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 },
      },
      h('span', { style: { fontSize: '12px', fontWeight: 500, color: 'var(--dsw-alias-label-secondary)' } }, title),
      h('input', {
        id: `quota-${id}`,
        type: type ?? 'text',
        value,
        placeholder: hint,
        spellCheck: false,
        autoComplete: 'off',
        onChange: (event) => onChange(event.target.value),
        style: {
          boxSizing: 'border-box',
          width: '100%',
          height: '34px',
          padding: '0 10px',
          borderRadius: '8px',
          border: '1px solid var(--dsw-alias-border-l1)',
          background: 'var(--dsw-alias-bg-layer-2)',
          color: 'var(--dsw-alias-label-primary)',
          fontSize: '13px',
          font: 'inherit',
          outline: 'none',
        },
      }));
    }

    /** 下拉框：思考档位这种固定选项用它。 */
    function SelectField({ id, title, value, options, onChange }) {
      return h('label', {
        htmlFor: `quota-${id}`,
        style: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 },
      },
      h('span', { style: { fontSize: '12px', fontWeight: 500, color: 'var(--dsw-alias-label-secondary)' } }, title),
      h('select', {
        id: `quota-${id}`,
        value,
        onChange: (event) => onChange(event.target.value),
        style: {
          boxSizing: 'border-box',
          width: '100%',
          height: '34px',
          padding: '0 8px',
          borderRadius: '8px',
          border: '1px solid var(--dsw-alias-border-l1)',
          background: 'var(--dsw-alias-bg-layer-2)',
          color: 'var(--dsw-alias-label-primary)',
          fontSize: '13px',
          font: 'inherit',
          outline: 'none',
        },
      }, options.map((option) => h('option', { key: option.value, value: option.value }, option.label))));
    }

    /** 小按钮；disabled 时半透明。 */
    function Btn({ text, onClick, disabled, strong }) {
      return h('button', {
        type: 'button',
        onClick,
        disabled,
        style: {
          padding: strong === true ? '6px 14px' : '4px 10px',
          borderRadius: '8px',
          border: '1px solid var(--dsw-alias-border-l1)',
          background: strong === true ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
          color: 'var(--dsw-alias-label-primary)',
          fontSize: strong === true ? '13px' : '12px',
          cursor: disabled === true ? 'default' : 'pointer',
          opacity: disabled === true ? 0.55 : 1,
          font: 'inherit',
          whiteSpace: 'nowrap',
        },
      }, text);
    }

    /** 编辑草稿的空值。 */
    function blankEdit() {
      return { id: '', label: '', group: '', model: '', top: 'max', warn: '' };
    }

    /**
     * 模型分组：一个「归类」= 选择器里一个分组。
     *
     * 同组的两个账号不会变成两个分组，而是同一个分组下的两个条目
     * `账号1-deepseek-v4.1-flash-free` / `账号2-…`，各自用自己的 Token。
     */
    function RoutesTab({ t }) {
      const [data, setData] = React.useState(undefined);
      const [phase, setPhase] = React.useState('loading');
      const [busy, setBusy] = React.useState(false);
      const [note, setNote] = React.useState(undefined);
      const [group, setGroup] = React.useState('XHH');
      const [label, setLabel] = React.useState('');
      const [base, setBase] = React.useState('');
      const [token, setToken] = React.useState('');
      const [modelId, setModelId] = React.useState('');
      const [effort, setEffort] = React.useState('max');
      const [groupDraft, setGroupDraft] = React.useState('');
      const [addOpen, setAddOpen] = React.useState(false);
      const [addWarn, setAddWarn] = React.useState('');
      const [edit, setEdit] = React.useState(blankEdit());
      // 供应商模型列表缓存：'new' 是新增表单，账号 id 是那个账号的编辑区。
      const [lists, setLists] = React.useState({});
      const [listing, setListing] = React.useState('');

      const load = React.useCallback(async () => {
        try {
          const response = await fetch(MODELS_PATH, { headers: { accept: 'application/json' } });
          const payload = await response.json().catch(() => undefined);
          if (!response.ok || payload?.ok !== true) throw new Error(payload?.error ?? `http-${response.status}`);
          setData(payload);
          setPhase('ready');
        } catch (error) {
          setPhase('failed');
          setNote({ tone: 'bad', text: String(error?.message ?? error) });
        }
      }, []);

      React.useEffect(() => {
        load();
      }, [load]);

      const post = async (body) => {
        setBusy(true);
        try {
          const response = await fetch(MODELS_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(body),
          });
          const payload = await response.json().catch(() => undefined);
          if (!response.ok || payload?.ok !== true) {
            setNote({ tone: 'bad', text: errorText(t, String(payload?.error ?? `http-${response.status}`)) });
            return undefined;
          }
          setData(payload);
          setPhase('ready');
          return payload;
        } catch (error) {
          setNote({ tone: 'bad', text: String(error?.message ?? error) });
          return undefined;
        } finally {
          setBusy(false);
        }
      };

      /**
       * 拉一次供应商的模型列表。
       * @param key - 'new' 表示新增表单，其它值是账号 id（用已存的 Token）。
       * @param extra - 新增表单要带上现填的 base/token。
       */
      const listModels = async (key, extra) => {
        setListing(key);
        setNote(undefined);
        try {
          const response = await fetch(LIST_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(extra ?? {}),
          });
          const payload = await response.json().catch(() => undefined);
          if (!response.ok || payload?.ok !== true) {
            const reason = errorText(t, String(payload?.error ?? `http-${response.status}`));
            setNote({ tone: 'bad', text: t('fetchFailed', { reason }) });
            return;
          }
          const models = Array.isArray(payload.models) ? payload.models : [];
          setLists((prev) => ({ ...prev, [key]: models }));
          setNote({ tone: 'good', text: `${t('modelCount', { n: models.length })} · ${payload.base ?? ''}` });
        } catch (error) {
          setNote({ tone: 'bad', text: t('fetchFailed', { reason: String(error?.message ?? error) }) });
        } finally {
          setListing('');
        }
      };

      const routes = Array.isArray(data?.routes) ? data.routes : [];
      const accounts = Array.isArray(data?.accounts) ? data.accounts : [];
      const levels = Array.isArray(data?.levels) ? data.levels : [];
      const current = data?.current ?? {};
      const max = typeof data?.max === 'number' ? data.max : 8;
      const defaultBase = typeof data?.defaultBase === 'string' ? data.defaultBase : '';
      const defaultGroup = typeof data?.defaultGroup === 'string' ? data.defaultGroup : 'XHH';
      const modelCount = accounts.reduce((n, a) => n + (Array.isArray(a.models) ? a.models.length : 0), 0);

      React.useEffect(() => {
        if (data === undefined) return;
        setGroup((prev) => (prev === '' || prev === 'XHH' ? defaultGroup : prev));
        setBase((prev) => (prev === '' ? defaultBase : prev));
        setGroupDraft((prev) => (prev === '' ? defaultGroup : prev));
      }, [data]);

      const submit = async (event) => {
        event?.preventDefault?.();
        // 两个必填项都给明确的提示，不靠按钮变灰让人猜。
        if (token.trim() === '') {
          setAddWarn(t('needToken'));
          setNote({ tone: 'bad', text: t('needToken') });
          return;
        }
        if (modelId.trim() === '') {
          setAddWarn(t('needModel'));
          setNote({ tone: 'bad', text: t('needModel') });
          return;
        }
        setAddWarn('');
        setNote({ tone: 'info', text: t('adding') });
        const payload = await post({ action: 'addAccount', group, label, base, token, modelId, effort });
        if (payload !== undefined) {
          setLabel('');
          setToken('');
          setModelId('');
          // 供应商没有额度接口也照样添加成功，只是提示一句，不拦。
          const probe = payload.probe;
          setNote(probe === undefined || probe === null
            ? { tone: 'good', text: t('routeSaved') }
            : { tone: 'warn', text: t('addedNoQuota', { code: errorText(t, probe) }) });
        }
      };

      /** 编辑区：打开时把当前值抄进草稿。 */
      const openEdit = (account) => {
        setEdit({
          id: account.id,
          label: account.label,
          group: account.group,
          model: '',
          top: 'max',
          warn: '',
        });
      };

      const saveEdit = async () => {
        if (edit.id === '') return;
        const payload = await post({ action: 'update', id: edit.id, label: edit.label, group: edit.group });
        if (payload !== undefined) {
          setEdit(blankEdit());
          setNote({ tone: 'good', text: t('updated') });
        }
      };

      const addModelTo = async (id, model) => {
        if (String(model ?? '').trim() === '') {
          setEdit({ ...edit, warn: t('needModel') });
          return;
        }
        const payload = await post({ action: 'addModel', id, modelId: model.trim(), effort: edit.top });
        if (payload !== undefined) {
          setEdit({ ...edit, model: '', warn: '' });
          setNote({ tone: 'good', text: t('routeModelSaved') });
        }
      };

      const changeEffort = async (id, model, level) => {
        const payload = await post({ action: 'effort', id, modelId: model, level });
        if (payload !== undefined) setNote({ tone: 'good', text: `${t('routeEffort')} · ${level}` });
      };

      const use = async (routeId, entry, level) => {
        const payload = await post({ action: 'use', provider: routeId, model: entry, level });
        if (payload !== undefined) setNote({ tone: 'good', text: t('routeUsed') });
      };

      const drop = async (id) => {
        const payload = await post({ action: 'drop', id });
        if (payload !== undefined) setNote({ tone: 'good', text: t('routeDropped') });
      };

      const dropModel = async (id, model) => {
        const payload = await post({ action: 'removeModel', id, modelId: model });
        if (payload !== undefined) setNote({ tone: 'good', text: t('routeModelDropped') });
      };

      const groupAllRoutes = async () => {
        const target = groupDraft.trim() === '' ? defaultGroup : groupDraft.trim();
        const payload = await post({ action: 'group', group: target });
        if (payload !== undefined) {
          const g = payload.grouped ?? {};
          setNote({ tone: 'good', text: t('routeGrouped', { n: g.changed ?? 0, total: g.total ?? accounts.length }) });
        }
      };

      const doExport = async () => {
        const payload = await post({ action: 'export' });
        if (payload === undefined) return;
        const hostFile = String(payload.file ?? '') || t('routeNone');
        const name = String(payload.name ?? '') || EXPORT_FILE;
        let done = '';
        if (payload.pack !== undefined && payload.pack !== null) {
          const text = JSON.stringify(payload.pack, null, 2);
          if (saveFile(name, text)) {
            done = t('downloaded', { file: name, host: hostFile });
          } else {
            try {
              await navigator.clipboard?.writeText?.(text);
              done = `${t('routeExported', { n: payload.count ?? 0, file: hostFile })} · ${t('copied')}`;
            } catch {
              done = t('routeExported', { n: payload.count ?? 0, file: hostFile });
            }
          }
        } else {
          done = t('routeExported', { n: payload.count ?? 0, file: hostFile });
        }
        setNote({ tone: 'good', text: done });
      };

      const doImport = async () => {
        let pack;
        try {
          const text = await navigator.clipboard?.readText?.();
          if (typeof text === 'string' && text.includes('accounts')) {
            const parsed = JSON.parse(text);
            if (Array.isArray(parsed?.accounts)) pack = parsed;
          }
        } catch {}
        const payload = await post(pack === undefined ? { action: 'import' } : { action: 'import', pack });
        if (payload === undefined) return;
        const r = payload.imported ?? {};
        setNote({ tone: 'good', text: t('routeImported', { n: r.added ?? 0, total: r.total ?? accounts.length }) });
      };

      const effortSelect = (accountId, modelId, value) => h('select', {
        key: `e-${accountId}-${modelId}`,
        value,
        onChange: (event) => changeEffort(accountId, modelId, event.target.value),
        disabled: busy,
        style: {
          height: '30px',
          padding: '0 6px',
          borderRadius: '7px',
          border: '1px solid var(--dsw-alias-border-l1)',
          background: 'var(--dsw-alias-bg-layer-2)',
          color: 'var(--dsw-alias-label-primary)',
          fontSize: '12px',
          font: 'inherit',
        },
      }, levels.map((lv) => h('option', { key: lv.value, value: lv.value }, lv.label)));

      const header = h('div', {
        style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', minHeight: '36px' },
      },
      h('span', {
        style: { fontSize: '13px', fontVariantNumeric: 'tabular-nums', color: 'var(--dsw-alias-label-secondary)' },
      }, `${accounts.length}/${max} ${t('routeAccounts')} · ${modelCount} ${t('routeModels')} · ${routes.length} ${t('routeGroups')}`),
      h('span', { style: { marginLeft: 'auto' } }),
      Btn({ text: t('routeGroupAll'), onClick: groupAllRoutes, disabled: busy || accounts.length === 0 }),
      Btn({ text: t('routeExport'), onClick: doExport, disabled: busy || accounts.length === 0 }),
      Btn({ text: t('routeImport'), onClick: doImport, disabled: busy }));

      const currentText = current.provider
        ? `${current.provider} / ${current.model}${current.effort ? ` · ${current.effort}` : ''}`
        : t('routeNone');
      const currentLine = h('div', {
        style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
      }, `${t('routeCurrent')} · ${currentText}`);

      const hintLine = h('div', {
        style: { fontSize: '12px', lineHeight: 1.6, color: 'var(--dsw-alias-label-tertiary)' },
      }, t('routeAliasHint'));

      const failedLine = phase === 'failed'
        ? h('div', { style: { fontSize: '12px', color: TONE.bad } }, note?.text)
        : null;

      /** 一个归类 = 一张卡；卡里按账号分组列出「账号-模型」条目。 */
      const groupCard = (route) => {
        const isCurrent = current.provider === route.route;
        const badge = isCurrent
          ? h('span', {
              style: {
                fontSize: '11px',
                padding: '1px 7px',
                borderRadius: '999px',
                border: '1px solid var(--dsw-alias-border-l1)',
                color: 'var(--dsw-alias-label-tertiary)',
              },
            }, t('routeCurrent'))
          : null;

        const title = h('div', {
          style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
        },
        h('span', { style: { fontSize: '14px', fontWeight: 600 } }, route.name),
        h('span', {
          style: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', fontVariantNumeric: 'tabular-nums' },
        }, `${route.route} · ${route.accounts.length} ${t('routeAccounts')}`),
        badge);

        const blocks = route.accounts.map((account) => {
          const isEditing = edit.id === account.id;
          const modelRows = account.models.length === 0
            ? [h('div', {
                key: `none-${account.id}`,
                style: { fontSize: '12px', color: TONE.warn },
              }, t('routeNoModel'))]
            : account.models.map((model) => {
                const entry = `${account.id}#${model.id}`;
                const active = isCurrent && current.model === entry;
                return h('div', {
                  key: `m-${account.id}-${model.id}`,
                  style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
                },
                h('span', {
                  style: {
                    fontSize: '13px',
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    fontWeight: active ? 600 : 400,
                  },
                }, `${account.label}-${model.id}`),
                h('span', { style: { marginLeft: 'auto' } }),
                effortSelect(account.id, model.id, model.top ?? 'off'),
                Btn({
                  text: t('routeUse'),
                  onClick: () => use(route.route, entry, model.top ?? 'off'),
                  disabled: busy,
                }),
                Btn({
                  text: t('routeDropModel'),
                  onClick: () => dropModel(account.id, model.id),
                  disabled: busy,
                }));
              });

          /** 编辑区：改名称 + 管这个账号的所有模型（加 / 删 / 档位）。 */
          const editor = isEditing
            ? h('div', {
                style: {
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  border: '1px solid var(--dsw-alias-state-business-primary)',
                  background: 'var(--dsw-alias-bg-layer-1)',
                },
              },
              TextField({ id: `r-label-${account.id}`, title: t('routeLabel'), hint: t('routeLabelHint'), value: edit.label, onChange: (v) => setEdit({ ...edit, label: v }) }),
              TextField({ id: `r-group-${account.id}`, title: t('routeGroup'), hint: t('routeGroupHint'), value: edit.group, onChange: (v) => setEdit({ ...edit, group: v }) }),
              h('div', { style: { fontSize: '12px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' } }, t('editModels')),
              account.models.length === 0
                ? h('div', { style: { fontSize: '12px', color: TONE.warn } }, t('routeNoModel'))
                : account.models.map((model) => h('div', {
                    key: `em-${account.id}-${model.id}`,
                    style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
                  },
                  h('span', { style: { fontSize: '13px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' } }, model.id),
                  h('span', { style: { marginLeft: 'auto' } }),
                  effortSelect(account.id, model.id, model.top ?? 'off'),
                  Btn({ text: t('routeDropModel'), onClick: () => dropModel(account.id, model.id), disabled: busy }))),
              h('div', { style: { display: 'flex', alignItems: 'flex-end', gap: '8px', flexWrap: 'wrap' } },
                h('div', { style: { flex: '1 1 160px', minWidth: 0 } },
                  TextField({ id: `r-new-${account.id}`, title: t('routeAddModel'), hint: t('routeModelHint'), value: edit.model, onChange: (v) => setEdit({ ...edit, model: v }) })),
                h('div', { style: { flex: '0 0 120px', minWidth: 0 } },
                  SelectField({ id: `r-top-${account.id}`, title: t('routeEffort'), value: edit.top, options: levels, onChange: (v) => setEdit({ ...edit, top: v }) })),
                Btn({ text: t('routeAddModel'), onClick: () => addModelTo(account.id, edit.model), disabled: busy })),
              // 从供应商拉一次模型列表，省得手打 ID。
              h('div', { style: { display: 'flex', alignItems: 'flex-end', gap: '8px', flexWrap: 'wrap' } },
                h('div', { style: { flex: '1 1 200px', minWidth: 0 } },
                  SelectField({
                    id: `r-pick-${account.id}`,
                    title: t('pickModel'),
                    value: '',
                    options: [
                      { value: '', label: (lists[account.id] ?? []).length === 0 ? t('routeModelHint') : t('pickModel') },
                      ...(lists[account.id] ?? []).map((id) => ({ value: id, label: id })),
                    ],
                    onChange: (v) => { if (v !== '') setEdit({ ...edit, model: v }); },
                  })),
                Btn({
                  text: listing === account.id ? t('fetching') : t('fetchModels'),
                  onClick: () => listModels(account.id, { id: account.id }),
                  disabled: busy || listing !== '',
                })),
              (lists[account.id] ?? []).length > 0
                ? h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' } }, t('modelCount', { n: lists[account.id].length }))
                : null,
              edit.warn !== ''
                ? h('div', { style: { fontSize: '12px', color: TONE.warn } }, edit.warn)
                : null,
              h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
                Btn({ text: t('save'), onClick: () => saveEdit(account.id), disabled: busy, strong: true }),
                Btn({ text: t('cancel'), onClick: () => setEdit(blankEdit()), disabled: busy })))
            : null;

          return h('div', {
            key: `a-${account.id}`,
            style: {
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              padding: '10px 12px',
              borderRadius: '8px',
              background: 'var(--dsw-alias-bg-layer-2)',
            },
          },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
            h('span', { style: { fontSize: '13px', fontWeight: 600 } }, account.label),
            h('span', {
              style: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', wordBreak: 'break-all' },
            }, `${account.base} · ${account.masked}`),
            h('span', { style: { marginLeft: 'auto' } }),
            Btn({ text: t('edit'), onClick: () => (isEditing ? setEdit(blankEdit()) : openEdit(account)), disabled: busy }),
            Btn({ text: t('routeDrop'), onClick: () => drop(account.id), disabled: busy })),
          ...modelRows,
          editor);
        });

        return h('div', {
          key: route.route,
          style: {
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            padding: '12px 14px',
            borderRadius: '10px',
            border: '1px solid var(--dsw-alias-border-l1)',
            background: 'var(--dsw-alias-bg-layer-1)',
          },
        }, title, ...blocks);
      };

      const list = routes.length === 0
        ? h('div', {
            style: { fontSize: '13px', lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary)' },
          }, t('routeEmpty'))
        : h('div', {
            style: { display: 'flex', flexDirection: 'column', gap: '10px' },
          }, routes.map(groupCard));

      const groupBar = accounts.length === 0
        ? null
        : h('div', {
            style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
          },
          h('div', { style: { flex: '1 1 160px', minWidth: 0 } },
            TextField({ id: 'g-all', title: t('routeGroup'), hint: t('routeGroupHint'), value: groupDraft, onChange: setGroupDraft })),
          Btn({ text: t('routeGroupAll'), onClick: groupAllRoutes, disabled: busy }));

      // 添加账号默认收起：点按钮才展开，展开后把「Token 和模型 ID 都要填」写在标题旁边。
      const addToggle = accounts.length >= max
        ? h('div', { style: { fontSize: '12px', color: TONE.warn } }, t('errors.too-many'))
        : Btn({
            text: addOpen ? t('addHide') : t('addShow'),
            onClick: () => {
              setAddOpen(!addOpen);
              setAddWarn('');
            },
            disabled: busy,
            strong: !addOpen,
          });

      const form = !addOpen || accounts.length >= max
        ? null
        : h('form', {
            onSubmit: submit,
            style: {
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              padding: '14px',
              borderRadius: '10px',
              border: '1px solid var(--dsw-alias-border-l1)',
              background: 'var(--dsw-alias-bg-layer-1)',
            },
          },
          h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' } },
            h('span', { style: { fontSize: '13px', fontWeight: 600 } }, t('routeAddAccount')),
            h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' } }, t('addHint'))),
          h('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap' } },
            h('div', { style: { flex: '1 1 120px', minWidth: 0 } },
              TextField({ id: 'm-group', title: t('routeGroup'), hint: t('routeGroupHint'), value: group, onChange: setGroup })),
            h('div', { style: { flex: '1 1 120px', minWidth: 0 } },
              TextField({ id: 'm-label', title: t('routeLabel'), hint: t('routeLabelHint'), value: label, onChange: setLabel }))),
          TextField({ id: 'm-base', title: t('routeBase'), hint: defaultBase === '' ? t('baseHint') : defaultBase, value: base, onChange: setBase }),
          TextField({ id: 'm-token', title: t('routeToken'), hint: t('tokenHint'), value: token, onChange: setToken }),
          // 先按 base + token 拉一次列表，选一个填进「模型 ID」，也可以照旧手打。
          h('div', { style: { display: 'flex', alignItems: 'flex-end', gap: '8px', flexWrap: 'wrap' } },
            h('div', { style: { flex: '1 1 200px', minWidth: 0 } },
              SelectField({
                id: 'm-pick',
                title: t('pickModel'),
                value: '',
                options: [
                  { value: '', label: (lists.new ?? []).length === 0 ? t('routeModelHint') : t('pickModel') },
                  ...(lists.new ?? []).map((id) => ({ value: id, label: id })),
                ],
                onChange: (v) => { if (v !== '') setModelId(v); },
              })),
            Btn({
              text: listing === 'new' ? t('fetching') : t('fetchModels'),
              onClick: () => listModels('new', { base, token }),
              disabled: busy || listing !== '' || token.trim() === '',
            })),
          (lists.new ?? []).length > 0
            ? h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' } }, t('modelCount', { n: lists.new.length }))
            : null,
          TextField({ id: 'm-model', title: t('routeModel'), hint: t('routeModelHint'), value: modelId, onChange: setModelId }),
          SelectField({
            id: 'm-effort',
            title: t('routeEffort'),
            value: effort,
            options: levels.length === 0 ? [{ value: 'max', label: 'max' }] : levels,
            onChange: setEffort,
          }),
          addWarn !== ''
            ? h('div', { style: { fontSize: '12px', color: TONE.warn } }, addWarn)
            : null,
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
            Btn({
              text: t('routeAddAccount'),
              onClick: submit,
              disabled: busy,
              strong: true,
            }),
            h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' } }, t('tokenHint'))));

      const noteLine = note !== undefined
        ? h('div', {
            style: {
              fontSize: '12px',
              color: note.tone === 'bad' ? TONE.bad : note.tone === 'good' ? TONE.good : note.tone === 'warn' ? TONE.warn : 'var(--dsw-alias-label-secondary)',
            },
          }, note.text)
        : null;

      return h('div', {
        'data-plugin': 'quota-routes',
        style: { display: 'flex', flexDirection: 'column', gap: '10px' },
      }, header, currentLine, hintLine, failedLine, list, groupBar, addToggle, form, noteLine);
    }

    /**
     * 在线更新按钮：让宿主按当前平台下载正确的 Release 资产、校验后替换插件文件。
     * 宿主替换文件后当前页面/引擎仍运行旧代码，所以明确提示重启 DSH。
     */
    function UpdateButton({ t }) {
      const [busy, setBusy] = React.useState(false);
      const [note, setNote] = React.useState(undefined);
      const run = async () => {
        if (busy) return;
        if (!window.confirm(t('updateConfirm'))) return;
        setBusy(true);
        setNote({ tone: 'info', text: t('updatingPlugin') });
        try {
          const response = await fetch(UPGRADE_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: '{}',
          });
          const payload = await response.json().catch(() => undefined);
          if (!response.ok || payload?.ok !== true) {
            setNote({
              tone: 'bad',
              text: t('updateFailed', { reason: errorText(t, String(payload?.error ?? `http-${response.status}`)) }),
            });
            return;
          }
          setNote(payload.updated
            ? { tone: 'good', text: t('updateInstalled', { version: payload.latest }) }
            : { tone: 'good', text: t('updateUpToDate', { version: payload.current }) });
        } catch (error) {
          setNote({ tone: 'bad', text: t('updateFailed', { reason: String(error?.message ?? error) }) });
        } finally {
          setBusy(false);
        }
      };
      return h('span', {
        style: { display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', minWidth: 0, marginLeft: 'auto' },
      },
      Btn({ text: busy ? t('updatingPlugin') : t('updateOnline'), onClick: run, disabled: busy }),
      note !== undefined
        ? h('span', {
            role: 'status',
            title: note.text,
            style: {
              fontSize: '12px',
              lineHeight: 1.5,
              color: note.tone === 'bad' ? TONE.bad : note.tone === 'good' ? TONE.good : 'var(--dsw-alias-label-secondary)',
            },
          }, note.text)
        : null);
    }

    /** 面板外壳：账号 / 模型路由两个标签页共用一块屏幕。 */
    function QuotaPanel({ t }) {
      const [tab, setTab] = React.useState('quota');
      const tabs = [
        ['quota', t('tabQuota')],
        ['routes', t('tabRoutes')],
      ];
      return h('div', {
        'data-plugin': 'quota-panel',
        style: {
          boxSizing: 'border-box',
          height: '100%',
          overflow: 'auto',
          padding: '16px 24px 28px',
          background: 'var(--dsw-alias-bg-base)',
          color: 'var(--dsw-alias-label-primary)',
        },
      },
      h('div', {
        style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', minHeight: '40px', paddingBottom: '10px' },
      },
      h('span', { style: { fontSize: '15px', fontWeight: 600, marginRight: '4px' } }, t('panel')),
      h('span', {
        // 版本号：确认装的是哪一版，也方便对照更新日志。
        title: t('versionTip'),
        style: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', marginRight: '8px', fontVariantNumeric: 'tabular-nums' },
      }, `v${PLUGIN_VERSION}`),
      ...tabs.map(([key, text]) => h('button', {
        key,
        type: 'button',
        onClick: () => setTab(key),
        style: {
          padding: '5px 12px',
          borderRadius: '999px',
          border: '1px solid var(--dsw-alias-border-l1)',
          background: tab === key ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
          color: tab === key ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-tertiary)',
          fontSize: '12px',
          fontWeight: tab === key ? 600 : 400,
          cursor: 'pointer',
          font: 'inherit',
        },
      }, text))),
      h(UpdateButton, { t }),
      tab === 'quota' ? h(QuotaTab, { t }) : h(RoutesTab, { t }));
    }

    /** Sidebar icon; the slot passes `size` and `active`. */
    function QuotaIcon({ size }) {
      return h('svg', {
        viewBox: '0 0 24 24',
        width: size,
        height: size,
        'aria-hidden': 'true',
        style: { display: 'block' },
      },
      h('path', {
        d: 'M4.75 17.25V9.5M9.75 17.25V6.5M14.75 17.25v-5.5M19.25 17.25V4.75',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
      }),
      h('path', {
        d: 'M3.5 20.25h17',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
      }));
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICTS), 'quota: dictionaries');
        let t = bindTranslator(ctx.locale.getSnapshot());
        ctx.effect(() => ctx.locale.subscribe(() => {
          t = bindTranslator(ctx.locale.getSnapshot());
        }), 'quota: locale updates');
        ctx.effect(() => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: 'quota-strip',
          order: 30,
          locale: NS,
          inject: () => ({ t }),
        }, QuotaDock)), 'quota: composer strip');
        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ t }),
        }, QuotaPanel)), 'quota: main panel');
        ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 28,
          locale: NS,
          label: () => t('panel'),
        }, QuotaIcon)), 'quota: sidebar entry');
      },
    };
  },
});
