// Token gate for the client stylesheets.
//
// The client CSS lives inside JS template literals, so a plain grep cannot see
// it. This script walks every `css.js` / `*-css.js` sheet under src/client and
// enforces:
//   1. every var(--mv-*) resolves: it is defined in one of the sheets, or it is
//      one of the few variables JS sets inline;
//   2. literal colours are reviewed: #hex must be listed in REVIEWED_COLORS and
//      colour-function literals (rgba()/hsl()/oklch()/…) are counted against a
//      budget, so a new magic colour fails the gate instead of sneaking in;
//   3. a multi-part shadow token is never embedded as a sub-value inside
//      box-shadow — `box-shadow:0 24px 64px var(--mv-shadow)` is invalid CSS
//      and silently drops the whole shadow;
//   4. no defined --mv-* token goes unused without being listed in
//      UNUSED_ALLOW, so the token layer cannot rot into dead definitions;
//   5. css.js does not reintroduce a hardcoded theme palette.
//
// Run: node scripts/check-tokens.mjs
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const clientDir = join(root, 'src/client')
const uiDir = join(clientDir, 'ui')

// Reviewed literal colours (lowercase, without the leading '#').
const REVIEWED_COLORS = new Set([
  'ffbf47', // shared earthwork boundary on the map and in the editor
  '000', '00000008', '0000001a', '0006',
  '0284c7', '04241a', '05080f', '07152914', '07152926', '07152933', '07152966',
  '092638', '0a0f15', '0a1018', '0b1119', '0b111a', '0b1320', '0b1512', '0b1e4b', '0b2b52',
  '0e1620', '0e7490', '0ea5e9', '0f1115', '0f172a',
  '147db3', '157db3', '167344', '17212f', '172466', '1b6fae', '1d4ed8', '20344c', '223b53',
  '243244', '2631480f',
  '38bdf8', '38c9ff', '39b7ff30', '3c4d63', '3dcc99', '3ddc97', '4176e6', '4ade80',
  '5796cb', '5b6068', '67e8f9', '70d8ff', '76e0a4', '79b6e8', '79b6e83d', '7dd3fc', '7ff0c4',
  '8a5208', '8a8f98', '8bb6dc', '9fd7ff', '9fdcff', 'a52f37', 'a8adb5',
  'a8b6c6', // dark-branch muted text fallback in the .mv-root palette
  'b52b35', 'bae6fd', 'c084fc', 'c2610a', 'c43b3b', 'cad7e3',
  'd0d4da', 'd33b3b', 'd48222', 'd8ecff', 'e2f2fd', 'e5484d', 'edf5ff', 'edf6ff', 'e9eef5', // e9eef5: --mv-paper dark fallback
  'f05c4d', 'f0b84b', 'f0be65', 'f59e0b', 'f87171', 'f8fafc', 'fbbf24', 'fca5a5', 'fcc951',
  'fcfdff', 'ff8b8b', 'ffa69c', 'ffadb4', 'ffc46b', 'fff',
  'ffffff14', 'ffffff26', // translucent hairlines in the dark fallback palette
])

// Budget for colour-function literals (rgba(), hsl(), oklch(), …). These are
// mostly shadows and scrims that have no single-value token yet; the number may
// only grow with an explicit review, never by accident.
const MAX_FUNCTION_COLORS = 57

// Tokens that are intentionally defined but not referenced from CSS: JS writes
// them onto elements, or they are alias hooks for hosts. Keep this list short.
// Tokens kept on purpose although no sheet reads them yet. Each entry needs a
// reason: the allowlist is meant to shrink, so a new token must be used or
// consciously reserved here instead of silently rotting.
const UNUSED_ALLOW = new Set([
  '--mv-dur-4', // public motion token consumed by extension progress bars
  '--mv-profile-line', // reserved for the elevation profile's alignment line (drawn by JS canvas)
  '--mv-profile-design', // reserved for the profile's design-height overlay
  '--mv-shadow-soft', // small-surface shadow tier, kept for the next card variant
  '--mv-error-fill', // error surface fill for inline destructive rows, pending a consumer
  '--mv-z-popover', // between details(30) and menu(41) in the z scale, reserved for popovers
])

// Multi-part shadow tokens: valid only as the whole box-shadow value.
const SHADOW_TOKENS = /var\(\s*(--mv-shadow[a-z-]*)\s*\)/g

// Vars some elements receive from JS (vector label accent, swatch colour).
const DYNAMIC_VARS = new Set(['--mv-label-accent', '--mv-swatch'])

const problems = []

function collectSheets(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) collectSheets(full, out)
    else if (entry.name === 'css.js' || entry.name.endsWith('-css.js')) out.push(full)
  }
  return out
}

const files = collectSheets(clientDir)
const usedVars = new Set()
const definedVars = new Set()
const newColors = new Map()
let functionColors = 0

for (const file of files) {
  const rel = relative(root, file).replaceAll('\\', '/')
  const text = readFileSync(file, 'utf8')
  for (const match of text.matchAll(/var\(\s*(--mv-[a-z0-9-]+)/g)) usedVars.add(match[1])
  for (const match of text.matchAll(/(--mv-[a-z0-9-]+)\s*:/g)) definedVars.add(match[1])
  for (const match of text.matchAll(/#([0-9a-fA-F]{3,8})\b/g)) {
    const color = match[1].toLowerCase()
    if (REVIEWED_COLORS.has(color)) continue
    if (!newColors.has(color)) newColors.set(color, new Set())
    newColors.get(color).add(rel)
  }
  functionColors += [...text.matchAll(/\b(rgba?|hsla?|oklch|oklab|lab|lch|color)\(/g)].length

  // A shadow token carries offsets and blur: inside box-shadow it can only be
  // the entire value.
  for (const match of text.matchAll(/box-shadow\s*:\s*([^;}]+)/g)) {
    const value = match[1].trim()
    const whole = /^var\(\s*--mv-shadow[a-z-]*\s*\)$/.test(value)
    if (whole) continue
    SHADOW_TOKENS.lastIndex = 0
    for (const token of value.matchAll(SHADOW_TOKENS)) {
      problems.push(`box-shadow embeds the full value of ${token[1]} as a sub-value in ${rel} — use box-shadow:var(${token[1]}) or a token pair`)
    }
  }
}

for (const name of usedVars) {
  if (!definedVars.has(name) && !DYNAMIC_VARS.has(name)) problems.push(`var(${name}) is used but never defined in src/client stylesheets`)
}
for (const name of definedVars) {
  if (!usedVars.has(name) && !UNUSED_ALLOW.has(name)) problems.push(`${name} is defined but never used — drop it or add it to UNUSED_ALLOW with a reason`)
}
for (const [color, where] of newColors) {
  problems.push(`unreviewed literal colour #${color} in ${[...where].join(', ')} — use a token or extend REVIEWED_COLORS`)
}
if (functionColors > MAX_FUNCTION_COLORS) {
  problems.push(`colour-function literals grew to ${functionColors} (budget ${MAX_FUNCTION_COLORS}) — use a token or raise the budget deliberately`)
}

console.log(`tokens: ${definedVars.size} --mv-* definitions, ${usedVars.size} references, ${REVIEWED_COLORS.size} reviewed literals, ${functionColors} colour-function literals in ${files.length} sheets`)

// Hardcoded theme palettes must not come back: the host tokens own the palette.
const css = readFileSync(join(uiDir, 'css.js'), 'utf8')
for (const forbidden of ['data-mv-theme="dark"', 'data-mv-theme="light"']) {
  if (css.includes(forbidden)) problems.push(`css.js re-introduces a hardcoded palette: ${forbidden}`)
}

if (problems.length > 0) {
  console.error(`\ntoken gate failed: ${problems.length} problem(s)`)
  for (const problem of problems.slice(0, 40)) console.error(`  - ${problem}`)
  process.exit(1)
}
