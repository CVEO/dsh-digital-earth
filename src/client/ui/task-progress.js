/**
 * ui/task-progress.js — the panel's single long-task progress surface.
 *
 * Audit 2026-12-06 P0-5: an Agent extraction can run for minutes while the panel
 * shows nothing at all. The Agent path goes through the scene command bridge,
 * which deliberately holds no React state and has no React hosts, so this module
 * is framework-free: it owns a coalescing view model plus a plain-DOM host that
 * mounts itself inside the panel root (`.mv-root`, where every `--mv-*` token and
 * the global reduced-motion block live). Styles live in ui/task-progress-css.js.
 *
 * Usage from a scene command:
 *   const progress = mountTaskProgress({ t, titleKey: 'tool.action.extract', onCancel })
 *   progress?.update(progressPatch(event))   // any number of times, coalesced
 *   progress?.finish({ found })              // then progress?.dispose()
 *
 * The throttle guarantees at most ~8 paints/second no matter how chatty the
 * producer is; cancel is a real user action (the caller aborts an AbortSignal),
 * never a silent timeout.
 */

export const TASK_PROGRESS_THROTTLE_MS = 120

/** Build the ARIA/text view of one progress snapshot. Pure, safe without DOM. */
export function taskProgressView(t, state = {}, nowMs = 0) {
  const translate = typeof t === 'function' ? t : (key) => key
  const done = Math.max(0, Math.floor(Number(state.done) || 0))
  const total = Math.max(0, Math.floor(Number(state.total) || 0))
  const found = Math.max(0, Math.floor(Number(state.found) || 0))
  const startedAt = Number(state.startedAt) || 0
  const finishedAt = Number(state.finishedAt) || 0
  const at = Number(nowMs) || 0
  const endAt = finishedAt > 0 ? finishedAt : at
  const elapsedSec = startedAt > 0 && endAt > startedAt ? Math.max(0, Math.round((endAt - startedAt) / 1000)) : 0
  const cancelled = state.cancelled === true || state.cancelRequested === true
  const stopped = finishedAt > 0 || cancelled
  let stageText = ''
  if (cancelled) stageText = translate('parse.cancelled')
  else if (state.stage === 'starting') stageText = translate('parse.phaseCapturing')
  else if (state.stage === 'done') stageText = translate('parse.reportComplete', { n: found })
  else if (state.stage === 'segmenting' && total > 0) stageText = translate('parse.phaseSegmenting', { done: Math.min(done, total), total })
  else stageText = translate('parse.phaseWorking')
  const meta = []
  if (found > 0) meta.push(translate('parse.progressFound', { n: found }))
  if (elapsedSec > 0) meta.push(translate('parse.progressElapsed', { s: elapsedSec }))
  const metaText = meta.join(' · ')
  // A run that is still going never shows 100%: the bar must not claim completion
  // before the command actually returns.
  const percent = total > 0 ? Math.max(0, Math.min(stopped ? 100 : 99, Math.round((done / total) * 100))) : null
  const indeterminate = percent === null
  const ariaValueText = metaText ? `${stageText} · ${metaText}` : stageText
  return {
    title: typeof state.title === 'string' ? state.title : '',
    stageText,
    metaText,
    percent,
    indeterminate,
    ariaValueNow: indeterminate ? null : percent,
    ariaValueMin: 0,
    ariaValueMax: 100,
    ariaValueText,
    elapsedSec,
    cancelled,
    running: !stopped,
    cancelLabel: translate('parse.stop'),
    cancelHint: translate('parse.stopHint'),
  }
}

/**
 * Coalescing view model: producers may call `patch()` on every window event; the
 * model repaints on the leading edge and then at most once per throttle window.
 * `now`/`setTimer`/`clearTimer` are injectable so the throttle is testable
 * without real timers.
 */
export function createTaskProgressModel(options = {}) {
  const throttleMs = Number.isFinite(options.throttleMs) ? Math.max(0, Number(options.throttleMs)) : TASK_PROGRESS_THROTTLE_MS
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const setTimer = typeof options.setTimer === 'function' ? options.setTimer : (fn, ms) => setTimeout(fn, ms)
  const clearTimer = typeof options.clearTimer === 'function' ? options.clearTimer : (id) => clearTimeout(id)
  const listeners = new Set()
  const state = {
    title: '',
    stage: 'starting',
    done: 0,
    total: 0,
    found: 0,
    startedAt: now(),
    finishedAt: 0,
    cancelled: false,
    cancelRequested: false,
  }
  let timer = null
  let paintedAt = Number.NEGATIVE_INFINITY
  let dirty = false
  let disposed = false

  const snapshot = () => ({ ...state })
  const emit = () => {
    dirty = false
    paintedAt = now()
    for (const listener of [...listeners]) {
      try { listener(snapshot()) } catch { /* a broken listener must not break the run */ }
    }
  }
  const schedule = () => {
    if (disposed) return
    if (timer !== null) { dirty = true; return }
    const elapsed = now() - paintedAt
    if (!(elapsed < throttleMs)) { emit(); return }
    dirty = true
    timer = setTimer(() => {
      timer = null
      if (dirty && !disposed) emit()
    }, throttleMs - elapsed)
  }
  const flush = () => {
    if (timer !== null) { clearTimer(timer); timer = null }
    if (dirty && !disposed) emit()
  }

  return {
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {}
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    getState: snapshot,
    patch(next = {}) {
      if (disposed || !next || typeof next !== 'object') return
      if (typeof next.title === 'string') state.title = next.title
      if (typeof next.stage === 'string') state.stage = next.stage
      // Counters never regress: subdivision can add windows and a retried window
      // reports its old `done` again; a shrinking bar would read as a restart.
      if (Number.isFinite(next.done)) state.done = Math.max(state.done, Math.max(0, Math.floor(next.done)))
      if (Number.isFinite(next.total)) state.total = Math.max(state.total, Math.max(0, Math.floor(next.total)))
      if (Number.isFinite(next.found)) state.found = Math.max(state.found, Math.max(0, Math.floor(next.found)))
      if (next.cancelled === true) state.cancelled = true
      if (next.cancelRequested === true) state.cancelRequested = true
      schedule()
    },
    /** Elapsed-time tick; repaints only when the throttle window allows it. */
    refresh() {
      if (disposed) return
      dirty = true
      schedule()
    },
    cancel() {
      if (disposed) return
      state.cancelled = true
      state.cancelRequested = true
      dirty = true
      flush()
    },
    finish(next = {}) {
      if (disposed) return
      if (Number.isFinite(next.found)) state.found = Math.max(state.found, Math.max(0, Math.floor(next.found)))
      state.finishedAt = now()
      state.stage = typeof next.stage === 'string' ? next.stage : (state.cancelled || state.cancelRequested ? 'cancelled' : 'done')
      dirty = true
      flush()
    },
    dispose() {
      disposed = true
      listeners.clear()
      if (timer !== null) { clearTimer(timer); timer = null }
    },
  }
}

/** Map one `segmentInstances` progress event onto a model patch. */
export function progressPatch(event) {
  const patch = {}
  if (!event || typeof event !== 'object') return patch
  if (Number.isFinite(event.done)) patch.done = event.done
  if (Number.isFinite(event.total)) patch.total = event.total
  if (Number.isFinite(event.found)) patch.found = event.found
  if (patch.done !== undefined || patch.total !== undefined || patch.found !== undefined) patch.stage = 'segmenting'
  return patch
}

function resolveMountHost(doc) {
  const root = typeof doc.querySelector === 'function' ? doc.querySelector('.mv-root') : null
  return root || doc.body || null
}

/**
 * Mount the overlay. Returns null when there is no DOM (Node tests, SSR-ish
 * hosts) so callers can fire-and-forget with `progress?.update(...)`.
 */
export function mountTaskProgress(options = {}) {
  const doc = options.doc ?? (typeof document === 'undefined' ? null : document)
  if (!doc || typeof doc.createElement !== 'function') return null
  const t = typeof options.t === 'function' ? options.t : (key) => key
  const host = resolveMountHost(doc)
  if (!host || typeof host.appendChild !== 'function') return null
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const model = createTaskProgressModel(options)
  const titleText = typeof options.title === 'string' ? options.title : t(options.titleKey ?? '')

  model.patch({ title: titleText, stage: 'starting' })

  const root = doc.createElement('div')
  root.className = 'mv-task-progress'
  root.setAttribute('data-mv-task-progress', '')
  root.setAttribute('role', 'group')
  root.setAttribute('aria-busy', 'true')
  const head = doc.createElement('div')
  head.className = 'mv-task-progress-head'
  const title = doc.createElement('span')
  title.className = 'mv-task-progress-title'
  const cancel = doc.createElement('button')
  cancel.className = 'mv-task-progress-cancel'
  cancel.setAttribute('type', 'button')
  const stage = doc.createElement('div')
  stage.className = 'mv-task-progress-stage'
  stage.setAttribute('aria-live', 'polite')
  stage.setAttribute('aria-atomic', 'true')
  const track = doc.createElement('div')
  track.className = 'mv-task-progress-track'
  track.setAttribute('role', 'progressbar')
  track.setAttribute('aria-valuemin', '0')
  track.setAttribute('aria-valuemax', '100')
  const bar = doc.createElement('div')
  bar.className = 'mv-task-progress-bar'
  const meta = doc.createElement('div')
  meta.className = 'mv-task-progress-meta'
  track.appendChild(bar)
  head.appendChild(title)
  head.appendChild(cancel)
  root.appendChild(head)
  root.appendChild(stage)
  root.appendChild(track)
  root.appendChild(meta)
  host.appendChild(root)

  let fired = false
  const onCancel = (event) => {
    if (fired) return
    fired = true
    if (event && typeof event.preventDefault === 'function') event.preventDefault()
    model.cancel()
    if (typeof options.onCancel === 'function') {
      try { options.onCancel() } catch { /* the caller's abort must not break the UI */ }
    }
  }
  cancel.addEventListener('click', onCancel)

  let finished = false
  const render = () => {
    const view = taskProgressView(t, model.getState(), now())
    finished = !view.running
    title.textContent = view.title
    cancel.textContent = view.cancelLabel
    cancel.setAttribute('title', view.cancelHint)
    cancel.setAttribute('aria-label', view.cancelHint)
    cancel.disabled = !view.running
    stage.textContent = view.stageText
    if (view.metaText) meta.removeAttribute('hidden')
    else meta.setAttribute('hidden', '')
    meta.textContent = view.metaText
    root.setAttribute('aria-busy', view.running ? 'true' : 'false')
    track.setAttribute('aria-valuetext', view.ariaValueText)
    if (view.indeterminate) {
      track.removeAttribute('aria-valuenow')
      bar.className = 'mv-task-progress-bar is-indet'
      bar.style.setProperty('width', '')
    } else {
      track.setAttribute('aria-valuenow', String(view.ariaValueNow))
      bar.className = 'mv-task-progress-bar'
      bar.style.setProperty('width', `${view.percent}%`)
    }
  }
  model.subscribe(render)
  render()

  const tickerMs = Number.isFinite(options.tickerMs) ? Number(options.tickerMs) : 1000
  const setIntervalImpl = typeof options.setInterval === 'function' ? options.setInterval : (typeof setInterval === 'function' ? setInterval : null)
  const clearIntervalImpl = typeof options.clearInterval === 'function' ? options.clearInterval : (typeof clearInterval === 'function' ? clearInterval : null)
  let ticker = null
  if (setIntervalImpl && clearIntervalImpl && tickerMs > 0) {
    ticker = setIntervalImpl(() => { if (!finished) model.refresh() }, tickerMs)
  }

  const handle = {
    model,
    element: root,
    update(next) { model.patch(next) },
    finish(next) { model.finish(next) },
    cancel() { onCancel() },
    dispose() {
      if (ticker !== null && clearIntervalImpl) { clearIntervalImpl(ticker); ticker = null }
      cancel.removeEventListener('click', onCancel)
      model.dispose()
      if (typeof root.remove === 'function') root.remove()
      else if (root.parentNode && typeof root.parentNode.removeChild === 'function') root.parentNode.removeChild(root)
    },
  }
  return handle
}
