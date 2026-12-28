// Generated from src/model-tasks.ts by npm run build
// One FIFO per DSH plugin context. The adapter owns its slot until it settles,
// even when a cancelled caller has already stopped waiting for it.
type Queue = { active: number, waiting: Set<() => void> }
const models = { queues: new WeakMap<object, Queue>(), limit: 3, backlog: 24, awaitActive: false }
const pdfs = { queues: new WeakMap<object, Queue>(), limit: 1, backlog: 4, awaitActive: true }

export class QueueFull extends Error {}

export function scheduleModel<T>(ctx: object, signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  return schedule(models, ctx, signal, run)
}

// An import owns its upload until the adapter settles. Only queued work
// can be rejected immediately without racing upload cleanup.
export function schedulePdf<T>(ctx: object, signal: AbortSignal, run: () => Promise<T>) {
  return schedule(pdfs, ctx, signal, run)
}

function schedule<T>(pool: typeof models, ctx: object, signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  const { queues, limit, backlog, awaitActive } = pool
  const queue = queues.get(ctx) ?? { active: 0, waiting: new Set<() => void>() }
  queues.set(ctx, queue)
  return new Promise((resolve, reject: (reason: unknown) => void) => {
    signal.throwIfAborted()
    function stop() {
      queue.waiting.delete(start)
      reject(signal.reason)
    }
    function start() {
      queue.waiting.delete(start)
      if (awaitActive) signal.removeEventListener('abort', stop)
      queue.active++
      Promise.resolve().then(() => {
        signal.throwIfAborted()
        return run()
      }).then(resolve, reject).finally(() => {
        signal.removeEventListener('abort', stop)
        queue.active--
        queue.waiting.values().next().value?.()
      })
    }
    if (queue.waiting.size >= backlog) throw new QueueFull()
    signal.addEventListener('abort', stop, { once: true })
    if (queue.active < limit) start()
    else queue.waiting.add(start)
  })
}

type Shared<T> = { controller: AbortController, result: Promise<T>, listeners: number }

// Identical requests share generation and the cache write. One disconnected
// browser must never cancel another browser's copy of the same request.
export class SharedWork<T> {
  private tasks = new Map<string, Shared<T>>()

  async join(key: string, signal: AbortSignal, run: (signal: AbortSignal) => Promise<T>) {
    signal.throwIfAborted()
    let current = this.tasks.get(key)
    if (!current) {
      const controller = new AbortController()
      const result = Promise.resolve().then(() => {
        controller.signal.throwIfAborted()
        return run(controller.signal)
      })
      current = { controller, result, listeners: 0 }
      this.tasks.set(key, current)
    }
    const job = current
    job.listeners++
    let stop!: () => void
    const cancelled = new Promise<never>((_, reject: (reason: unknown) => void) => { stop = () => reject(signal.reason) })
    signal.addEventListener('abort', stop, { once: true })
    return Promise.race([job.result, cancelled]).finally(() => {
      signal.removeEventListener('abort', stop)
      if (--job.listeners === 0) {
        this.tasks.delete(key)
        job.controller.abort()
      }
    })
  }
}
