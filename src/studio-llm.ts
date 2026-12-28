/**
 * Shared DSH model helpers for the readkit in-panel "studio" jobs
 * (Ask AI, in-panel translation, in-panel illustration).
 *
 * Used by learning.js so every in-panel model call behaves the same:
 * - reads the DSH llm + agentDefaultModel services per request;
 * - selects the model's lowest declared reasoning effort for structured work;
 * - streams text deltas to an optional listener;
 * - never leaks adapter internals or credentials to the browser.
 */

import { scheduleModel, QueueFull } from './model-tasks.js'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

const DEFAULT_TIMEOUT_MS = 120_000

export class StudioError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'StudioError'
  }
}

/** Short, user-facing error text. Never includes upstream details. */
export function briefStudioError(error: unknown) {
  if (error instanceof StudioError) return error.message
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    const text = error.message.trim()
    if (text) return text.slice(0, 400)
  }
  return '服务暂时不可用'
}

type Options = {
  system?: string
  messages?: { role?: string, content?: unknown }[]
  temperature?: number
  maxTokens?: number
  reasoningEffort?: string | null
  signal?: AbortSignal
  timeoutMs?: number
  onDelta?: (text: string) => void
}
type Chunk = {
  type: string
  text?: unknown
  block?: { type: string, text?: unknown }
  reason?: { kind?: string }
}
type Request = Pick<Options, 'system' | 'temperature' | 'maxTokens' | 'reasoningEffort'> & {
  provider: string
  model: string
  messages: { role: string, content: unknown[] }[]
  signal: AbortSignal
}
interface ModelService {
  stream(request: Request): AsyncIterable<Chunk>
  resolveModelInfo?(provider: string, model: string, signal: AbortSignal):
    Promise<{ reasoning?: { efforts?: { id: string }[] } }>
}
export type Services = {
  llm: ModelService
  agentDefaultModel: { currentSelection?(): { provider?: string, model?: string } | undefined }
}
export type ServiceLookup = <K extends keyof Services>(ctx: object, name: K) => Services[K] | undefined
type Status = { available: false, error: string }
  | { available: true, llm: ModelService, provider: string, model: string }

export function getLlmStatus(ctx: object, getService: ServiceLookup): Status {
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

function normalizeContent(content: unknown): unknown[] {
  if (typeof content === 'string') return [{ type: 'text', text: content }]
  if (Array.isArray(content)) return content
  return [{ type: 'text', text: String(content ?? '') }]
}

// Resolve to visible text, even when the adapter only returns a final block.
export async function callLlm(ctx: object, getService: ServiceLookup, options: Options = {}) {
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
  const timer = setTimeout(() => {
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
  try {
    return await scheduleModel(ctx, controller.signal, async () => {
      const normalizedMessages = (Array.isArray(messages) ? messages : []).map(message => ({
        role: message?.role === 'assistant' ? 'assistant' : 'user',
        content: normalizeContent(message?.content),
      }))
      let text = ''
      let sawDelta = false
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
      controller.signal.throwIfAborted()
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
        controller.signal.throwIfAborted()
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
          if (kind === 'max-tokens' && (!text.trim() || !onDelta)) throw new StudioError(502, '模型输出被截断')
        }
      }
      return text
    })
  } catch (error) {
    if (error instanceof QueueFull) throw new StudioError(503, '模型任务队列已满，请稍后重试')
    if (error instanceof StudioError) throw error
    if (signal?.aborted) throw new StudioError(499, '已取消')
    if (controller.signal.aborted) throw new StudioError(504, '模型响应超时')
    throw new StudioError(502, '模型服务调用失败')
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener?.('abort', forwardAbort)
  }
}
