/**
 * scripts/check-i18n.mjs — bilingual dictionary gate.
 *
 * The panel ships two locales in one bundle, so a key added to only one language
 * renders as a raw key in the other. This gate parses every authored client
 * module for literal `t('some.key')` lookups and proves that:
 *   1. zh and en define exactly the same keys (same set, same order is not required);
 *   2. each locale defines a key exactly once — the dictionaries are assembled with
 *      object spreads, so a second definition silently overwrites the first and the
 *      losing copy rots unseen (v1.8.0 shipped 8 such groups);
 *   3. every literal lookup resolves in both dictionaries;
 *   4. every key a dynamic family (`t('prefix.' + value)`) can produce exists in both
 *      dictionaries, checked against the value table below;
 *   5. locale/*.json (host-facing copy) keeps zh/en key parity.
 *
 * Keys assembled at runtime are out of reach statically, so the catalog of prefixes
 * below lists the dynamic families, and a *new* family must be added here so it is
 * reviewed once instead of silently drifting. Families whose value set is knowable
 * from the emitting module also list that set in DYNAMIC_KEY_TABLES: a typo or a
 * missing branch then fails here instead of rendering a raw key in the panel.
 *
 * Run: node scripts/check-i18n.mjs   (--report prints the unreferenced keys)
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const clientDir = join(root, 'src/client')

// Dynamic families: `t('family.' + value)` cannot be grepped statically.
// Templates are `t(`family.${expr}`)` in scene/vector-renderer.js and
// `t(`family.${card?.identity?.kind ?? 'scene'}`)` in ui/selection-overlay.js.
const DYNAMIC_KEY_TABLES = {
  'places.match.': ['alias', 'fragment', 'possible', 'saved'],
  'places.relation.': ['city', 'campus', 'administration'],
  // ui/selection-overlay.js:295 — identity.kind of the picked object.
  'selection.hitKind.': ['map_location', 'tile_feature', 'tileset', 'entity', 'scene'],
  // scene/vector-renderer.js:271 — geometry.type with 'Multi' stripped.
  'vector.geometry.': ['Point', 'LineString', 'Polygon'],
  // ui/dialogs.js:186 SETTINGS_TABS — tab id -> label key, resolved with t(key).
  // E5 turned the settings header into a real tablist, so the labels now come from a
  // table instead of four inline t('settings.tab.*') calls; the closed value set below
  // keeps a typo or a new tab id from rendering a raw key.
  'settings.tab.': ['resources', 'places', 'appearance', 'about', 'imagery', 'terrain'],
}

const DYNAMIC_PREFIXES = [
  'identify.',
  'ion.',
  'connections.kind.',
  'connections.proxy.',
  'settings.places.note.',
  'places.provider.',
  'tool.action.',
  'tool.call.toolview',
  'menu.',
  'shader.preset.',
  'analysis.title.',
  'health.issue.',
  'parse.class.',
  'parse.err.',
  'parse.stage.',
  ...Object.keys(DYNAMIC_KEY_TABLES),
]

const isDynamicKey = (key) => DYNAMIC_PREFIXES.some((prefix) => key.startsWith(prefix))

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full)
  }
  return out
}

const lookupPattern = /\bt\(\s*'([^']+)'/g
const messagesPattern = /\bmessages\(\s*'([^']+)'/g

const lookups = new Map() // key -> Set(files)
for (const file of walk(clientDir)) {
  const rel = relative(root, file).replaceAll('\\', '/')
  const text = readFileSync(file, 'utf8')
  for (const pattern of [lookupPattern, messagesPattern]) {
    pattern.lastIndex = 0
    for (const match of text.matchAll(pattern)) {
      const key = match[1]
      if (!key.includes('.')) continue
      if (!lookups.has(key)) lookups.set(key, new Set())
      lookups.get(key).add(rel)
    }
  }
}

const { MESSAGES } = await import('../src/client/messages.js')
const zh = MESSAGES.zh ?? {}
const en = MESSAGES.en ?? {}
const problems = []

// One authored definition per key per locale. The dictionaries are merged by spread,
// so a duplicate is invisible at runtime: the last spread wins and every earlier copy
// is dead. Both locales are scanned per file by splitting at the `en: {` block, so
// the check needs no build step and reports the exact authoring site.
const tooManyDefs = new Map() // `${locale}:${key}` -> ['file:line', …]
const enBlockPattern = /^\s*en\s*:\s*\{/m
const defPattern = /^\s*'([^']+)'\s*:/
for (const file of walk(clientDir)) {
  const rel = relative(root, file).replaceAll('\\', '/')
  if (!/^src\/client\/messages(-[a-z0-9-]+)?\.js$/.test(rel)) continue
  const text = readFileSync(file, 'utf8')
  const enBlock = enBlockPattern.exec(text)
  const cut = enBlock ? enBlock.index : text.length
  const headLines = text.slice(0, cut).split('\n')
  const scan = (lines, firstLine, locale) => {
    lines.forEach((line, index) => {
      const def = defPattern.exec(line)
      if (!def) return
      const key = def[1]
      if (!key.includes('.')) return // FALLBACK_ABOUT-style plain fields
      const id = `${locale}:${key}`
      const hits = tooManyDefs.get(id) ?? []
      hits.push(`${rel}:${firstLine + index}`)
      tooManyDefs.set(id, hits)
    })
  }
  scan(headLines, 1, 'zh')
  scan(text.slice(cut).split('\n'), headLines.length + 1, 'en')
}
for (const [id, hits] of tooManyDefs) {
  if (hits.length > 1) {
    const [locale, key] = id.split(/:(.*)/s)
    problems.push(`duplicate '${key}' in ${locale} defined ${hits.length}× at ${hits.join(', ')}`)
  }
}

const zhKeys = Object.keys(zh)
const enKeys = Object.keys(en)
const missingEn = zhKeys.filter((key) => !(key in en))
const missingZh = enKeys.filter((key) => !(key in zh))
for (const key of missingEn) problems.push(`en dictionary misses '${key}' (zh has it)`)
for (const key of missingZh) problems.push(`zh dictionary misses '${key}' (en has it)`)

for (const [key, files] of lookups) {
  if (isDynamicKey(key)) continue
  if (!(key in zh) || !(key in en)) {
    problems.push(`literal lookup '${key}' undefined in ${[...files].join(', ')}`)
  }
}

// Dynamic families with a known value set: every value must resolve in both locales.
for (const [prefix, values] of Object.entries(DYNAMIC_KEY_TABLES)) {
  for (const value of values) {
    const key = `${prefix}${value}`
    if (!(key in zh)) problems.push(`dynamic key '${key}' undefined in zh (family '${prefix}')`)
    if (!(key in en)) problems.push(`dynamic key '${key}' undefined in en (family '${prefix}')`)
  }
}

// Host-facing locale files must keep the same shape.
const locales = {}
for (const lang of ['zh', 'en']) {
  try {
    locales[lang] = JSON.parse(readFileSync(join(root, 'locale', `${lang}.json`), 'utf8'))
  } catch (error) {
    problems.push(`locale/${lang}.json unreadable: ${error.message}`)
    locales[lang] = {}
  }
}
const flatten = (value, prefix = '', out = {}) => {
  for (const [key, child] of Object.entries(value ?? {})) {
    const next = prefix === '' ? key : `${prefix}.${key}`
    if (child && typeof child === 'object' && !Array.isArray(child)) flatten(child, next, out)
    else out[next] = child
  }
  return out
}
const localeZh = flatten(locales.zh)
const localeEn = flatten(locales.en)
for (const key of Object.keys(localeZh)) if (!(key in localeEn)) problems.push(`locale/en.json misses '${key}'`)
for (const key of Object.keys(localeEn)) if (!(key in localeZh)) problems.push(`locale/zh.json misses '${key}'`)

const unused = zhKeys.filter((key) => !lookups.has(key) && !isDynamicKey(key))
// Dead-key ratchet (v1.6.2 B 遗留, updated in v1.6.3 for compare/sun/parse/bookmarks dynamic keys,
// re-baselined for v1.8.0 UI-audit remediation: 8 dynamic-family keys are now covered by
// DYNAMIC_KEY_TABLES instead of counting as unreferenced). It must never grow unexpectedly.
const UNUSED_BASELINE = 306
if (unused.length > UNUSED_BASELINE) {
  problems.push(`unreferenced keys grew to ${unused.length} (baseline ${UNUSED_BASELINE})`)
}
if (process.argv.includes('--report')) console.log(['unreferenced keys:', ...unused].join('\n'))
console.log(
  `i18n: ${zhKeys.length} zh keys / ${enKeys.length} en keys, ${tooManyDefs.size} unique definitions, ` +
    `${lookups.size} literal lookups, ${Object.keys(localeZh).length} locale keys, ${unused.length} unreferenced keys`,
)
if (problems.length > 0) {
  console.error(`\ni18n gate failed: ${problems.length} problem(s)`)
  for (const problem of problems.slice(0, 40)) console.error(`  - ${problem}`)
  if (problems.length > 40) console.error(`  … ${problems.length - 40} more`)
  process.exit(1)
}
