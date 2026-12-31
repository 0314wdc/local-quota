/**
 * 问供应商要模型列表。
 *
 * 只发一个廉价的 `GET {base}/models`（不带 tools、不烧 Token），认三种返回形状：
 * `{ data: [...] }`（OpenAI 系）、`{ models: [...] }`（部分网关）、裸数组。
 * 元素可以是字符串，也可以是 `{ id }` / `{ name }` / `{ model }`。
 *
 * 这里只负责「把 id 抓出来」；能不能列、列不列全是供应商的事，失败就抛错由调用方提示。
 */
const TIMEOUT_MS = 20_000
const UA = 'dsh-quota-plugin/1.0'
const MAX_MODELS = 500

/** 从各种形状里挖出模型 id。 */
function idsOf(payload) {
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.models)
        ? payload.models
        : []
  const out = []
  const seen = new Set()
  for (const item of list) {
    let id = ''
    if (typeof item === 'string') id = item
    else if (item !== null && typeof item === 'object') {
      id = String(item.id ?? item.model ?? item.name ?? item.slug ?? '')
    }
    id = id.trim()
    if (id === '' || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= MAX_MODELS) break
  }
  return out
}

/**
 * @param {string} base - 已经 trimBase 过的接口地址
 * @param {string} token - Bearer Token
 * @param {AbortSignal} [signal] - 外部取消
 * @returns {Promise<string[]>} 模型 id 列表（已去重）
 */
export async function fetchModelIds(base, token, signal) {
  if (String(token ?? '').trim() === '') throw new Error('先填 API Token')
  const deadline = AbortSignal.timeout(TIMEOUT_MS)
  const combined = signal === undefined ? deadline : AbortSignal.any([signal, deadline])
  let response
  try {
    response = await fetch(`${base}/models`, {
      headers: {
        authorization: `Bearer ${String(token).trim()}`,
        accept: 'application/json',
        'user-agent': UA,
      },
      signal: combined,
    })
  } catch (error) {
    if (combined.aborted === true) throw new Error('请求超时或被取消')
    throw new Error(`连不上 ${base}`)
  }
  if (response.status === 401 || response.status === 403) throw new Error('Token 被拒绝')
  if (!response.ok) throw new Error(`接口返回 HTTP ${response.status}`)
  let payload
  try {
    payload = await response.json()
  } catch {
    throw new Error('返回的不是 JSON')
  }
  const ids = idsOf(payload)
  if (ids.length === 0) throw new Error('这个接口没有列出模型')
  return ids
}
