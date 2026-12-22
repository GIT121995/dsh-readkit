/**
 * Shared DSH model helpers for the readkit in-panel "studio" jobs
 * (Ask AI, in-panel translation, in-panel illustration).
 *
 * Mirrors learning.js so every in-panel model call behaves the same:
 * - reads the DSH llm + agentDefaultModel services per request;
 * - selects the model's lowest declared reasoning effort for structured work;
 * - streams text deltas to an optional listener;
 * - never leaks adapter internals or credentials to the browser.
 */

const DEFAULT_TIMEOUT_MS = 120_000

export class StudioError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message)
    this.name = 'StudioError'
    this.status = status
  }
}

/** Short, user-facing error text. Never includes upstream details. */
export function briefStudioError(error) {
  if (error instanceof StudioError) return error.message
  if (error && typeof error.message === 'string') {
    const text = error.message.trim()
    if (text) return text.slice(0, 400)
  }
  return '服务暂时不可用'
}

/**
 * @param {any} ctx
 * @param {(ctx: any, name: string) => any} getService
 */
export function getLlmStatus(ctx, getService) {
  const llm = getService(ctx, 'llm')
  if (!llm || typeof llm.stream !== 'function') {
    return { available: false, error: '模型服务不可用：DSH 未提供 llm 服务' }
  }
  let selection
  try {
    selection = getService(ctx, 'agentDefaultModel')?.currentSelection?.()
  } catch {
    selection = undefined
  }
  const provider = selection && typeof selection.provider === 'string' ? selection.provider : ''
  const model = selection && typeof selection.model === 'string' ? selection.model : ''
  if (!provider || !model) {
    return { available: false, error: '模型服务不可用：未配置默认模型' }
  }
  return { available: true, llm, provider, model }
}

function normalizeContent(content) {
  if (typeof content === 'string') return [{ type: 'text', text: content }]
  if (Array.isArray(content)) return content
  return [{ type: 'text', text: String(content ?? '') }]
}

/**
 * One streamed model call. Resolves to the accumulated visible text.
 *
 * @param {any} ctx
 * @param {(ctx: any, name: string) => any} getService
 * @param {{
 *   system?: string,
 *   messages?: Array<{ role?: string, content?: unknown }>,
 *   temperature?: number,
 *   maxTokens?: number,
 *   reasoningEffort?: string | null,
 *   signal?: AbortSignal,
 *   timeoutMs?: number,
 *   onDelta?: (text: string) => void,
 * }} options
 * @returns {Promise<string>}
 */
export async function callLlm(ctx, getService, options = {}) {
  const {
    system,
    messages,
    temperature,
    maxTokens,
    reasoningEffort,
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    onDelta,
  } = options
  const status = getLlmStatus(ctx, getService)
  if (!status.available) throw new StudioError(503, status.error)
  const { llm, provider, model } = status
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try { controller.abort() } catch { /* ignore */ }
  }, timeoutMs)
  const forwardAbort = () => {
    try { controller.abort() } catch { /* ignore */ }
  }
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer)
      throw new StudioError(499, '已取消')
    }
    signal.addEventListener('abort', forwardAbort, { once: true })
  }
  const normalizedMessages = (Array.isArray(messages) ? messages : []).map(message => ({
    role: message?.role === 'assistant' ? 'assistant' : 'user',
    content: normalizeContent(message?.content),
  }))
  let text = ''
  let sawDelta = false
  try {
    // For structured rewrites / SVG, use the lowest declared reasoning effort so
    // the visible output budget is not consumed by default high reasoning.
    let effort = reasoningEffort
    if (effort === undefined && typeof llm.resolveModelInfo === 'function') {
      try {
        const info = await llm.resolveModelInfo(provider, model, controller.signal)
        const first = info?.reasoning?.efforts?.[0]?.id
        if (typeof first === 'string' && first) effort = first
      } catch {
        // Metadata is optional; keep the service default when unavailable.
      }
    }
    const stream = llm.stream({
      provider,
      model,
      ...(typeof effort === 'string' && effort ? { reasoningEffort: effort } : {}),
      ...(system === undefined ? {} : { system }),
      messages: normalizedMessages,
      ...(temperature === undefined ? {} : { temperature }),
      ...(maxTokens === undefined ? {} : { maxTokens }),
      signal: controller.signal,
    })
    for await (const chunk of stream) {
      if (!chunk || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta') {
        if (typeof chunk.text === 'string' && chunk.text) {
          text += chunk.text
          sawDelta = true
          if (typeof onDelta === 'function') {
            try { onDelta(chunk.text) } catch { /* listener errors must not abort the model stream */ }
          }
        }
      } else if (chunk.type === 'block-end') {
        // Some adapters only expose the full text at block end.
        if (!sawDelta && chunk.block && chunk.block.type === 'text' && typeof chunk.block.text === 'string') {
          text = chunk.block.text
          if (typeof onDelta === 'function') {
            try { onDelta(chunk.block.text) } catch { /* ignore */ }
          }
        }
      } else if (chunk.type === 'finish') {
        const kind = chunk.reason?.kind
        if (kind === 'error' || kind === 'aborted') {
          throw new StudioError(502, kind === 'aborted' ? '模型请求已中止' : '模型调用失败')
        }
        if (kind === 'max-tokens' && !text.trim()) throw new StudioError(502, '模型输出被截断')
      }
    }
  } catch (error) {
    if (error instanceof StudioError) throw error
    if (signal?.aborted) throw new StudioError(499, '已取消')
    if (timedOut) throw new StudioError(504, '模型响应超时')
    if (controller.signal.aborted) throw new StudioError(504, '模型响应超时')
    throw new StudioError(502, '模型服务调用失败')
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener?.('abort', forwardAbort)
  }
  return text
}
