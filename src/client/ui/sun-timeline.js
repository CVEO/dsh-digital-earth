/**
 * ui/sun-timeline.js — the sun-time control that lives in the layer card's
 * "三维" tab. Scope: date + time slider + time-zone mode + sun readout + shadows.
 * No sun-path dome, no third-party solar library, no tool-contract change.
 *
 * Time semantics are explicit. The slider is a wall-clock time in the SELECTED
 * zone:
 *   - 画面地方时 (default): mean solar time derived from the current scene/layer
 *     longitude, so a French dataset behaves like French local time without
 *     guessing a political IANA zone (and before any layer loads it falls back to
 *     the browser zone);
 *   - 浏览器本地: the browser's IANA zone;
 *   - UTC.
 * The absolute instant is then handed to Cesium, so the sun position always
 * belongs to the instant the user reads on screen.
 */
import React from 'react'

import {
  createSunTimeline,
  sunClockLabel,
  sunDataOffsetMinutes,
  sunDateAtOffset,
  sunLocalDate,
  sunTimezone,
  sunTodayInput,
  utcOffsetLabelFromMinutes,
} from '../scene/sun-timeline.js'

const h = React.createElement

const ZONE_MODES = ['scene', 'browser', 'utc']
const PLAYBACK_SPEEDS = [15, 60, 180] // simulated minutes per real second
const SUN_MINUTES_PER_DAY = 1440

// C4 (audit 2026-12-06): the sweep re-created the SunLight, re-wrote every
// tileset's shadow mode and recomputed the sun angles on EVERY animation frame —
// 60 heavy scene writes per second at the fastest speed, and it kept animating a
// document nobody could see. Scene writes are now rate-limited to
// SUN_SCENE_STEP_MS and skipped unless the simulated clock actually advanced,
// the readout sync is decoupled from the scene cadence, and a hidden document
// stops the loop entirely (the exact clock lives in a ref, so it resumes where it
// left off instead of jumping).
export const SUN_SCENE_STEP_MS = 80
export const SUN_MIN_ADVANCE_MINUTES = 0.2
export const SUN_UI_SYNC_MS = 200

/** Advance the simulated clock by one frame, wrapping at midnight. */
export function advanceSunClock(current, dtSeconds, speed) {
  const base = Number.isFinite(current) ? current : 0
  const step = Math.max(0, Number.isFinite(dtSeconds) ? dtSeconds : 0) * Math.max(0, Number.isFinite(speed) ? speed : 0)
  const next = (base + step) % SUN_MINUTES_PER_DAY
  return next < 0 ? next + SUN_MINUTES_PER_DAY : next
}

/** One frame may touch the scene only when it is due AND the clock really moved. */
export function shouldApplySunStep({ now, lastSceneMs, advancedMinutes }) {
  const last = Number.isFinite(lastSceneMs) ? lastSceneMs : Number.NEGATIVE_INFINITY
  const at = Number.isFinite(now) ? now : 0
  if (at - last < SUN_SCENE_STEP_MS) return false
  return (Number.isFinite(advancedMinutes) ? advancedMinutes : 0) >= SUN_MIN_ADVANCE_MINUTES
}

/** `document.hidden`, declared before paint and kept in sync; safe without a DOM. */
function useDocumentHidden() {
  const [hidden, setHidden] = React.useState(false)
  React.useEffect(() => {
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined
    const sync = () => setHidden(document.visibilityState === 'hidden')
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [])
  return hidden
}

/** Read one t() key without letting a missing key break the whole card. */
function translate(t, key, vars) {
  try {
    const text = vars === undefined ? t(key) : t(key, vars)
    return typeof text === 'string' ? text : ''
  } catch {
    return ''
  }
}

export function SunTimeline({ t, getCesium, getViewer, getLayers, onBeforeEnable, active }) {
  const [enabled, setEnabled] = React.useState(false)
  const [zoneMode, setZoneMode] = React.useState('scene')
  const [day, setDay] = React.useState(sunTodayInput)
  const [minutes, setMinutes] = React.useState(10 * 60)
  const [shadows, setShadows] = React.useState(true)
  const [effects, setEffects] = React.useState(true)
  const [playing, setPlaying] = React.useState(false)
  const [speed, setSpeed] = React.useState(60)
  const [readout, setReadout] = React.useState(null)
  const [failed, setFailed] = React.useState(null)
  const sunRef = React.useRef(null)
  const exactMinutesRef = React.useRef(10 * 60)
  const hidden = useDocumentHidden()
  // The layer list changes as data loads; keep the latest getter without
  // recreating the scene controller (which would lose its restore snapshot).
  const layersRef = React.useRef(getLayers)
  layersRef.current = getLayers
  if (!sunRef.current) {
    sunRef.current = createSunTimeline({ getCesium, getViewer, getLayers: () => layersRef.current?.() })
  }

  // Offset of the selected wall-clock zone from UTC, in minutes.
  const offsetFor = (mode, dayValue, minuteValue) => {
    if (mode === 'utc') return 0
    const browserOffset = -sunLocalDate(dayValue, minuteValue).getTimezoneOffset()
    if (mode === 'browser') return browserOffset
    const sceneOffset = sunDataOffsetMinutes(sunRef.current?.sceneLongitude?.() ?? null)
    return sceneOffset ?? browserOffset
  }
  const offsetMinutes = offsetFor(zoneMode, day, minutes)
  const offsetLabel = utcOffsetLabelFromMinutes(offsetMinutes)
  const sceneLon = sunRef.current?.sceneLongitude?.() ?? null
  const sceneOffset = sunDataOffsetMinutes(sceneLon)
  // "scene" degrades to browser local before any layer/camera fixes a longitude.
  const effectiveMode = zoneMode === 'scene' && sceneOffset === null ? 'browser' : zoneMode
  const browserZone = sunTimezone(sunLocalDate(day, minutes)).timezone
  const zoneLabel =
    effectiveMode === 'scene'
      ? translate(t, 'sun.zone.sceneLabel', { lon: (sceneLon ?? 0).toFixed(2), offset: offsetLabel })
      : effectiveMode === 'utc'
        ? `UTC${offsetLabel}`
        : translate(t, 'sun.zone.browserLabel', { zone: browserZone, offset: offsetLabel })
  const dateFor = (dayValue, minuteValue, mode) => sunDateAtOffset(dayValue, minuteValue, offsetFor(mode, dayValue, minuteValue))

  const apply = (nextDay, nextMinutes, nextShadows, mode = zoneMode, nextEffects = effects) => {
    const instant = dateFor(nextDay, nextMinutes, mode)
    const ok = sunRef.current.apply(instant, { shadows: nextShadows, effects: nextEffects })
    if (!ok) {
      setReadout(null)
      setFailed(sunRef.current.getError() || '')
      return false
    }
    setFailed(null)
    setReadout(sunRef.current.readout(instant))
    return true
  }

  const toggle = (next) => {
    if (next) {
      onBeforeEnable?.()
      exactMinutesRef.current = minutes
      setEnabled(true)
      apply(day, minutes, shadows, zoneMode, effects)
    } else {
      setPlaying(false)
      sunRef.current.restore()
      setEnabled(false)
      setReadout(null)
      setFailed(null)
    }
  }

  const changeDay = (next) => {
    setDay(next)
    if (enabled) apply(next, exactMinutesRef.current, shadows, zoneMode, effects)
  }

  const changeMinutes = (next) => {
    exactMinutesRef.current = next
    setMinutes(next)
    if (enabled) apply(day, next, shadows, zoneMode, effects)
  }

  const changeShadows = (next) => {
    setShadows(next)
    if (enabled) apply(day, exactMinutesRef.current, next, zoneMode, effects)
  }

  const changeEffects = (next) => {
    setEffects(next)
    if (enabled) apply(day, exactMinutesRef.current, shadows, zoneMode, next)
  }

  const changeZone = (next) => {
    if (!ZONE_MODES.includes(next)) return
    setZoneMode(next)
    if (enabled) apply(day, exactMinutesRef.current, shadows, next, effects)
  }

  // Smooth solar sweep animation while playing (throttled, see SUN_SCENE_STEP_MS).
  React.useEffect(() => {
    if (!enabled || !playing || hidden || typeof requestAnimationFrame !== 'function') return undefined
    let frameId = 0
    let lastTime = performance.now()
    let lastScene = Number.NEGATIVE_INFINITY
    let lastUiSync = lastTime
    let lastApplied = exactMinutesRef.current
    const tick = (now) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000))
      lastTime = now
      const nextExact = advanceSunClock(exactMinutesRef.current, dt, speed)
      exactMinutesRef.current = nextExact
      const advanced = (nextExact - lastApplied + SUN_MINUTES_PER_DAY) % SUN_MINUTES_PER_DAY
      if (shouldApplySunStep({ now, lastSceneMs: lastScene, advancedMinutes: advanced })) {
        lastScene = now
        lastApplied = nextExact
        const instant = dateFor(day, nextExact, zoneMode)
        const ok = sunRef.current.apply(instant, { shadows, effects })
        if (!ok) {
          setPlaying(false)
          setReadout(null)
          setFailed(sunRef.current.getError() || '')
          return
        }
        if (now - lastUiSync >= SUN_UI_SYNC_MS) {
          lastUiSync = now
          setMinutes(Math.floor(nextExact))
          setReadout(sunRef.current.readout(instant))
        }
      }
      frameId = requestAnimationFrame(tick)
    }
    frameId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frameId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, playing, speed, day, zoneMode, shadows, effects, hidden])

  // Keep sunlight active when the right rail is collapsed or another tab is viewed;
  // only pause animation while hidden, and restore when toggled off or unmounted.
  React.useEffect(() => {
    if (active === false && playing) setPlaying(false)
  }, [active, playing])

  React.useEffect(
    () => () => {
      sunRef.current?.restore()
    },
    [],
  )

  const failureText = () => {
    const reason = typeof failed === 'string' ? failed : ''
    let text = translate(t, 'sun.applyFailed', { message: reason })
    if (text.includes('{message}')) text = text.split('{message}').join(reason)
    // Missing key / missing host interpolation still yields a diagnosable line.
    if (text === '' || text === 'sun.applyFailed') {
      text = `${translate(t, 'sun.title') || 'Sun timeline'}: ${reason || '—'}`
    }
    return text
  }

  const notes = []
  if (failed) {
    notes.push(h('p', { key: 'failed', className: 'mv-sun-note mv-sun-alert' }, failureText()))
  } else if (readout?.night) {
    notes.push(h('p', { key: 'night', className: 'mv-sun-note mv-sun-night' }, translate(t, 'sun.nightHint')))
  }
  notes.push(h('p', { key: 'tz', className: 'mv-sun-note' }, translate(t, 'sun.timezoneHint')))
  if (readout) {
    notes.push(h('p', { key: 'sky', className: 'mv-sun-note' }, translate(t, effects ? 'sun.fxHint' : 'sun.skyHint')))
  }

  return h(
    'div',
    { className: 'mv-sun' },
    h(
      'div',
      { className: 'mv-sun-hero' },
      h(
        'div',
        { className: 'mv-sun-hero-left' },
        h('b', null, t('sun.title')),
        enabled ? h('span', { className: 'mv-sun-clock' }, sunClockLabel(minutes)) : null,
      ),
      h(
        'label',
        { className: 'mv-sun-toggle' },
        h('input', { type: 'checkbox', checked: enabled, onChange: (event) => toggle(event.target.checked) }),
        t('sun.enable'),
      ),
    ),
    enabled
      ? h(
          React.Fragment,
          null,
          h(
            'div',
            { className: 'mv-sp-card' },
            h('input', {
              className: 'mv-sun-range',
              type: 'range',
              min: 0,
              max: 1439,
              step: 5,
              value: minutes,
              'aria-label': t('sun.time'),
              onChange: (event) => changeMinutes(Number(event.target.value)),
            }),
            h(
              'div',
              { className: 'mv-sun-playback' },
              h(
                'button',
                {
                  type: 'button',
                  className: `mv-sun-play${playing ? ' on' : ''}`,
                  onClick: () => setPlaying((prev) => !prev),
                },
                playing ? `⏸ ${translate(t, 'sun.pause') || 'Pause'}` : `▶ ${translate(t, 'sun.play') || 'Play'}`,
              ),
              h(
                'div',
                { className: 'mv-sun-speeds' },
                ...PLAYBACK_SPEEDS.map((value) =>
                  h(
                    'button',
                    {
                      key: value,
                      type: 'button',
                      className: `mv-sun-speed${speed === value ? ' on' : ''}`,
                      onClick: () => setSpeed(value),
                    },
                    translate(t, `sun.speed.${value}`) || `${value}m/s`,
                  ),
                ),
              ),
            ),
          ),
          h(
            'div',
            { className: 'mv-sp-card' },
            h(
              'div',
              { className: 'mv-sp-grid' },
              h(
                'label',
                { className: 'mv-sp-field' },
                h('span', null, t('sun.date')),
                h('input', { type: 'date', value: day, 'aria-label': t('sun.date'), onChange: (event) => changeDay(event.target.value) }),
              ),
              h(
                'label',
                { className: 'mv-sp-field' },
                h('span', null, t('sun.zone')),
                h(
                  'select',
                  { value: zoneMode, 'aria-label': t('sun.zone'), onChange: (event) => changeZone(event.target.value) },
                  ...ZONE_MODES.map((mode) => h('option', { key: mode, value: mode }, translate(t, `sun.zone.${mode}`))),
                ),
              ),
            ),
            h('div', { className: 'mv-sun-zone', title: zoneLabel }, zoneLabel),
          ),
          h(
            'div',
            { className: 'mv-sun-metrics' },
            h(
              'div',
              { className: 'mv-sun-metric' },
              h('span', null, t('sun.altitude')),
              h('b', null, readout ? `${readout.altitude.toFixed(1)}°` : '—'),
            ),
            h(
              'div',
              { className: 'mv-sun-metric' },
              h('span', null, t('sun.azimuth')),
              h('b', null, readout ? `${readout.azimuth.toFixed(1)}°` : '—'),
            ),
          ),
          h(
            'div',
            { className: 'mv-sun-checks' },
            h(
              'label',
              { className: 'mv-sun-check' },
              h('input', { type: 'checkbox', checked: shadows, onChange: (event) => changeShadows(event.target.checked) }),
              t('sun.shadows'),
            ),
            h(
              'label',
              { className: 'mv-sun-check' },
              h('input', { type: 'checkbox', checked: effects, onChange: (event) => changeEffects(event.target.checked) }),
              translate(t, 'sun.effects') || 'Sky & sun FX',
            ),
          ),
          notes,
        )
      : h('p', { className: 'mv-sp-lead' }, t('sun.hint')),
  )
}
