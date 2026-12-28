// Preloaded only in the disposable --cadence child. Leave every other timer untouched.
const interval = globalThis.setInterval
const polls = globalThis[Symbol.for('readkit.test.polls')] = []
globalThis.setInterval = function (fn, ms, ...args) {
  if (fn?.name !== 'pollWatches' || !new Error().stack.includes('dsh-client-hmr')) {
    return interval(fn, ms, ...args)
  }
  return interval(function (...params) {
    const start = performance.now()
    try { return Reflect.apply(fn, this, params) }
    finally {
      if (polls.length < 1024) polls.push([start, performance.now()])
    }
  }, Number(process.env.READKIT_TEST_POLL_MS) || ms, ...args)
}
