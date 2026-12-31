/**
 * 一个「归类」= 一个 provider 路由。
 *
 * harness 的模型选择器严格按 provider 路由分组，没有别的分组字段可用
 * （dsh-api-session-controller/src/catalog.ts: 每个路由一个 ModelProviderGroup）。
 * 所以「两个账号都在 XHH 组」只能是同一个路由下挂两个模型条目：
 *
 *   XHH
 *     ├─ 账号1-deepseek-v4.1-flash-free   → 账号1 的 Token
 *     └─ 账号2-deepseek-v4.1-flash-free   → 账号2 的 Token
 *
 * 每个模型条目的 id 编码了「哪个账号 + 哪个上游模型」，`stream()` 按这个 id 取出对应
 * 账号的 Token 和接口地址再发请求 —— pi-ai 一个路由只能配一个 apiKeyEnv，做不到这件事。
 *
 * 结构上满足 LlmAdapter 契约（registerAdapter 靠调方法校验，不做 instanceof），
 * 所以这里不 import 任何 @deepseek-ai/*，换内核版本也不会被钉死。
 */
import { readAccounts, groupAccounts, LEVELS } from './store.js'
import { finishReason, mapUsage, readChatStream, repairToolPairing, toChatMessages, toToolDefs } from './wire.js'

/** 条目 id 里的分隔符：账号 id 是 uuid，上游模型 id 不含 `#`。 */
const SEP = '#'
/** 没有账号时的兜底上下文/输出，避免选择器报 0。 */
const DEFAULT_CONTEXT = 1_000_000
const DEFAULT_MAX_TOKENS = 65_536
const IDLE_TIMEOUT_MS = 300_000
const UA = 'deepseek-harness/local-quota (+https://github.com/deepseek-ai/deepseek-harness)'

/** 把 `{message, code, status}` 挂到 Error 上：harness 的 normalizeLlmFailure 认这个形状。 */
function llmFailure(message, code, status, providerRetryAfterMs) {
  const error = new Error(message)
  error.code = code
  error.failure = {
    message,
    code,
    ...(Number.isInteger(status) ? { status } : {}),
    ...(Number.isFinite(providerRetryAfterMs) && providerRetryAfterMs > 0 ? { providerRetryAfterMs } : {}),
  }
  return error
}

/** HTTP 状态 → harness 失败码；401/403 是凭据问题，429 是限速，其余按状态号。 */
function codeForStatus(status, detail) {
  if (status === 401 || status === 403) return 'AUTH'
  if (status === 429) return 'RATE_LIMIT'
  if (status === 402) return 'QUOTA'
  if (status === 404) return 'UNKNOWN_MODEL'
  if (status >= 500) return 'SERVER'
  if (/insufficient|quota|balance|余额|额度/i.test(detail)) return 'QUOTA'
  return `HTTP_${status}`
}

/** 一个模型条目的 id：账号 + 上游模型，解析回来用 splitModelId。 */
export function entryId(accountId, modelId) {
  return `${accountId}${SEP}${modelId}`
}

export function splitModelId(id) {
  const text = String(id ?? '')
  const at = text.indexOf(SEP)
  if (at <= 0) return { accountId: '', modelId: text }
  return { accountId: text.slice(0, at), modelId: text.slice(at + 1) }
}

/** 账号在该模型上的档位：off..top 都可选，默认就是 top。 */
function effortsFor(top) {
  const end = LEVELS.indexOf(top)
  if (end <= 0) return undefined
  const efforts = LEVELS.slice(0, end + 1).map((level) => ({ id: level, name: level }))
  return { efforts, defaultEffort: top }
}

/** 读一条 SSE 响应的字节流，按行（含跨块拼行）产出去掉 `data:` 的负载。 */
async function* sseLines(body) {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true })
    let at
    while ((at = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, at).replace(/\r$/, '')
      buffer = buffer.slice(at + 1)
      if (line.startsWith('data:')) yield line.slice(5).trim()
    }
  }
  buffer += decoder.decode()
  const tail = buffer.trim()
  if (tail.startsWith('data:')) yield tail.slice(5).trim()
}

export class QuotaAdapter {
  /**
   * @param {() => Map<string, {name: string, accounts: Array<object>}>} snapshot - 路由 → 归类
   * @param {(ref: object) => string | undefined} [resolveImage] - 图片附件 → data URL
   */
  constructor(snapshot, resolveImage) {
    this.snapshot = snapshot
    this.resolveImage = resolveImage
  }

  /** 分组标题就是归类名。 */
  providerInfo(provider) {
    const group = this.snapshot().get(provider)
    return { id: provider, name: group?.name ?? provider }
  }

  /** 中转站偶尔抽风，给两次重试；凭据和配额错误不重试。 */
  providerRetryPolicy() {
    return Object.freeze({
      mode: 'normal',
      maxRetries: 2,
      retryableCodes: Object.freeze(['SERVER', 'TIMEOUT', 'TRANSPORT', 'EMPTY_RESPONSE']),
      initialDelayMs: 700,
      maxDelayMs: 8000,
      jitterRatio: 0.2,
    })
  }

  /**
   * 这个路由不声明图片计价（基类默认就是 undefined）。
   *
   * 引擎在压缩上下文、按 token 估算成本时会调它 —— 少这个方法会直接抛
   * `imageRequestPricing is not a function`，把模型切换打断成
   * `MODEL_SWITCH_COMPACTION_FAILED`。必须同步返回、不能有 I/O。
   */
  imageRequestPricing(_provider, _model) {
    return undefined
  }

  /**
   * 我们按原尺寸、原字节把图片发给上游（见 wire.js 的 toChatMessages），
   * 所以这里原样回报归一化后的尺寸即可。
   */
  imageRequestTarget(_provider, _model, image) {
    return {
      width: image?.width,
      height: image?.height,
      maxBytes: image?.bytes,
    }
  }

  /** 一个账号 × 一个模型 = 一个条目，名字是「账号-模型」。 */
  async listModels(provider) {
    const group = this.snapshot().get(provider)
    if (group === undefined) return []
    const out = []
    for (const account of group.accounts) {
      for (const model of account.models) {
        out.push({
          provider,
          id: entryId(account.id, model.id),
          name: `${account.label}-${model.id}`,
          description: `${account.label} · ${account.base}`,
          inputModalities: ['text', 'image'],
        })
      }
    }
    return out
  }

  async resolveModel(provider, model) {
    const found = this.lookup(provider, model)
    const name = found === undefined ? model : `${found.account.label}-${found.model.id}`
    const reasoning = found === undefined ? undefined : effortsFor(found.model.top)
    return {
      provider,
      id: model,
      name,
      inputModalities: ['text', 'image'],
      context: { contextWindow: found?.model.contextWindow ?? DEFAULT_CONTEXT },
      defaultMaxTokens: found?.model.maxTokens ?? DEFAULT_MAX_TOKENS,
      ...(reasoning === undefined ? {} : { reasoning }),
    }
  }

  /** 绑定一次调用的账号快照，配置在流开始后被改也不影响这一轮。 */
  async prepareCall(provider, model) {
    const found = this.lookup(provider, model)
    return {
      model: await this.resolveModel(provider, model),
      stream: (options) => this.stream(options, found),
    }
  }

  stream(options, pinned) {
    const found = pinned ?? this.lookup(options.provider, options.model)
    const controller = new AbortController()
    const onAbort = () => controller.abort(options.signal?.reason)
    if (options.signal?.aborted === true) onAbort()
    else options.signal?.addEventListener('abort', onAbort, { once: true })
    const iterator = this.run(options, found, controller.signal)
    const cleanup = () => options.signal?.removeEventListener('abort', onAbort)
    const step = async (method, value) => {
      try {
        const row = await iterator[method](value)
        if (row.done === true) cleanup()
        return row
      } catch (error) {
        cleanup()
        throw error
      }
    }
    // 原生生成器把 return 排在 pending next 后面，先 abort 才能立刻退出。
    return {
      [Symbol.asyncIterator]() {
        return this
      },
      next: (value) => step('next', value),
      return: (value) => {
        controller.abort()
        cleanup()
        return step('return', value)
      },
      throw: (error) => {
        controller.abort(error)
        cleanup()
        return step('throw', error)
      },
    }
  }

  /** 在当前快照里找「路由 + 条目 id」对应的账号和模型。 */
  lookup(provider, model) {
    const group = this.snapshot().get(provider)
    if (group === undefined) return undefined
    const { accountId, modelId } = splitModelId(model)
    const account = group.accounts.find((a) => a.id === accountId)
    if (account === undefined) return undefined
    const declared = account.models.find((m) => m.id === modelId)
    return {
      account,
      model: {
        id: modelId,
        name: declared?.name ?? modelId,
        top: declared?.top ?? 'max',
        contextWindow: DEFAULT_CONTEXT,
        maxTokens: DEFAULT_MAX_TOKENS,
      },
    }
  }

  async * run(options, found, signal) {
    if (found === undefined) {
      yield {
        type: 'finish',
        reason: { kind: 'error', failure: { message: `这个分组里没有模型 "${options.model}"（先在面板里加账号和模型）`, code: 'UNKNOWN_MODEL' } },
      }
      return
    }
    const { account, model } = found
    const level = typeof options.reasoningEffort === 'string' && LEVELS.includes(options.reasoningEffort)
      ? options.reasoningEffort
      : model.top
    const warnings = []
    const messages = repairToolPairing(options.messages ?? [])
    const body = {
      model: model.id,
      messages: toChatMessages(messages, this.resolveImage, warnings),
      stream: true,
      stream_options: { include_usage: true },
      ...(level === 'off' ? {} : { reasoning_effort: level }),
      ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
      max_tokens: Number.isFinite(options.maxTokens) && options.maxTokens > 0 ? options.maxTokens : model.maxTokens,
    }
    if (typeof options.system === 'string' && options.system !== '') {
      body.messages.unshift({ role: 'system', content: options.system })
    }
    const tools = toToolDefs(options.tools)
    if (tools.length > 0) body.tools = tools
    if (Array.isArray(options.stop) && options.stop.length > 0) body.stop = options.stop

    let response
    try {
      response = await fetch(`${account.base}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'text/event-stream',
          authorization: `Bearer ${account.token}`,
          'user-agent': UA,
        },
        body: JSON.stringify(body),
        signal,
      })
    } catch (error) {
      if (signal.aborted) {
        yield { type: 'finish', reason: { kind: 'aborted', failure: { message: 'request aborted', code: 'ABORTED' } } }
        return
      }
      throw llmFailure(`连不上 ${account.base}：${String(error?.message ?? error)}`.slice(0, 300), 'TRANSPORT')
    }

    if (!response.ok || response.body === null) {
      const detail = await response.text().catch(() => '')
      const message = `${account.label} 的接口返回 HTTP ${response.status}${detail === '' ? '' : `：${detail.slice(0, 200)}`}`
      throw llmFailure(message, codeForStatus(response.status, detail), response.status)
    }

    let summary
    let emitted = false
    const stream = readChatStream(sseLines(response.body))
    const iterator = stream[Symbol.asyncIterator]()
    try {
      while (true) {
        const row = await iterator.next()
        if (row.done === true) {
          summary = row.value
          break
        }
        const chunk = row.value
        if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta'
          || chunk.type === 'tool-call-delta' || chunk.type === 'block-end') {
          emitted = true
        }
        yield chunk
      }
    } catch (error) {
      if (signal.aborted) {
        yield { type: 'finish', reason: { kind: 'aborted', failure: { message: 'request aborted', code: 'ABORTED' } } }
        return
      }
      throw error
    }

    if (summary === undefined) {
      yield { type: 'finish', reason: { kind: 'error', failure: { message: '上游没有返回任何内容', code: 'EMPTY_RESPONSE' } } }
      return
    }
    if (summary.failure !== undefined) {
      const failure = summary.failure
      throw llmFailure(
        failure.message.slice(0, 300),
        codeForStatus(failure.status ?? 502, failure.message),
        failure.status,
      )
    }
    const reason = finishReason(summary.finish)
    // finish 词说「调用工具」但参数解析不出来 = 输出被截断，降级成 max-tokens，
    // 让 harness 丢掉这次调用而不是拿半截 JSON 去执行。
    if (summary.brokenToolCall === true && reason.kind === 'tool-calls') {
      yield { type: 'finish', reason: { kind: 'max-tokens' } }
      return
    }
    if (emitted === false) {
      yield { type: 'finish', reason: { kind: 'error', failure: { message: '上游返回了空回复', code: 'EMPTY_RESPONSE' } } }
      return
    }
    yield { type: 'finish', reason }
  }
}

/**
 * 由账号列表建一份「路由 → 归类」快照。
 * @returns Map，键是路由 id，值是归类名 + 账号（模型条目已按账排序稳定）。
 */
export function buildSnapshot(accounts) {
  const map = new Map()
  for (const group of groupAccounts(accounts)) {
    map.set(group.route, { name: group.name, accounts: group.accounts })
  }
  return map
}

/** 便捷入口：直接从磁盘读一次。 */
export function currentSnapshot() {
  return buildSnapshot(readAccounts())
}

export { mapUsage }
