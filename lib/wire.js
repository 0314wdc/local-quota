/**
 * Harness 消息词汇 ⇄ OpenAI Chat Completions 线上形状，以及 SSE → StreamChunk 投影。
 *
 * 只支持 Chat Completions 一种线（OpenAI 兼容中转站常见），所以这里没有
 * Anthropic / Responses 的投影；要加就在 STYLE 上加一个分支。
 *
 * 块索引按到达顺序分配：推理从 0 开始，正文跟在后面，工具调用再接上。harness 用索引
 * 把增量拼成块，索引乱了正文就会串行。
 */
import { randomBytes } from 'node:crypto'

/* ---------- 消息投影 ---------- */

const IMAGE_MEDIA = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/** 把 content 归一成块数组；harness 一定给块，但转发入口可能给裸字符串。 */
function blocksOf(content) {
  if (typeof content === 'string') return content === '' ? [] : [{ type: 'text', text: content }]
  if (!Array.isArray(content)) return []
  return content
    .map((part) => {
      if (typeof part === 'string') return { type: 'text', text: part }
      if (part?.type === 'text' || part?.type === 'input_text' || part?.type === 'output_text') {
        return { type: 'text', text: String(part.text ?? '') }
      }
      return part
    })
    .filter((block) => block !== null && typeof block === 'object')
}

/** 只拼文本块。 */
function textOf(blocks) {
  const parts = []
  for (const block of blocks ?? []) {
    if (block?.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

function isImage(block) {
  return block?.type === 'image' && block.offloaded !== true
}

/** 一个图片块的 data URL；拿不到就 undefined（并记一条告警）。 */
function imageDataUrl(block, resolveImage, warnings) {
  if (!isImage(block)) return undefined
  const url = resolveImage?.(block.attachment) ?? (typeof block.attachment?.url === 'string' ? block.attachment.url : undefined)
  if (url === undefined && warnings !== undefined) warnings.push('image-dropped')
  return url
}

/**
 * 一条消息对应的工具调用 id。
 *
 * 三个来源都认：消息上的 `toolCallId`、`source.callId`，以及内容块里的 `toolCallId`
 * （`toChatMessages` 也读块里的，两边必须一致，否则成对的调用+结果会被当成孤儿丢掉）。
 */
function callIdOf(message) {
  const direct = String(message?.toolCallId ?? message?.source?.callId ?? '')
  if (direct !== '') return direct
  for (const block of blocksOf(message?.content)) {
    const id = String(block?.toolCallId ?? '')
    if (id !== '') return id
  }
  return null
}

/** 一条消息携带的工具结果（V4 的 tool 角色，和更早的 tool-result 块）。 */
function toolResultsOf(message) {
  if (message?.role === 'tool') {
    const id = callIdOf(message)
    return id === null ? [] : [{ callId: id, content: blocksOf(message.content), isError: message.isError === true }]
  }
  const out = []
  for (const block of blocksOf(message?.content)) {
    if (block?.type !== 'tool-result') continue
    const id = String(block.toolCallId ?? message?.source?.callId ?? '')
    if (id === '') continue
    out.push({ callId: id, content: blocksOf(block.content), isError: block.isError === true })
  }
  return out
}

/**
 * 丢掉没人回答的工具调用，以及没有对应调用的回答。
 *
 * 每条支持的线上都要求「调用 → 结果」成对出现，而一次中断（工具没起、用户中止、引擎
 * 崩了）正好会在历史里留下孤零零的一半。回放这种历史是 400，而且那个会话之后每一轮都
 * 400，不只是坏掉的那一轮。
 */
export function repairToolPairing(messages) {
  const list = messages ?? []
  const answered = new Set()
  for (const message of list) {
    for (const result of toolResultsOf(message)) answered.add(result.callId)
  }
  const keptCalls = new Set()
  const out = []
  for (const message of list) {
    const results = toolResultsOf(message)
    if (results.length > 0) {
      if (message.role === 'tool') {
        if (keptCalls.has(results[0].callId)) out.push(message)
        continue
      }
      const kept = new Set(results.filter((result) => keptCalls.has(result.callId)).map((result) => result.callId))
      const blocks = blocksOf(message.content)
      const rest = blocks.filter((block) => block?.type !== 'tool-result'
        || kept.has(String(block.toolCallId ?? message.source?.callId ?? '')))
      if (rest.length === blocks.length) out.push(message)
      else if (rest.length > 0) out.push({ ...message, content: rest })
      continue
    }
    if (message?.role === 'tool') continue
    if (message?.role !== 'assistant') {
      out.push(message)
      continue
    }
    const blocks = blocksOf(message.content)
    const toolBlocks = blocks.filter((block) => block?.type === 'tool-call')
    const calls = toolBlocks.filter((block) => answered.has(String(block.id ?? '')) && String(block.name ?? '') !== '')
    for (const call of calls) keptCalls.add(String(call.id))
    if (calls.length === toolBlocks.length) {
      if (calls.length > 0 || blocks.some((block) => block?.type === 'text' && block.text)) out.push(message)
      continue
    }
    if (calls.length === 0) {
      if (blocks.some((block) => block?.type === 'text' && block.text)) {
        out.push({ ...message, content: blocks.filter((block) => block?.type !== 'tool-call') })
      }
      continue
    }
    out.push({ ...message, content: blocks.filter((block) => block?.type !== 'tool-call' || calls.includes(block)) })
  }
  return out
}

/**
 * 投影成 Chat Completions 的 messages。
 *
 * 助手的推理不回放（网关不认），只回正文和工具调用；工具结果是 `role:'tool'`，
 * 用调用 id 对上号。工具返回的图片只能走文本，所以跟在结果后的 user 轮里发。
 */
export function toChatMessages(messages, resolveImage, warnings) {
  const out = []
  const followUp = []
  const flushFollowUp = () => {
    if (followUp.length > 0) out.push({ role: 'user', content: followUp.splice(0) })
  }
  for (const message of messages ?? []) {
    const results = toolResultsOf(message)
    if (results.length === 0) flushFollowUp()
    let blocks = blocksOf(message.content)
    if (results.length > 0) {
      for (const result of results) {
        const images = []
        for (const block of result.content) {
          const url = imageDataUrl(block, resolveImage, warnings)
          if (url !== undefined) images.push({ type: 'image_url', image_url: { url } })
        }
        const text = textOf(result.content)
        out.push({
          role: 'tool',
          tool_call_id: result.callId,
          content: text || (images.length > 0 ? '(见附图)' : '(无输出)'),
        })
        if (images.length > 0) {
          followUp.push(
            { type: 'text', text: `工具调用 ${result.callId} 的结果是 ${images.length} 张图片，附在下面。` },
            ...images,
          )
        }
      }
      blocks = blocks.filter((block) => block?.type !== 'tool-result')
    }
    switch (message.role) {
      case 'system':
      case 'developer': {
        const text = textOf(blocks)
        if (text) out.push({ role: 'system', content: text })
        break
      }
      case 'user': {
        const parts = []
        for (const block of blocks) {
          if (block?.type === 'text' && block.text) parts.push({ type: 'text', text: block.text })
          else if (block?.type === 'image') {
            const url = imageDataUrl(block, resolveImage, warnings)
            if (url !== undefined) parts.push({ type: 'image_url', image_url: { url } })
          }
        }
        if (parts.length === 0) {
          const fallback = textOf(blocks)
          if (fallback) out.push({ role: 'user', content: fallback })
          break
        }
        if (results.length > 0) followUp.push(...parts)
        else {
          out.push({
            role: 'user',
            content: parts.length === 1 && parts[0].type === 'text' ? parts[0].text : parts,
          })
        }
        break
      }
      case 'assistant': {
        const text = textOf(blocks)
        const calls = []
        for (const block of blocks) {
          if (block?.type !== 'tool-call') continue
          calls.push({
            id: String(block.id ?? ''),
            type: 'function',
            function: {
              name: String(block.name ?? ''),
              arguments: typeof block.arguments === 'string' ? block.arguments : '{}',
            },
          })
        }
        if (!text && calls.length === 0) break
        const entry = { role: 'assistant', content: text || null }
        if (calls.length > 0) entry.tool_calls = calls
        out.push(entry)
        break
      }
      case 'tool':
      default:
        break
    }
  }
  flushFollowUp()
  return out
}

/** harness 的工具声明 → Chat 的 `{type:'function', function:{…}}`。 */
export function toToolDefs(tools) {
  const list = []
  for (const tool of tools ?? []) {
    const source = tool && typeof tool.function === 'object' && tool.function !== null && !Array.isArray(tool.function)
      ? tool.function
      : tool
    const name = String(source?.name ?? '').trim()
    if (name === '') continue
    const parameters = source.parameters && typeof source.parameters === 'object' && !Array.isArray(source.parameters)
      ? source.parameters
      : { type: 'object', properties: {} }
    list.push({
      type: 'function',
      function: {
        name: name.slice(0, 64),
        description: typeof source.description === 'string' ? source.description : '',
        parameters,
      },
    })
  }
  return list
}

/* ---------- 用量 ---------- */

function number(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * 网关 usage → harness 的 TokenUsage。
 *
 * harness 的计数是「互不重叠」的：inputTokens 只算没命中缓存的输入，所以 OpenAI 那个
 * 含缓存的 prompt_tokens 要把命中数减回去。缺字段一律按 0，否则 NaN 会被会话日志拒。
 */
export function mapUsage(usage) {
  if (!usage || typeof usage !== 'object') return undefined
  const prompt = number(usage.prompt_tokens ?? usage.input_tokens)
  const completion = number(usage.completion_tokens ?? usage.output_tokens)
  const cached = number(usage.prompt_tokens_details?.cached_tokens) ?? 0
  const reasoning = number(usage.completion_tokens_details?.reasoning_tokens)
  if (prompt === undefined && completion === undefined) return undefined
  const out = {
    inputTokens: Math.max(0, (prompt ?? 0) - cached),
    outputTokens: completion ?? 0,
    totalTokens: (prompt ?? 0) + (completion ?? 0),
  }
  if (cached > 0) out.cacheReadTokens = cached
  if (reasoning !== undefined && reasoning > 0) out.reasoningTokens = reasoning
  return out
}

/* ---------- 流读取 ---------- */

/** 网关把推理放在哪个字段名下，按这个顺序认（只取第一个非空的，免得算两遍）。 */
const REASONING_FIELDS = ['reasoning_content', 'reasoning', 'reasoning_text', 'thinking']

function reasoningOf(delta) {
  for (const field of REASONING_FIELDS) {
    const value = delta[field]
    if (typeof value === 'string' && value !== '') return value
  }
  if (Array.isArray(delta.reasoning_details)) {
    let text = ''
    for (const part of delta.reasoning_details) if (typeof part?.text === 'string') text += part.text
    if (text !== '') return text
  }
  return undefined
}

/**
 * 增量累积器：把 Chat 的 delta 摊成 harness 的 StreamChunk。
 *
 * 块索引按首次出现分配；`block-end` 交出拼好的块（正文 / 推理 / 工具调用）。
 */
class BlockSink {
  constructor(emit) {
    this.emit = emit
    this.next = 0
    this.open = new Map()
    this.sawReasoning = false
    this.sawText = false
    this.sawToolCall = false
    this.brokenToolCall = false
    this.lastToolKey = undefined
  }

  /** 一个工具增量属于哪个块：优先 `index`，其次 id，再其次延续上一个。 */
  toolKey(call) {
    if (call.index !== undefined && call.index !== null) {
      this.lastToolKey = `c${call.index}`
      return this.lastToolKey
    }
    if (typeof call.id === 'string' && call.id !== '') {
      for (const [key, block] of this.open) {
        if (block.kind === 'tool-call' && block.id === call.id) {
          this.lastToolKey = key
          return key
        }
      }
      this.lastToolKey = `cid:${call.id}`
      return this.lastToolKey
    }
    return this.lastToolKey ?? 'c0'
  }

  slot(key, kind) {
    if (kind === 'tool-call') this.sawToolCall = true
    const existing = this.open.get(key)
    if (existing !== undefined) return existing
    const block = {
      index: this.next++,
      kind,
      text: '',
      args: '',
      id: kind === 'tool-call' ? `call_${randomBytes(10).toString('hex')}` : '',
      name: '',
    }
    this.open.set(key, block)
    this.emit({
      type: 'block-start',
      index: block.index,
      blockType: kind === 'reasoning' ? 'reasoning' : kind === 'tool-call' ? 'tool-call' : 'text',
    })
    return block
  }

  text(key, delta) {
    if (delta === undefined || delta === null || delta === '') return
    this.sawText = true
    const block = this.slot(key, 'text')
    block.text += delta
    this.emit({ type: 'text-delta', index: block.index, text: delta })
  }

  reasoning(key, delta) {
    if (delta === undefined || delta === null || delta === '') return
    this.sawReasoning = true
    const block = this.slot(key, 'reasoning')
    block.text += delta
    this.emit({ type: 'reasoning-delta', index: block.index, text: delta })
  }

  toolStart(key, id, name) {
    const block = this.slot(key, 'tool-call')
    if (id) block.id = id
    if (name) block.name = name
  }

  toolArgs(key, delta) {
    this.sawToolCall = true
    if (!delta) return
    const block = this.slot(key, 'tool-call')
    block.args += delta
    // harness 会用无损 JSON 快照读每个块，own 的 `undefined` 字段会被拒，
    // 所以名字还没到时干脆不带这个键。
    const name = block.name === '' ? {} : { name: block.name }
    this.emit({ type: 'tool-call-delta', index: block.index, id: block.id, ...name, argumentsDelta: delta })
  }

  closeAll() {
    for (const block of this.open.values()) {
      if (block.kind === 'text') {
        if (block.text !== '') this.emit({ type: 'block-end', index: block.index, block: { type: 'text', text: block.text } })
      } else if (block.kind === 'reasoning') {
        if (block.text !== '') this.emit({ type: 'block-end', index: block.index, block: { type: 'reasoning', text: block.text } })
      } else {
        // 参数解析不出来 = 这调用执行不了；名字没学到也一样。这两种都降级成 max-tokens，
        // 让 harness 丢掉这次调用，而不是拿一个空名字去执行得到 `unknown tool ""`。
        try {
          JSON.parse(block.args === '' ? '{}' : block.args)
        } catch {
          this.brokenToolCall = true
        }
        if (block.name === '') this.brokenToolCall = true
        this.emit({
          type: 'block-end',
          index: block.index,
          block: {
            type: 'tool-call',
            id: block.id,
            name: block.name,
            arguments: block.args === '' ? '{}' : block.args,
          },
        })
      }
    }
    this.open.clear()
  }
}

/** 网关 finish 词 → harness 的 finish reason。 */
export function finishReason(token) {
  if (token === 'tool_calls' || token === 'function_call') return { kind: 'tool-calls' }
  if (token === 'length' || token === 'max_tokens') return { kind: 'max-tokens' }
  return { kind: 'stop' }
}

/**
 * 读一条 Chat Completions 的 SSE 流，边读边产出 StreamChunk。
 *
 * 这里**不**产出 `finish`：末尾那个块由调用方决定（它才知道要不要重试、要不要
 * 降级成 max-tokens），而 harness 要求 usage 一定排在 finish 之前。
 *
 * @param {AsyncIterable<string>} lines - 已经拆好行的 `data:` 负载
 * @returns 收尾汇总：用量、finish 词、以及这次流里出现过什么
 */
export async function* readChatStream(lines) {
  const outbox = []
  const sink = new BlockSink((chunk) => outbox.push(chunk))
  const state = { usage: undefined, finish: undefined, sawFinish: false, sawUsage: false, failure: undefined }
  const drain = function* () {
    while (outbox.length > 0) yield outbox.shift()
  }
  for await (const raw of lines) {
    if (typeof raw !== 'string') continue
    const text = raw.trim().replace(/^data:\s*/i, '').trim()
    if (text === '' || text.startsWith(':') || !text.includes('{')) continue
    // `[DONE]` 之类的哨兵没有 JSON，解析失败直接跳过。
    let payload
    try {
      payload = JSON.parse(text)
    } catch {
      continue
    }
    if (payload === null || typeof payload !== 'object') continue
    if (payload.error) {
      const detail = payload.error
      state.failure = {
        message: typeof detail.message === 'string' && detail.message !== '' ? detail.message : 'upstream error',
        code: typeof detail.code === 'string' ? detail.code : 'SERVER',
        status: Number.isInteger(detail.status) ? detail.status : undefined,
      }
      break
    }
    if (payload.usage) {
      const mapped = mapUsage(payload.usage)
      if (mapped !== undefined) {
        state.usage = mapped
        state.sawUsage = true
        outbox.push({ type: 'usage', usage: mapped })
      }
    }
    for (const choice of payload.choices ?? []) {
      const delta = choice.delta ?? {}
      const reasoning = reasoningOf(delta)
      if (reasoning !== undefined) sink.reasoning('r', reasoning)
      if (typeof delta.content === 'string') sink.text('t', delta.content)
      for (const call of delta.tool_calls ?? []) {
        const key = sink.toolKey(call)
        const name = call.function?.name
        if (typeof name === 'string' && name !== '') sink.toolStart(key, call.id ?? '', name)
        else if (call.id) sink.toolStart(key, call.id, '')
        if (call.function?.arguments) sink.toolArgs(key, call.function.arguments)
      }
      if (choice.finish_reason) {
        state.finish = choice.finish_reason
        state.sawFinish = true
      }
    }
    yield* drain()
  }
  sink.closeAll()
  yield* drain()
  return {
    usage: state.usage,
    sawUsage: state.sawUsage,
    finish: state.finish,
    sawFinish: state.sawFinish,
    sawReasoning: sink.sawReasoning,
    sawText: sink.sawText,
    sawToolCall: sink.sawToolCall,
    brokenToolCall: sink.brokenToolCall,
    failure: state.failure,
  }
}

export { IMAGE_MEDIA }
