// Development-only timing probe installed in an isolated DSH test profile.
import { AsyncLocalStorage } from 'node:async_hooks'
import { performance } from 'node:perf_hooks'

// Only the temporary --cadence installation enables this clock. Keep a bounded
// list of late ticks, including periods with no incoming requests.
let gaps, lastTick
export function watchCadence() {
  gaps = []
  lastTick = performance.now()
  setInterval(() => {
    const now = performance.now()
    if (now - lastTick >= 20 && gaps.length < 512) gaps.push([lastTick, now])
    lastTick = now
  }, 5).unref()
}

const active = new AsyncLocalStorage()
export async function io(run) {
  const state = active.getStore()
  if (!state) return run()
  if (!state.depth++) state.start = performance.now()
  try {
    return await run()
  } finally {
    if (!--state.depth) state.io += performance.now() - state.start
  }
}

export function trace(route) {
  return async request => {
    const state = { depth: 0, io: 0 }
    const start = performance.now()
    const loop = performance.eventLoopUtilization()
    const tick = setImmediate(() => { state.lag = performance.now() - start })
    const path = gaps && new URL(request.url).pathname
    const response = path === '/readkit/api/__empty'
      ? Response.json({})
      : path === '/readkit/api/__ticks'
        ? Response.json({ gaps: gaps.splice(0), polls: globalThis[Symbol.for('readkit.test.polls')].splice(0), at: performance.now() })
        : await active.run(state, route, request)
    clearImmediate(tick)
    const host = performance.now() - start
    const { active: busy } = performance.eventLoopUtilization(loop)
    response.headers.set('X-Readkit-Probe', JSON.stringify({
      ...(gaps && { start }), host, io: state.io, other: host - state.io, busy, lag: state.lag ?? 0,
    }))
    return response
  }
}
