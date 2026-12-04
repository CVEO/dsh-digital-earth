import test from 'node:test'
import assert from 'node:assert/strict'
import { paintFrameCredits } from '../src/client/scene/capture-credits.js'

function credit(text, images = []) {
  return { credit: { element: { textContent: text, querySelectorAll: () => images } } }
}
test('local Google static export requires its loaded logo and actual current-frame data credit', () => {
  const rows = [credit('', [{ alt: 'Google Maps', src: 'data:image/png;base64,', crossOrigin: 'anonymous',
    complete: true, naturalWidth: 60, naturalHeight: 20 }])]
  const viewer = { creditDisplay: { _currentFrameCredits: { screenCredits: { values: rows } } } }
  const lines = [], logos = []
  const context = { save() {}, restore() {}, fillRect() {}, drawImage(...args) { logos.push(args) },
    measureText: text => ({ width: text.length * 7 }), fillText: text => lines.push(text) }
  assert.equal(paintFrameCredits(viewer, context, 320, 240), false)
  rows.push({ ...credit('Static map credit'), count: Number.MAX_VALUE })
  assert.equal(paintFrameCredits(viewer, context, 320, 240), false)
  rows.push(credit('Imagery © Example survey'))
  assert.equal(paintFrameCredits(viewer, context, 320, 240), true)
  assert.equal(logos.at(-1).at(-1), 18)
  assert.match(lines.join(' '), /Example survey/)
})
