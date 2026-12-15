import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
register('./helpers/react-stub-loader.mjs', import.meta.url)
const { SUN_MIN_ADVANCE_MINUTES, SUN_SCENE_STEP_MS, SUN_UI_SYNC_MS, advanceSunClock, shouldApplySunStep } = await import(
  '../src/client/ui/sun-timeline.js'
)
const { nextRasterFrameIndex, rasterPlaybackRunning } = await import('../src/client/ui/raster-timeline.js')
// ---------------------------------------------------------------------------
// C4: sun sweep throttling + hidden pause
// ---------------------------------------------------------------------------

test('C4 太阳时钟：按 dt×speed 推进并在午夜回绕', () => {
  assert.equal(advanceSunClock(600, 1, 2), 602)
  assert.equal(advanceSunClock(1439, 1, 2), 1, 'wraps at 1440 minutes')
  assert.equal(advanceSunClock(10, -5, 3), 10, 'negative dt never rewinds')
  assert.equal(advanceSunClock(10, 1, -2), 10, 'negative speed never rewinds')
  assert.equal(advanceSunClock(Number.NaN, 1, 1), 1)
})

test('C4 场景写入节流：≤12.5 次/秒，且只有钟面真的前进才写', () => {
  assert.ok(SUN_SCENE_STEP_MS >= 80, 'at most 12.5 scene writes per second')
  assert.ok(1000 / SUN_SCENE_STEP_MS <= 12.5)
  assert.ok(SUN_UI_SYNC_MS >= 200, 'readout sync is decoupled from the scene cadence')
  assert.ok(SUN_MIN_ADVANCE_MINUTES > 0)
  assert.equal(shouldApplySunStep({ now: 1000, lastSceneMs: 1000, advancedMinutes: 1 }), false, 'too soon')
  assert.equal(shouldApplySunStep({ now: 1080, lastSceneMs: 1000, advancedMinutes: 1 }), true)
  assert.equal(shouldApplySunStep({ now: 1080, lastSceneMs: 1000, advancedMinutes: 0.1 }), false, 'clock barely moved')
  assert.equal(shouldApplySunStep({ now: 1080, lastSceneMs: 1000, advancedMinutes: SUN_MIN_ADVANCE_MINUTES }), true)
  assert.equal(shouldApplySunStep({ now: 5000, lastSceneMs: undefined, advancedMinutes: 0.5 }), true, 'first frame is due')
})

// ---------------------------------------------------------------------------
// C7: raster autoplay gating + frame loop
// ---------------------------------------------------------------------------

test('C7 栅格播放：隐藏/禁用/单帧都不推进，恢复后从当前帧继续', () => {
  assert.equal(rasterPlaybackRunning({ playing: true, hidden: false, disabled: false, frameCount: 3 }), true)
  assert.equal(rasterPlaybackRunning({ playing: true, hidden: true, disabled: false, frameCount: 3 }), false, 'hidden tab pauses')
  assert.equal(rasterPlaybackRunning({ playing: true, hidden: false, disabled: true, frameCount: 3 }), false)
  assert.equal(rasterPlaybackRunning({ playing: true, hidden: false, disabled: false, frameCount: 1 }), false, 'nothing to advance')
  assert.equal(rasterPlaybackRunning({ playing: false, hidden: false, disabled: false, frameCount: 3 }), false)
  assert.equal(nextRasterFrameIndex(0, 3), 1)
  assert.equal(nextRasterFrameIndex(2, 3), 0, 'loops')
  assert.equal(nextRasterFrameIndex(-1, 3), 0, 'negative index normalises')
  assert.equal(nextRasterFrameIndex(5, 2), 0)
})

// ---------------------------------------------------------------------------
// parse flow magic numbers are now named
// ---------------------------------------------------------------------------
