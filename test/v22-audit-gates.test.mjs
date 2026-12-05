import assert from 'node:assert/strict'
import { test } from 'node:test'

import { findFocusRing, scanIllegalMenuChildren, scanUngatedFlights, scanUnlabelledModals } from '../scripts/check-a11y.mjs'
import { evaluateFile, scanFunctions, FUNCTION_BUDGET } from '../scripts/check-size.mjs'
import { scanExports, scanShadowVars, unreferencedClasses, zeroRefExports } from '../scripts/check-dead-code.mjs'
import { pairStorageKeys, scanPersistence } from '../scripts/persistence-scan.mjs'

const clientFile = (rel, text) => ({ rel: `src/client/${rel}`, text })

/** A function body just over the shared 400-line budget. */
const overlongFunction = (lines) => {
  const body = Array.from({ length: lines - 2 }, (_, index) => `  value += ${index + 1}`).join('\n')
  return `export function big(value) {\n${body}\n  return value\n}\n`
}

test('size guard: byte overrun of a directory budget fails', () => {
  const result = evaluateFile({ path: 'src/client/probe.js', bytes: 120 * 1024, lines: 20, text: '' })
  assert.equal(result.checked, true)
  assert.equal(result.failures.length, 1)
  assert.match(result.failures[0], /^bytes 122880 > 102400/)
})

test('size guard: a file inside its budget passes silently', () => {
  const result = evaluateFile({ path: 'src/client/probe.js', bytes: 1024, lines: 20, text: '' })
  assert.equal(result.checked, true)
  assert.deepEqual(result.failures, [])
})

test('size guard: one overlong function fails even when the file is small', () => {
  const text = overlongFunction(FUNCTION_BUDGET + 1)
  const measured = scanFunctions(text)
  assert.equal(measured.length, 1)
  assert.equal(measured[0].name, 'big')
  assert.ok(measured[0].lines > FUNCTION_BUDGET)

  const result = evaluateFile({ path: 'src/client/probe.js', bytes: text.length, lines: text.split('\n').length, text })
  assert.equal(result.failures.length, 1)
  assert.match(result.failures[0], /function big is \d+ lines > function budget 400/)
})

test('size guard: a function at the budget passes', () => {
  const text = `function small(value) {\n  return value\n}\n`
  assert.equal(scanFunctions(text).length, 1)
  const result = evaluateFile({ path: 'src/client/probe.js', bytes: 2000, lines: 5, text })
  assert.deepEqual(result.failures, [])
})

test('size guard: an exception dated in the past fails even when the file is under its caps', () => {
  const exceptions = new Map([
    ['src/client/probe.js', { bytes: 100, maxBytes: 100, lines: 5, maxLines: 5, expires: '2020-01-01' }],
  ])
  const result = evaluateFile({ path: 'src/client/probe.js', bytes: 100, lines: 5, text: '', exceptions })
  assert.equal(result.failures.length, 1)
  assert.match(result.failures[0], /exception expired on 2020-01-01/)
})

test('size guard: an expired function exception fails even when the function is at its pin', () => {
  const text = overlongFunction(FUNCTION_BUDGET + 1)
  const measured = scanFunctions(text)
  const functionExceptions = new Map([[`src/client/probe.js#big`, { lines: measured[0].lines, maxLines: measured[0].lines, expires: '2020-01-01' }]])
  const result = evaluateFile({ path: 'src/client/probe.js', bytes: text.length, lines: text.split('\n').length, text }, { functionExceptions })
  assert.equal(result.failures.length, 1)
  assert.match(result.failures[0], /function exception expired on 2020-01-01/)
})

test('size guard: a pinned function exception has no growth headroom', () => {
  const exceptions = new Map([
    ['src/client/probe.js', { bytes: 100, maxBytes: 100, lines: 5, maxLines: 5, expires: '2999-01-01' }],
  ])
  const probe = (bytes) => evaluateFile({ path: 'src/client/probe.js', bytes, lines: 5, text: '', exceptions })
  assert.deepEqual(probe(100).failures, [])
  assert.match(probe(101).failures[0], /bytes 101 > 100 \(101\.0%\)/)
})

test('size guard: the client directory ceiling is the 900-line budget, not a raised one', () => {
  const result = evaluateFile({ path: 'src/client/probe.js', bytes: 1024, lines: 901, text: '' })
  assert.equal(result.failures.length, 1)
  assert.match(result.failures[0], /lines 901 > 900/)
})

test('reduced motion: a flight that passes flightDuration alone is not gated', () => {
  const text = 'export function go(viewer, d) {\n  viewer.flyTo(x, { duration: flightDuration(d) })\n}\n'
  const found = scanUngatedFlights([clientFile('scene/fly.js', text)])
  assert.equal(found.length, 1)
  assert.equal(found[0].value, 'flightDuration(d)')
})

test('reduced motion: motionDuration and a prefersReducedMotion local both pass', () => {
  const direct = 'export function go(viewer) {\n  viewer.camera.flyTo({ duration: motionDuration(1.2) })\n}\n'
  const local = [
    'export function go(viewer, d) {',
    '  const travel = prefersReducedMotion() ? 0 : flightDuration(d)',
    '  viewer.camera.flyTo({ duration: travel })',
    '}',
  ].join('\n')
  assert.deepEqual(scanUngatedFlights([clientFile('scene/a.js', direct)]), [])
  assert.deepEqual(scanUngatedFlights([clientFile('scene/b.js', local)]), [])
})

test('reduced motion: prose in a comment cannot trip the gate', () => {
  const text = '// still passes a literal `duration:` to camera.flyTo is a bug\nexport const note = 1\n'
  assert.deepEqual(scanUngatedFlights([clientFile('scene/motion.js', text)]), [])
})

test('dead code: an export no other module mentions is reported', () => {
  const files = [
    { path: 'src/client/ui/lonely.js', text: 'export const lonelyHelper = 1\n' },
    { path: 'src/client/ui/consumer.js', text: 'export const used = 2\n' },
    { path: 'src/client/ui/other.js', text: 'import { used } from "./consumer.js"\nconsole.log(used)\n' },
  ]
  const exports = [
    { file: 'src/client/ui/lonely.js', name: 'lonelyHelper' },
    { file: 'src/client/ui/consumer.js', name: 'used' },
  ]
  assert.deepEqual(scanExports(files[0].text), ['lonelyHelper'])
  assert.deepEqual(zeroRefExports(exports, files), ['src/client/ui/lonely.js#lonelyHelper'])
})

test('dead code: an export referenced from another file is not reported', () => {
  const exports = [{ file: 'src/client/ui/a.js', name: 'shared' }]
  const files = [
    { path: 'src/client/ui/a.js', text: 'export function shared() {}\n' },
    { path: 'src/client/ui/b.js', text: 'import { shared } from "./a.js"\nshared()\n' },
  ]
  assert.deepEqual(zeroRefExports(exports, files), [])
})

test('dead code: a shadow token stacked under offsets is a violation', () => {
  const broken = scanShadowVars('.mv-dialog {\n  box-shadow: 0 24px 64px var(--mv-shadow);\n}\n')
  assert.equal(broken.length, 1)
  assert.equal(broken[0].line, 2)
  assert.deepEqual(scanShadowVars('.mv-dialog { box-shadow: var(--mv-shadow); }'), [])
  assert.deepEqual(scanShadowVars('.mv-dialog { box-shadow: var(--mv-shadow-lift); }'), [])
})

test('dead code: a class never spelled out outside css is reported', () => {
  const definitions = [
    { file: 'src/client/ui/probe-css.js', name: 'mv-probe-card' },
    { file: 'src/client/ui/probe-css.js', name: 'mv-probe-live' },
    { file: 'src/client/ui/probe-css.js', name: 'mv-probe-dynamic-row' },
  ]
  const files = [
    { path: 'src/client/ui/probe-css.js', text: '.mv-probe-card{}\n.mv-probe-live{}\n.mv-probe-dynamic-row{}\n' },
    { path: 'src/client/ui/probe.js', text: "h('div', { className: 'mv-probe-live' })\nconst cls = 'mv-probe-dynamic-' + row\n" },
  ]
  assert.deepEqual(unreferencedClasses(definitions, files), ['mv-probe-card'])
})

test('panels: a storage key written but never read is fake persistence', () => {
  const { findings } = pairStorageKeys([clientFile('ui/probe.js', "window.localStorage.setItem('probe.one', '1')\n")])
  assert.equal(findings.length, 1)
  assert.match(findings[0], /storage key 'probe\.one' is written but never read \(src\/client\/ui\/probe\.js:1\)/)
})

test('panels: a storage key read but never written is a dead slot', () => {
  const { findings } = pairStorageKeys([clientFile('ui/probe.js', "const saved = window.localStorage.getItem('probe.two')\n")])
  assert.equal(findings.length, 1)
  assert.match(findings[0], /storage key 'probe\.two' is read but never written/)
})

test('panels: a paired key passes and a legacy key may be read-only', () => {
  const writer = clientFile('ui/writer.js', "const KEY = 'probe.three'\nwindow.localStorage.setItem(KEY, '1')\n")
  const reader = clientFile('ui/reader.js', "window.localStorage.getItem('probe.three')\n")
  assert.deepEqual(pairStorageKeys([writer, reader]).findings, [])

  const legacy = clientFile('ui/migrate.js', "const LEGACY_DOCK_KEY = 'mv.rightDock.v1'\nwindow.localStorage.getItem(LEGACY_DOCK_KEY)\n")
  assert.deepEqual(pairStorageKeys([legacy]).findings, [])
})

test('panels: restoreSaved false with a storage key is reported', () => {
  const text = [
    'const layout = useFloatingWindow({',
    "  storageKey: 'probe.window',",
    '  restoreSaved: false,',
    '})',
  ].join('\n')
  const { findings } = scanPersistence([clientFile('ui/probe.js', text)])
  assert.equal(findings.length, 1)
  assert.match(findings[0], /saves floating geometry under a storage key but restoreSaved is false/)
})

test('panels: a shared tool-window size slot is reported', () => {
  const text = [
    'const layout = usePanelResize({',
    "  storageKey: 'tool-window',",
    '  initialHeight: 260,',
    '})',
    "const floating = useFloatingWindow({ storageKey: entry ? `toolwin.${entry.id}` : 'toolwin.none' })",
  ].join('\n')
  const { findings } = scanPersistence([clientFile('ui/probe.js', text)])
  assert.equal(findings.length, 1)
  assert.match(findings[0], /shared panel-size slot 'tool-window' in src\/client\/ui\/probe\.js/)
})

test('panels: a second key persisting a panel width is a shadow truth', () => {
  const text = [
    'const next = { width: size.width, height: size.height }',
    "window.localStorage.setItem('mv.panel-sizes.v2', JSON.stringify(next))",
    "window.localStorage.getItem('mv.panel-sizes.v2')",
  ].join('\n')
  const { findings } = scanPersistence([clientFile('ui/probe.js', text)])
  assert.equal(findings.length, 1)
  assert.match(findings[0], /second panel width truth: 'mv\.panel-sizes\.v2'/)
})

test('a11y: a bare button inside role="menu" is an illegal menu child', () => {
  const text = [
    'function render() {',
    "  return h('div', { role: 'menu', className: 'mv-menu' },",
    "    h('button', { className: 'mv-menu-item' }, 'Open'))",
    '}',
  ].join('\n')
  const found = scanIllegalMenuChildren([clientFile('ui/menu.js', text)])
  assert.equal(found.length, 1)
  assert.equal(found[0].tag, 'button')
  assert.equal(found[0].reason, 'no menu role')
})

test('a11y: a menuitem inside role="menu" is legal', () => {
  const text = [
    'function render() {',
    "  return h('div', { role: 'menu', className: 'mv-menu' },",
    "    h('button', { role: 'menuitem', className: 'mv-menu-item' }, 'Open'))",
    '}',
  ].join('\n')
  assert.deepEqual(scanIllegalMenuChildren([clientFile('ui/menu.js', text)]), [])
})

test('a11y: a dialog without an accessible name is reported', () => {
  const text = [
    'function render() {',
    "  return h('section', { role: 'dialog', 'aria-modal': 'true' })",
    '}',
  ].join('\n')
  const found = scanUnlabelledModals([clientFile('ui/probe.js', text)])
  assert.equal(found.length, 1)
  assert.deepEqual(found[0].missing, ['aria-label|aria-labelledby'])
})

test('a11y: a root-scoped focus ring counts even when css.js only re-exports', () => {
  // The 2026-12 css split moved the ring out of ui/css.js into a sibling sheet,
  // and replaced the two named button rules with one :where() rule.
  const ring = clientFile(
    'ui/compact-css.js',
    '.mv-root :where(button,input,select,textarea,summary):focus-visible{outline:2px solid var(--mv-ring);outline-offset:2px}\n',
  )
  const entry = clientFile('ui/css.js', "import { COMPACT_CSS } from './compact-css.js'\n")
  assert.equal(findFocusRing([entry, ring])?.rel, 'src/client/ui/compact-css.js')
  assert.equal(findFocusRing([clientFile('ui/plain-css.js', '.mv-btn{color:red}\n')]), null)
})
