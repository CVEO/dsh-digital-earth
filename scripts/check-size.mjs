#!/usr/bin/env node
/**
 * Architecture guard: keep authored modules small enough to stay reviewable.
 *
 * The v1.x tree was two mega-files (index.js 5k lines, client.js 7.4k lines) and
 * every later change landed in them, which is how the plugin turned into a pile.
 * Lines alone are a poor proxy: a 400-line file of 200-character JSX lines is
 * bigger than an 800-line file of one-liners, and one 700-line function inside a
 * 900-line file is exactly as unreviewable as the file it hides in. So every
 * authored file is measured on THREE axes:
 *
 *   bytes   — stat() size, the thing that actually costs the bundle and the eye;
 *   lines   — the classic split signal;
 *   function— the longest single function body (bracket-balanced scan), so the
 *             v1.x "one 753-line function" defect cannot come back unnoticed.
 *
 * Budgets are per-file (a directory budget is applied to each file under it).
 * Generated artifacts (client.js) are exempt: they are build output.
 *
 * Output is deliberately short: only exceptions, near-limit files and failures
 * are printed, plus a one-line summary. `--list-exceptions` dumps the frozen
 * debts; a test imports the pure helpers below (`evaluateFile`) to prove the
 * byte / line / function axes each fail on their own.
 *
 * Run: node scripts/check-size.mjs
 */
import { readdir, readFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../', import.meta.url))

const KB = 1024

/**
 * Directory -> budget for each authored file under it.
 *
 * The client ceiling is 900 lines / 100 KB. It was not raised for the v1.8.0
 * audit: the two files that crossed it (`ui/css.js`, `ui/parse-controller.js`)
 * carry dated EXCEPTIONS instead, and every exception is a debt the gate keeps
 * pointing at rather than a budget change. Anything at or above 97% of a budget
 * is also reported as near-limit, so a file approaching the ceiling is visible
 * before it trips.
 */
export const DIR_BUDGETS = [
  { dir: 'src/host', maxBytes: 96 * KB, maxLines: 600 },
  { dir: 'src/client', maxBytes: 100 * KB, maxLines: 900 },
]

/** Files that must stay small on their own (boot / build glue). */
export const FILE_BUDGETS = [
  { file: 'index.js', maxBytes: 8 * KB, maxLines: 80 },
  { file: 'scripts/build-client.mjs', maxBytes: 16 * KB, maxLines: 200 },
]

/** Longest acceptable single function body. */
export const FUNCTION_BUDGET = 400

/**
 * Time-boxed exceptions for a file that is mid-decomposition. Both caps are FROZEN
 * at the measured size when the entry was written — no headroom, no percentage
 * slack — so the file cannot grow by a single line without turning the gate red.
 * Once it shrinks the entry must be lowered with it (the gate warns otherwise),
 * and an `expires` date is mandatory for every real entry: after that date the
 * exception fails the gate, so it is a deadline rather than a parking space.
 * `expires` stays optional only so synthetic test entries stay valid.
 */
export const EXCEPTIONS = new Map([
  [
    'src/client/viewer/ViewerSurface.js',
    {
      bytes: 135253,
      maxBytes: 135253,
      lines: 2842,
      maxLines: 2842,
      expires: '2027-06-30',
      note: 'M3 scene-runtime extraction is still in progress (audit §六). The v1.8.0 audit slices landed in viewer/toast-queue.js, viewer/measure-session.js, viewer/layer-removal.js and viewer/viewport-keys.js; next slice: recent-directories menu wiring. Every landed slice lowers these caps.',
    },
  ],
  [
    'src/client/ui/css.js',
    {
      bytes: 101309,
      maxBytes: 101309,
      lines: 902,
      maxLines: 902,
      expires: '2027-06-30',
      note: 'Single base stylesheet: one rule per line with no helper abstraction (audit §六). The scheduled slice is the scene-chrome block (compass/attribution/credits, ~40 lines in css.js:41-48) into ui/scene-css.js, and the analysis-card block into ui/analysis-css.js; both are blocked on the token audit so a rule does not land in two sheets.',
    },
  ],
  [
    'src/client/ui/parse-controller.js',
    {
      bytes: 39803,
      maxBytes: 39803,
      lines: 976,
      maxLines: 976,
      expires: '2027-06-30',
      note: 'Nine block factories already extracted (createParseState … createActionsBlock); the remaining debt is the queue/actions tail merged with the panel wiring. The scheduled slice is createSnapshotBlock + the vision queue into ui/parse-snapshot.js once the vision CSS split lands.',
    },
  ],
])

/**
 * Functions already over FUNCTION_BUDGET. Keyed `path#name`, capped at exactly the
 * measured length when the entry was written: no headroom, so a pinned function
 * cannot grow by one line. Same ratchet as EXCEPTIONS — the gate warns when a
 * pinned function shrinks below its frozen length or disappears, so the debt list
 * cannot quietly outlive the debt.
 *
 * `expires` is mandatory, same date as the file exceptions: a pinned function is a
 * debt with a deadline, not a permanent licence to grow. The split schedule lives
 * in `_audit_2026-12-06/REMEDIATION-MAP.md` §13.3.
 */
const FUNCTION_EXCEPTION_EXPIRES = '2027-06-30'

export const FUNCTION_EXCEPTIONS = new Map([
  ['src/client/viewer/ViewerSurface.js#ViewerSurface', 2720],
  ['src/client/scene/selection-tools.js#createSelectionSession', 598],
  ['src/client/analysis/engine.js#analyzeProfile', 577],
  ['src/client/ui/compare-panel.js#ComparePanel', 553],
  ['src/client/ui/selection-overlay.js#SelectionOverlay', 503],
  ['src/client/ui/layers-surface.js#LayersSurface', 500],
  ['src/client/ui/vector-card.js#VectorCard', 495],
  ['src/client/scene/instance-segment.js#segmentInstances', 472],
  ['src/client/scene/annotation-editor.js#createAnnotationEditor', 441],
  ['src/client/ui/cards.js#ShaderWorkbench', 438],
  ['src/client/scene/vector-renderer.js#createVectorRenderer', 438],
  ['src/client/scene/command-bridge.js#createCommandBridge', 434],
  ['src/client/scene/extension-bridge.js#createExtensionBridge', 434],
  ['src/client/ui/add-layer-dialog.js#AddLayerDialog', 425],
  ['src/client/ui/dialogs.js#SourcesDialog', 425],
  ['src/client/scene/profile-edit.js#createProfileEdit', 420],
].map(([key, lines]) => [key, { lines, maxLines: lines, expires: FUNCTION_EXCEPTION_EXPIRES }]))

/** Share of a budget at which a file is reported as close to the limit. */
const NEAR_LIMIT = 0.97

/**
 * Rewrite strings, template literals, comments and regex literals to spaces,
 * keeping every newline and every offset. The result can be bracket-scanned
 * without being fooled by a brace inside a message or a commented-out body.
 *
 * Deliberately conservative: a construct this cannot recognise (an exotic regex
 * after an identifier, a nested template edge case) only ever makes the scan see
 * LESS structure, which makes it skip a function instead of inventing one.
 */
export function maskSource(text) {
  const out = text.split('')
  const n = out.length
  const blank = (from, to) => {
    for (let k = from; k < to && k < n; k += 1) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' '
  }
  const stack = []
  const regexKeywords = new Set([
    'return', 'typeof', 'instanceof', 'case', 'in', 'of', 'new', 'delete', 'void', 'throw', 'do', 'else', 'yield', 'await',
  ])
  const previousSignificant = (from) => {
    let k = from - 1
    while (k >= 0 && /\s/.test(out[k])) k -= 1
    return k
  }
  const previousWord = (from) => {
    let k = from
    while (k >= 0 && /[\w$]/.test(out[k])) k -= 1
    return out.slice(k + 1, from + 1).join('')
  }
  const findRegexEnd = (from) => {
    let inClass = false
    for (let k = from; k < n; k += 1) {
      const c = out[k]
      if (c === '\\') { k += 1; continue }
      if (c === '\n') return -1
      if (c === '[') inClass = true
      else if (c === ']') inClass = false
      else if (c === '/' && !inClass) return k
    }
    return -1
  }
  let i = 0
  while (i < n) {
    const ch = out[i]
    const next = out[i + 1]
    if (stack[stack.length - 1] === 'template') {
      if (ch === '\\') { blank(i, i + 2); i += 2; continue }
      if (ch === '$' && next === '{') { stack.push('expr'); blank(i, i + 2); i += 2; continue }
      if (ch === '`') { stack.pop(); blank(i, i + 1); i += 1; continue }
      blank(i, i + 1)
      i += 1
      continue
    }
    if (stack[stack.length - 1] === 'expr' && ch === '}') { stack.pop(); blank(i, i + 1); i += 1; continue }
    if (ch === '/' && next === '/') {
      let k = i
      while (k < n && out[k] !== '\n') k += 1
      blank(i, k)
      i = k
      continue
    }
    if (ch === '/' && next === '*') {
      let k = i + 2
      while (k < n && !(out[k] === '*' && out[k + 1] === '/')) k += 1
      blank(i, Math.min(k + 2, n))
      i = Math.min(k + 2, n)
      continue
    }
    if (ch === "'" || ch === '"') {
      const quote = ch
      let k = i + 1
      while (k < n) {
        if (out[k] === '\\') { k += 2; continue }
        if (out[k] === quote) { k += 1; break }
        if (out[k] === '\n') break
        k += 1
      }
      blank(i, k)
      i = k
      continue
    }
    if (ch === '`') { stack.push('template'); blank(i, i + 1); i += 1; continue }
    if (ch === '/') {
      const prev = previousSignificant(i)
      const prevChar = prev >= 0 ? out[prev] : ''
      const isRegexStart =
        prev < 0 ||
        /[(,=:[!&|?{};+\-*%<>~]/.test(prevChar) ||
        (/[\w$]/.test(prevChar) && regexKeywords.has(previousWord(prev)))
      if (isRegexStart) {
        const end = findRegexEnd(i + 1)
        if (end > 0) { blank(i, end + 1); i = end + 1; continue }
      }
    }
    i += 1
  }
  return out.join('')
}

/** Offset -> 1-based line number for an already masked source. */
function lineIndex(masked) {
  const newlines = []
  for (let i = 0; i < masked.length; i += 1) if (masked[i] === '\n') newlines.push(i)
  return (offset) => {
    let lo = 0
    let hi = newlines.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (newlines[mid] < offset) lo = mid + 1
      else hi = mid
    }
    return lo + 1
  }
}

const FUNCTION_DECL = /(?:^|\s)(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g
const FUNCTION_ASSIGN = /(?:^|\s)(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\s*)?\(/g

/** Match a `{` with its `}` in masked source; -1 if the braces do not balance. */
function matchBrace(masked, from) {
  let depth = 0
  for (let i = from; i < masked.length; i += 1) {
    if (masked[i] === '{') depth += 1
    else if (masked[i] === '}') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/**
 * Longest functions in one authored source. Only `function name(...) {` and
 * `const name = (...) => {` forms are measured (plus async variants); anything
 * whose braces do not balance is skipped rather than guessed. False negatives
 * are fine here — a gate must never block on its own parser failure.
 */
export function scanFunctions(text) {
  const masked = maskSource(text)
  const lineOf = lineIndex(masked)
  const starts = []
  for (const re of [FUNCTION_DECL, FUNCTION_ASSIGN]) {
    re.lastIndex = 0
    let match
    while ((match = re.exec(masked))) starts.push({ name: match[1], at: match.index, assign: re === FUNCTION_ASSIGN })
  }
  const functions = []
  for (const start of starts) {
    const open = masked.indexOf('(', start.at)
    if (open < 0) continue
    let depth = 0
    let close = -1
    for (let i = open; i < masked.length; i += 1) {
      if (masked[i] === '(') depth += 1
      else if (masked[i] === ')') {
        depth -= 1
        if (depth === 0) { close = i; break }
      }
    }
    if (close < 0) continue
    let body = close + 1
    if (start.assign) {
      while (body < masked.length && /\s/.test(masked[body])) body += 1
      if (masked[body] === '=' && masked[body + 1] === '>') body += 2
      else continue
    }
    while (body < masked.length && /\s/.test(masked[body])) body += 1
    if (masked[body] !== '{') continue
    const end = matchBrace(masked, body)
    if (end < 0) continue
    const startLine = lineOf(start.at)
    const endLine = lineOf(end)
    functions.push({ name: start.name, startLine, endLine, lines: endLine - startLine + 1 })
  }
  return functions
}

const pct = (value, max) => `${((value / max) * 100).toFixed(1)}%`

/**
 * Evaluate one authored file against the three axes.
 *
 * Pure on purpose: the gate passes real files in, the tests pass synthetic ones,
 * so a byte overrun, a line overrun and a single-function overrun are each
 * provable without touching src/.
 */
export function evaluateFile(file, config) {
  const {
    path,
    bytes,
    lines,
    text = '',
    dirBudgets = DIR_BUDGETS,
    fileBudgets = FILE_BUDGETS,
    exceptions = EXCEPTIONS,
    functionBudget = FUNCTION_BUDGET,
    functionExceptions = FUNCTION_EXCEPTIONS,
  } = { ...config, ...file }
  const fileRule = fileBudgets.find((rule) => rule.file === path)
  const dirRule = dirBudgets.find((rule) => path.startsWith(`${rule.dir}/`))
  const rule = fileRule ?? dirRule
  if (!rule) return { checked: false, failures: [], warnings: [], exceptions: [] }

  const override = exceptions.get(path) ?? null
  const maxBytes = override?.maxBytes ?? rule.maxBytes
  const maxLines = override?.maxLines ?? rule.maxLines
  const failures = []
  const warnings = []
  const exceptionRows = []

  if (bytes > maxBytes) failures.push(`bytes ${bytes} > ${maxBytes} (${pct(bytes, maxBytes)})  ${path}`)
  if (lines > maxLines) failures.push(`lines ${lines} > ${maxLines} (${pct(lines, maxLines)})  ${path}`)
  if (override?.expires && Date.parse(`${override.expires}T00:00:00Z`) <= Date.now()) {
    failures.push(`exception expired on ${override.expires} — land the extraction or re-justify it  ${path}`)
  }
  if (override) {
    exceptionRows.push({ kind: 'file', path, expires: override.expires, detail: `${path}  bytes ${bytes}/${maxBytes} (${pct(bytes, maxBytes)})  lines ${lines}/${maxLines}` })
    if (bytes < override.bytes) warnings.push(`${path}: ${bytes} B is below the frozen ${override.bytes} B debt — lower the exception`)
    if (lines < override.lines) warnings.push(`${path}: ${lines} lines is below the frozen ${override.lines} lines — lower the exception`)
  } else if (dirRule && (bytes >= maxBytes * NEAR_LIMIT || lines >= maxLines * NEAR_LIMIT)) {
    warnings.push(`${path}: ${pct(bytes, maxBytes)} of its byte budget, ${pct(lines, maxLines)} of its line budget`)
  }

  const functions = scanFunctions(text)
  const seen = new Set()
  for (const fn of functions.sort((a, b) => b.lines - a.lines)) {
    const key = `${path}#${fn.name}`
    if (fn.lines <= functionBudget || seen.has(key)) continue
    seen.add(key)
    const pinned = functionExceptions.get(key) ?? null
    const limit = pinned?.maxLines ?? functionBudget
    if (pinned?.expires && Date.parse(`${pinned.expires}T00:00:00Z`) <= Date.now()) {
      failures.push(`function exception expired on ${pinned.expires} — split the function or re-justify it  ${path}:${fn.startLine}`)
    }
    if (fn.lines > limit) {
      const why = pinned ? `grew past its frozen ${limit}-line exception` : `> function budget ${functionBudget}`
      failures.push(`function ${fn.name} is ${fn.lines} lines ${why}  ${path}:${fn.startLine}`)
    } else if (pinned) {
      exceptionRows.push({ kind: 'function', path, name: fn.name, expires: pinned.expires, detail: `${fn.lines}/${limit} lines (${pct(fn.lines, limit)})  ${path}:${fn.startLine}` })
      if (fn.lines < pinned.lines) warnings.push(`${path}#${fn.name}: ${fn.lines} lines is below the frozen ${pinned.lines} — lower the exception`)
    }
  }
  return { checked: true, failures, warnings, exceptions: exceptionRows }
}

const normalise = (path) => path.split(sep).join('/')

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
    if (entry.isDirectory()) found.push(...(await walk(path)))
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) found.push(path)
  }
  return found
}

/** Every authored file the gate covers, with the three measurements. */
export async function collectFiles(root = ROOT, dirBudgets = DIR_BUDGETS, fileBudgets = FILE_BUDGETS) {
  const files = []
  const read = async (path) => {
    const text = await readFile(join(root, normalise(path)), 'utf8')
    return { path: normalise(path), bytes: Buffer.byteLength(text), lines: text.split('\n').length, text }
  }
  for (const { dir } of dirBudgets) {
    for (const absolute of await walk(join(root, dir))) files.push(await read(relative(root, absolute)))
  }
  for (const { file } of fileBudgets) {
    try {
      files.push(await read(file))
    } catch {
      continue
    }
  }
  return files
}

export async function main(argv = process.argv.slice(2)) {
  const files = await collectFiles()
  const failures = []
  const warnings = []
  const exceptionRows = []
  const pinned = new Set()
  for (const file of files) {
    const result = evaluateFile(file)
    failures.push(...result.failures)
    warnings.push(...result.warnings)
    exceptionRows.push(...result.exceptions)
    for (const fn of scanFunctions(file.text)) pinned.add(`${file.path}#${fn.name}`)
  }

  // Exceptions that no longer describe reality are debt the list forgot to retire.
  for (const [key, entry] of FUNCTION_EXCEPTIONS) {
    if (pinned.has(key)) continue
    warnings.push(`${key}: frozen as a ${entry.lines}-line exception but no longer found — remove the entry`)
  }
  for (const [path, entry] of EXCEPTIONS) {
    if (!files.some((file) => file.path === path)) warnings.push(`${path}: frozen exception but the file is gone — remove the entry`)
    else if (entry.note === undefined) warnings.push(`${path}: exception has no note explaining why it is allowed`)
  }

  if (argv.includes('--list-exceptions')) {
    for (const row of exceptionRows) {
      const label = row.kind === 'function' ? `function ${row.name}` : 'file'
      const expiry = row.expires ? `  expires ${row.expires}` : ''
      console.log(`EXC  ${label.padEnd(12)} ${row.detail}${expiry}`)
    }
  }

  for (const warning of warnings) console.warn(`size guard: ${warning}`)

  if (failures.length > 0) {
    console.error(`\nsize guard: ${failures.length} size violation(s)`)
    for (const failure of failures) console.error(`  FAIL ${failure}`)
    console.error('Split the file (or the function) into modules instead of growing it.')
    process.exitCode = 1
    return
  }
  const scope = `${files.length} authored files, ${pinned.size} functions`
  console.log(
    `size guard: ${scope} inside budget · ${EXCEPTIONS.size} file + ${FUNCTION_EXCEPTIONS.size} function time-boxed exception(s) · --list-exceptions for the details`,
  )
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) await main()
