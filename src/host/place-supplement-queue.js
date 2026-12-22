import { addAbortListener } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'

export function createPlaceSupplementQueue() {
  let tail = Promise.resolve()
  let nextStart = 0
  let cooldown = 0

  return async (lookup, signal, { spacing = 225, waitForCooldown = false } = {}) => {
    signal.throwIfAborted()
    const run = tail.then(async () => {
      signal.throwIfAborted()
      const start = waitForCooldown ? Math.max(nextStart, cooldown) : nextStart
      let delay = start - performance.now()
      while (delay > 0) {
        await wait(Math.ceil(delay), undefined, { signal })
        delay = start - performance.now()
      }
      if (performance.now() < cooldown) throw Object.assign(new Error('rate'), { code: 'rate' })
      nextStart = performance.now() + spacing
      try { return await lookup() }
      catch (error) {
        if (error.status === 429 || error.code === 'rate') cooldown = performance.now() + 1200
        throw error
      }
    })
    tail = run.catch(() => undefined)
    let listener
    const cancelled = new Promise((_, reject) => { listener = addAbortListener(signal, () => reject(signal.reason)) })
    try { return await Promise.race([run, cancelled]) }
    finally { listener[Symbol.dispose]() }
  }
}
