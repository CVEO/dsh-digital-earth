#!/usr/bin/env node
/**
 * Dead-code guard. Three independent scans, one ratchet.
 *
 * 1. Zero-reference exports in `src/client/**`: a named export that no other
 *    file (source, test or script) ever mentions. Exporting a symbol nobody
 *    imports is how a module turns into a museum -the audit found ~40 of them.
 * 2. Unreferenced CSS classes: a `.mv-*` selector defined in a css module but
 *    never used as a class name anywhere outside css (audit §F2: 58 of 619).
 *    These are bytes on every page load that no DOM ever matches.
 * 3. Nested shadow var: `box-shadow: 0 24px 64px var(--mv-shadow)` is invalid
 *    CSS -`--mv-shadow` already expands to a full shadow list, so the outer
 *    offsets make the whole declaration bogus and the browser drops it. The
 *    audit's P0/D1 symptom ("dialog has no shadow") comes from exactly this.
 *
 * The three lists are frozen in `scripts/dead-code-baseline.json`. A report run
 * only fails on violations the baseline does not know about, so the tree stays
 * green while the debt is paid down; entries that disappear are reported as
 * STALE and dropped by `--update-baseline`. That keeps the ratchet one-way:
 * stock debt is allowed, new debt is not, and paying debt is always welcome.
 *
 * Counting basis (why the numbers differ from the audit report). The v1.8.0 UI
 * audit quoted "~40 zero-reference exports" and "58 unreferenced classes of 619";
 * this gate currently freezes 116 exports and 22 classes. Both are honest counts
 * of different things, so they are not interchangeable:
 *  - exports: the gate scans every `src/**` module plus its JSX/re-export chains
 *    through the masked source, so it sees exports in scene/*, viewer/* and the
 *    host bridge that the audit's hand count skipped (it sampled ui/ and
 *    scene/ entry modules). It also counts re-exports that exist only to keep a
 *    test import path alive.
 *  - classes: the audit counted every selector in every sheet, including
 *    `--mv-*`-adjacent utility rules and classes only ever built by string
 *    concatenation; the gate counts `.mv-*` class names with zero textual use
 *    outside css, and its `unreferencedClasses` test shows a dynamically built
 *    class name is treated as used when its static prefix appears.
 * The gate's frozen list is the machine-checked number and the only one that
 * gates a commit; the audit figures stay as the design-time estimate and are
 * marked 未核实 for equivalence in the remediation report.
 *
 * Run:
 *   node scripts/check-dead-code.mjs                  # gate (new debt only)
 *   node scripts/check-dead-code.mjs --report         # full lists
 *   node scripts/check-dead-code.mjs --update-baseline # re-freeze (shrink ok)
 *
 * The pure helpers below (`scanExports`, `scanCssClasses`, `scanShadowVars`,
 * `zeroRefExports`, `unreferencedClasses`, `diffBaseline`) are imported by
 * `test/v22-audit-gates.test.mjs`, so they take text, never fs handles.
 */
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { maskSource } from './check-size.mjs'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const BASELINE_PATH = join(ROOT, 'scripts', 'dead-code-baseline.json')

/** Directories scanned for references (and for exports, narrowed below). */
const SOURCE_DIRS = ['src', 'test', 'scripts']
const SOURCE_FILES = ['index.js']
const SKIP_DIRS = new Set(['node_modules', 'vendor', 'dist', '.git', 'paper_study'])
/** Generated bundle: it contains every symbol, so it would hide all dead code. */
const SKIP_FILES = new Set(['client.js'])

const EXPORT_DIR = 'src/client/'
const CSS_FILE = /css\.js$/
const CLASS_TOKEN = /\.mv-[A-Za-z0-9_-]+/g
/** Identifier tokens in JS (`$` legal, `-` is not). */
const IDENT_TOKEN = /[A-Za-z0-9_$]+/g
/** Class-name tokens: hyphen and underscore are legal, `$` is not -a class is
 * spelled `mv-tab${active ? ' on' : ''}` in a template literal, so `$` must not
 * be glued onto the token or `mv-tab` would look unused. */
const CLASS_NAME_TOKEN = /[A-Za-z0-9_-]+/g
/** `mv-resize-${edge}` / `'mv-resize-' + axis`: the prefix applies a whole family. */
const DYNAMIC_CLASS = /\b(mv-[A-Za-z0-9_-]*-)(?:['"`]?\s*(?:\$\{|\+))/g

const normalise = (path) => path.split(sep).join('/')

/**
 * Blank block and line comments but keep strings, template literals and every
 * offset. CSS-dead scans need class names that live inside JS strings, so they
 * cannot use the full source mask.
 */
export function stripComments(text) {
  const out = text.split('')
  const n = out.length
  const blank = (from, to) => {
    for (let k = from; k < to && k < n; k += 1) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' '
  }
  let state = 'code'
  for (let i = 0; i < n; i += 1) {
    const c = text[i]
    if (state === 'code') {
      if (c === '/' && text[i + 1] === '*') {
        state = 'block'
        i += 1
      } else if (c === '/' && text[i + 1] === '/') {
        state = 'line'
        i += 1
      } else if (c === '"' || c === "'") {
        const quote = c
        i += 1
        while (i < n && text[i] !== quote) {
          if (text[i] === '\\') i += 1
          if (text[i] === '\n') break
          i += 1
        }
      } else if (c === '`') {
        i += 1
        while (i < n && text[i] !== '`') {
          if (text[i] === '\\') i += 1
          i += 1
        }
      }
    } else if (state === 'block') {
      blank(i - 1, i + 1)
      if (c === '*' && text[i + 1] === '/') {
        blank(i, i + 2)
        state = 'code'
        i += 1
      }
    } else if (state === 'line') {
      blank(i - 1, i + 1)
      if (c === '\n') state = 'code'
    }
  }
  return out.join('')
}

/**
 * Named exports declared in one module: `export const/let/var/function/class`
 * plus `export { a, b as c }` lists. Default exports are anonymous and skipped.
 */
export function scanExports(text) {
  const masked = maskSource(text)
  const names = new Set()
  const declaration = /\bexport\s+(?:async\s+)?(?:function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g
  for (const match of masked.matchAll(declaration)) names.add(match[1])
  const reassignment = /\bexport\s+const\s+\{([^}]*)\}/g
  for (const match of masked.matchAll(reassignment)) {
    for (const part of match[1].split(',')) {
      const name = part.split(':').pop()?.trim()
      if (name !== undefined && /^[A-Za-z_$][\w$]*$/.test(name)) names.add(name)
    }
  }
  const list = /\bexport\s*\{([^}]*)\}/g
  for (const match of masked.matchAll(list)) {
    for (const part of match[1].split(',')) {
      const alias = part.split(/\s+as\s+/).pop()?.trim()
      if (alias !== undefined && /^[A-Za-z_$][\w$]*$/.test(alias)) names.add(alias)
    }
  }
  return [...names].sort()
}

/** `.mv-*` selectors defined by one css module, with their line numbers. */
export function scanCssClasses(text) {
  const stripped = stripComments(text)
  const lineOf = (index) => stripped.slice(0, index).split('\n').length
  const found = []
  for (const match of stripped.matchAll(CLASS_TOKEN)) {
    found.push({ name: match[0].slice(1), line: lineOf(match.index) })
  }
  return found
}

/**
 * `box-shadow` declarations that layer offsets on top of a full shadow token.
 * `box-shadow: var(--mv-shadow)` is fine (`--mv-shadow` expands to a complete
 * shadow list); `box-shadow: 0 24px 64px var(--mv-shadow)` is not - the value
 * ends up with two offset sets, is invalid, and the browser drops the whole
 * declaration (the audit's "dialog lost its shadow" defect, P0/D1).
 */
export function scanShadowVars(text) {
  const stripped = stripComments(text)
  const lineOf = (index) => stripped.slice(0, index).split('\n').length
  const fullListVar = /var\(\s*--mv-shadow(?:-lift)?\s*\)/g
  const found = []
  const declaration = /box-shadow\s*:\s*([^;{}]+)/g
  for (const match of stripped.matchAll(declaration)) {
    if (!/var\(\s*--mv-shadow\b/.test(match[1])) continue
    const rest = match[1].replace(fullListVar, ' ').replace(/!important/g, ' ').trim()
    if (rest === '') continue
    found.push({ value: match[1].trim().replace(/\s+/g, ' '), line: lineOf(match.index) })
  }
  return found
}

/**
 * Exports that no other file mentions. `files` is [{path, text}] of every
 * scanned file; `exports` is [{file, name}] from `scanExports`.
 */
export function zeroRefExports(exports, files) {
  const names = new Set(exports.map((entry) => entry.name))
  const used = new Map()
  for (const file of files) {
    const tokens = new Set(maskSource(file.text).match(IDENT_TOKEN) ?? [])
    for (const name of tokens) {
      if (!names.has(name)) continue
      if (!used.has(name)) used.set(name, new Set())
      used.get(name).add(file.path)
    }
  }
  return exports
    .filter((entry) => {
      const users = used.get(entry.name)
      if (users === undefined) return true
      return [...users].every((path) => path === entry.file)
    })
    .map((entry) => `${entry.file}#${entry.name}`)
    .sort()
}

/**
 * Classes no non-css file ever spells out. `definitions` is [{file,name}].
 *
 * A class can also be assembled: `className: 'mv-resize-handle mv-resize-' +
 * axis` and `` `mv-resize-${edge}` `` both apply classes the file never spells
 * in full, so every dynamic prefix is wildcarded instead of being reported.
 */
export function unreferencedClasses(definitions, files) {
  const classes = new Set(definitions.map((entry) => entry.name))
  const used = new Set()
  const prefixes = new Set()
  for (const file of files) {
    if (CSS_FILE.test(file.path)) continue
    const stripped = stripComments(file.text)
    for (const token of stripped.match(CLASS_NAME_TOKEN) ?? []) if (classes.has(token)) used.add(token)
    for (const match of stripped.matchAll(DYNAMIC_CLASS)) prefixes.add(match[1])
  }
  const covered = (name) => [...prefixes].some((prefix) => name.startsWith(prefix))
  return [...classes].filter((name) => !used.has(name) && !covered(name)).sort()
}

/** Added / removed entries between the current run and the frozen baseline. */
export function diffBaseline(current, frozen) {
  const known = new Set(frozen)
  const now = new Set(current)
  return {
    added: current.filter((entry) => !known.has(entry)),
    removed: frozen.filter((entry) => !now.has(entry)),
  }
}

/** Walk `dir` for `.js` / `.mjs` files, skipping generated output. */
async function walk(dir) {
  const found = []
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return found
  }
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      found.push(...(await walk(path)))
    } else if ((entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) && !SKIP_FILES.has(entry.name)) {
      found.push(path)
    }
  }
  return found
}

async function collectSources() {
  const paths = []
  for (const dir of SOURCE_DIRS) paths.push(...(await walk(join(ROOT, dir))))
  for (const file of SOURCE_FILES) {
    try {
      await stat(join(ROOT, file))
      paths.push(join(ROOT, file))
    } catch {
      continue
    }
  }
  const files = []
  for (const absolute of paths) {
    const path = normalise(relative(ROOT, absolute))
    files.push({ path, text: await readFile(absolute, 'utf8'), mtime: (await stat(absolute)).mtimeMs })
  }
  return files
}

async function readBaseline() {
  try {
    return JSON.parse(await readFile(BASELINE_PATH, 'utf8'))
  } catch {
    return null
  }
}

export async function main(argv = process.argv.slice(2)) {
  const update = argv.includes('--update-baseline')
  const report = argv.includes('--report')
  const files = await collectSources()

  const exports = []
  for (const file of files) {
    if (!file.path.startsWith(EXPORT_DIR)) continue
    for (const name of scanExports(file.text)) exports.push({ file: file.path, name })
  }
  const deadExports = zeroRefExports(exports, files)

  const definitions = []
  const nestedShadow = []
  for (const file of files) {
    if (!CSS_FILE.test(file.path)) continue
    for (const entry of scanCssClasses(file.text)) definitions.push({ file: file.path, name: entry.name })
    for (const entry of scanShadowVars(file.text)) nestedShadow.push(`${file.path}:${entry.line} .${entry.value}`)
  }
  const deadClasses = unreferencedClasses(definitions, files)
  const uniqueClasses = new Set(definitions.map((entry) => entry.name))

  const current = {
    generatedAt: new Date().toISOString(),
    counts: { exports: exports.length, zeroRefExports: deadExports.length, cssClasses: uniqueClasses.size, deadCssClasses: deadClasses.length, nestedShadowVars: nestedShadow.length },
    zeroRefExports: deadExports,
    deadCssClasses: deadClasses,
    nestedShadowVars: nestedShadow.sort(),
  }

  if (update) {
    await writeFile(BASELINE_PATH, `${JSON.stringify(current, null, 2)}\n`, 'utf8')
    console.log(
      `dead-code baseline: frozen ${deadExports.length} zero-ref export(s), ${deadClasses.length} unreferenced class(es), ${nestedShadow.length} nested shadow var(s) at ${current.generatedAt}`,
    )
    return
  }

  if (report) {
    console.log(`\nzero-ref exports (${deadExports.length}/${exports.length}):`)
    for (const entry of deadExports) console.log(`  ${entry}`)
    console.log(`\nunreferenced css classes (${deadClasses.length}/${uniqueClasses.size}):`)
    for (const name of deadClasses) console.log(`  ${name}`)
    console.log(`\nnested shadow vars (${nestedShadow.length}):`)
    for (const entry of nestedShadow) console.log(`  ${entry}`)
  }

  const frozen = await readBaseline()
  if (frozen === null) {
    console.error('dead-code: scripts/dead-code-baseline.json is missing -run --update-baseline once and commit the result')
    process.exitCode = 1
    return
  }

  const sections = [
    ['zero-ref export', 'zeroRefExports', deadExports],
    ['unreferenced css class', 'deadCssClasses', deadClasses],
    ['nested shadow var', 'nestedShadowVars', nestedShadow],
  ]
  const failures = []
  for (const [label, key, list] of sections) {
    const diff = diffBaseline(list, frozen[key] ?? [])
    for (const entry of diff.added) failures.push(`${label}: ${entry}`)
    for (const entry of diff.removed) console.warn(`dead-code: STALE ${label} ${entry} - the gate no longer sees it; drop the entry with --update-baseline`)
  }

  if (failures.length > 0) {
    console.error(`\ndead-code: ${failures.length} new violation(s)`)
    for (const failure of failures) console.error(`  FAIL ${failure}`)
    console.error('Wire the symbol/class up, delete it, or (for accepted debt) re-freeze with --update-baseline.')
    process.exitCode = 1
    return
  }
  console.log(
    `dead-code: nothing new · ${deadExports.length} zero-ref export(s), ${deadClasses.length} unreferenced class(es), ${nestedShadow.length} nested shadow var(s) all baselined`,
  )
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) await main()
