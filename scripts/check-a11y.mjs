/**
 * scripts/check-a11y.mjs —interaction-accessibility gate.
 *
 * These are the invariants the panel keeps getting wrong when a new surface is
 * added, so they are checked mechanically instead of trusted to review:
 *
 *   1. no blocking `window.confirm/prompt/alert` (they steal host focus);
 *   2. modal surfaces carry `role="dialog"` + `aria-modal` + an accessible name
 *      (`aria-label` or `aria-labelledby`) and use the shared `useDialogA11y`
 *      hook for the focus trap / Escape / focus restore;
 *   3. transient feedback (toast) is announced with `role="status"` + `aria-live`;
 *   4. menus expose `role="menu"` and only carry legal menu children
 *      (menuitem / menuitemcheckbox / menuitemradio / group / separator);
 *   5. the keyboard focus ring exists for the core controls;
 *   6. the right dock has one navigation level (no duplicate tab strip);
 *   7. the resize separator announces value + range;
 *   8. one shared escape stack;
 *   9. no blocking native confirmation paths.
 *
 * Checks 2 and 4 ratchet against `scripts/a11y-baseline.json`: the stock
 * violations were frozen when the gate landed (the audit's E2/E4 findings), a
 * NEW violation fails the gate, and a baseline entry that is gone only warns
 * (concurrent edits may fix or rename these surfaces before the next freeze).
 * `--update-baseline` re-freezes the current state, `--report` prints the full
 * list with line numbers.
 *
 * Run: node scripts/check-a11y.mjs [--update-baseline] [--report]
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { maskSource } from './check-size.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const clientDir = join(root, 'src/client')
const BASELINE_PATH = join(root, 'scripts/a11y-baseline.json')

/** Menu children that carry a role of their own are legal. */
export const LEGAL_MENU_ROLES = ['menuitem', 'menuitemcheckbox', 'menuitemradio', 'group', 'separator']
/** Pass-through wrappers stay legal: they are not interactive items themselves
 * and the items they wrap are checked as well. */
export const PASS_THROUGH_MENU_ROLES = ['none', 'presentation']

export function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full)
  }
  return out
}

export function collectFiles(baseDir = clientDir) {
  return walk(baseDir).map((file) => ({
    rel: relative(root, file).replaceAll('\\', '/'),
    text: readFileSync(file, 'utf8'),
  }))
}

export function lineOf(text, index) {
  return text.slice(0, index).split('\n').length
}

/** The `{ ... }` object literal that contains `index`, found on masked source
 * so braces inside strings cannot unbalance the walk. */
export function objectAt(masked, index) {
  let depth = 0
  for (let i = index - 1; i >= 0; i -= 1) {
    if (masked[i] === '}') depth += 1
    else if (masked[i] === '{') {
      if (depth === 0) {
        const end = closingBrace(masked, i)
        return end === -1 ? null : { start: i, end }
      }
      depth -= 1
    }
  }
  return null
}

function closingBrace(masked, open) {
  let depth = 0
  for (let i = open; i < masked.length; i += 1) {
    if (masked[i] === '{') depth += 1
    else if (masked[i] === '}') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/** The `(`/`)` span of the `h(...)` call that owns the object starting at
 * `objectStart`, or null when the props are not an inline `h()` argument. */
export function callAround(masked, objectStart) {
  let depth = 0
  for (let i = objectStart - 1; i >= 0; i -= 1) {
    const char = masked[i]
    if (char === ')') depth += 1
    else if (char === '(') {
      if (depth === 0) {
        let j = i - 1
        while (j >= 0 && /\s/.test(masked[j])) j -= 1
        if (masked[j] !== 'h') return null
        const close = closingParen(masked, i)
        return close === -1 ? null : { start: i, end: close }
      }
      depth -= 1
    }
  }
  return null
}

function closingParen(masked, open) {
  let depth = 0
  for (let i = open; i < masked.length; i += 1) {
    if (masked[i] === '(') depth += 1
    else if (masked[i] === ')') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/** C1: a camera flight that ignores `prefers-reduced-motion` keeps animating for
 * users who asked the OS to stop motion. Every `duration:` in a module that flies
 * the camera must therefore be `motionDuration(...)` — directly, or through a
 * local constant whose initialiser consults motionDuration/prefersReducedMotion
 * (the two valid styles in scene/frame.js and scene/bookmarks.js). Bare
 * `flightDuration(...)` is NOT enough: it sizes the animation but never disables
 * it. No baseline: this list must stay empty. */
export function scanUngatedFlights(files) {
  const found = []
  const flightSource = /\b(?:flyTo|flyToBoundingSphere|zoomTo|flyToCartographic|flyToBookmark)\b/
  for (const file of files) {
    if (!flightSource.test(file.text)) continue
    // Scan the comment-stripped source: motion.js documents the rule in prose and
    // a comment must never be able to satisfy or trip a gate.
    const masked = maskSource(file.text)
    for (const match of masked.matchAll(/\bduration:\s*([^,}\n]+)/g)) {
      const value = match[1].trim()
      if (/^motionDuration\(/.test(value)) continue
      if (/^[A-Za-z_$][\w$]*$/.test(value)) {
        const declaration = new RegExp(`(?:const|let|var)\\s+${value}\\s*=\\s*[^\\n]*(?:\\n[^\\n]*){0,3}`)
        const window = declaration.exec(masked)?.[0] ?? ''
        if (/motionDuration\(|prefersReducedMotion\(/.test(window)) continue
      }
      found.push({ rel: file.rel, line: lineOf(file.text, match.index), value })
    }
  }
  return found
}

const readRole = (props) => /\brole:\s*'([a-z]+)'/.exec(props)?.[1] ?? null

/** The props object of `h('tag', { ... })` starting right after the tag string,
 * or null when the element takes no object props. */
export function propsAfterTag(text, masked, afterTag) {
  let i = afterTag
  while (i < text.length && /\s/.test(text[i])) i += 1
  if (text[i] !== ',') return null
  i += 1
  while (i < text.length && /\s/.test(text[i])) i += 1
  if (text[i] !== '{') return null
  return objectAt(masked, i + 1)
}

/** True when the dialog element sits inside a `mv-modal` backdrop, i.e. it is a
 * modal dialog and must carry aria-modal. A non-modal dialog (floating details
 * surface) declares role=dialog without aria-modal, which is valid ARIA. */
export function isModalOverlay(text, masked, object) {
  const call = callAround(masked, object.start)
  if (!call) return false
  const parent = objectAt(masked, call.start)
  if (!parent) return false
  return /mv-modal/.test(text.slice(parent.start, parent.end + 1))
}

/** Modal surfaces that do not expose an accessible name. A surface counts as a
 * modal when it declares `role: 'dialog'` or `aria-modal`; the `mv-modal` div
 * around it is the backdrop (no role, nothing to announce). Audit E2:
 * dialogs.js health + scan dialogs. */
export function scanUnlabelledModals(files) {
  const found = []
  const candidate = /role:\s*'dialog'|'aria-modal'/g
  for (const file of files) {
    const masked = maskSource(file.text)
    const seen = new Set()
    for (const match of file.text.matchAll(candidate)) {
      const object = objectAt(masked, match.index)
      if (!object || seen.has(object.start)) continue
      seen.add(object.start)
      const props = file.text.slice(object.start, object.end + 1)
      const missing = []
      if (isModalOverlay(file.text, masked, object) && !/'aria-modal'|aria-modal:/.test(props)) missing.push('aria-modal')
      if (!/'aria-label'\s*:|'aria-labelledby'\s*:/.test(props)) missing.push('aria-label|aria-labelledby')
      if (missing.length === 0) continue
      found.push({
        rel: file.rel,
        line: lineOf(file.text, match.index),
        missing,
        snippet: props.replace(/\s+/g, ' ').slice(0, 96),
      })
    }
  }
  return found
}

/** Legal menu children. A menu is either an element that owns `role: 'menu'`
 * (its children are scanned in place) or an item list built in a module that
 * renders `MenuItem`s (items pushed / mapped into that list). */
export function scanIllegalMenuChildren(files) {
  const found = []
  const seen = new Set()
  const push = (file, index, tag, props, reason) => {
    const key = `${file.rel}:${index}`
    if (seen.has(key)) return
    seen.add(key)
    found.push({
      rel: file.rel,
      line: lineOf(file.text, index),
      tag,
      reason,
      snippet: props.replace(/\s+/g, ' ').slice(0, 96),
    })
  }
  const allText = files.map((file) => file.text).join('\n')

  for (const file of files) {
    const masked = maskSource(file.text)
    const menuBuilder = file.text.includes('MenuItem')
    const regions = []

    // (a) children of the element that owns role="menu"
    for (const match of file.text.matchAll(/role:\s*'menu'/g)) {
      const object = objectAt(masked, match.index)
      if (!object) continue
      const call = callAround(masked, object.start)
      if (!call) continue
      regions.push({ start: object.end + 1, end: call.end })
    }
    // (b) item lists assembled in a menu-builder module
    if (menuBuilder) {
      for (const match of file.text.matchAll(/\b(?:items\.push\(\s*|^\s*)h\(\s*'/gm)) {
        const index = match.index + match[0].indexOf('h(')
        if (regions.some((region) => index >= region.start && index < region.end)) continue
        regions.push({ start: index, end: index + 1 })
      }
    }

    for (const region of regions) {
      const slice = file.text.slice(region.start, region.end)
      for (const match of slice.matchAll(/\bh\(\s*(['"])([a-zA-Z][\w-]*)\1/g)) {
        const tag = match[2]
        if (tag !== tag.toLowerCase()) continue
        const index = region.start + match.index
        const maskedTag = masked.slice(index, index + 40)
        if (!maskedTag.startsWith('h(')) continue
        const propsAt = index + match[0].length
        const object = propsAfterTag(file.text, masked, propsAt)
        if (!object) continue
        const props = file.text.slice(object.start, object.end + 1)
        const role = readRole(props)
        if (role !== null && [...LEGAL_MENU_ROLES, ...PASS_THROUGH_MENU_ROLES].includes(role)) continue
        if (tag === 'hr' && role === null) continue
        push(file, index, tag, props, role === null ? 'no menu role' : `role="${role}" is not a legal menu child`)
      }
    }
  }

  // A menu part that is styled as a section label / separator must not be a
  // bare element: those two hooks have no role, so nothing is announced.
  for (const file of files) {
    const menuBuilder = file.text.includes('MenuItem')
    if (!menuBuilder) continue
    const masked = maskSource(file.text)
    for (const match of file.text.matchAll(/\bh\(\s*(['"])([a-zA-Z][\w-]*)\1/g)) {
      const tag = match[2]
      if (tag !== tag.toLowerCase()) continue
      const index = match.index
      const propsAt = index + match[0].length
      const object = propsAfterTag(file.text, masked, propsAt)
      if (!object) continue
      const props = file.text.slice(object.start, object.end + 1)
      if (!/mv-menu-section|mv-sep\b/.test(props)) continue
      const role = readRole(props)
      if (role !== null && [...LEGAL_MENU_ROLES, ...PASS_THROUGH_MENU_ROLES].includes(role)) continue
      push(file, index, tag, props, role === null ? 'menu section/separator without a role' : `role="${role}" is not a legal menu child`)
    }
  }

  return found.sort((a, b) => (a.rel === b.rel ? a.line - b.line : a.rel.localeCompare(b.rel)))
}

/**
 * The core controls keep a visible keyboard focus ring. `css.js` is the entry
 * point of the stylesheet only - it may re-export per-feature `*-css.js`
 * modules - so the ring is looked up across every client file, and a single
 * root-scoped rule (`:where(button,input,select,textarea,summary)`) counts as
 * full coverage. Returns the file that carries it, or `null`.
 */
export function findFocusRing(files) {
  const ring = /:focus-visible\s*\{[^}]*outline:\s*2px/
  const covers = /:where\([^)]*\bbutton\b|\.mv-(?:btn|icon-btn):focus-visible/
  return files.find((file) => ring.test(file.text) && covers.test(file.text)) ?? null
}

const baselineKey = (kind, entry) => `${kind}:${entry.rel}:${entry.snippet}`
/** Baseline arrays are plural, their key prefixes singular. */
const BASELINE_PREFIX = { modals: 'modal', menuChildren: 'menu' }

function readBaseline() {
  try {
    return JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
  } catch {
    return null
  }
}

export function main(argv = []) {
  const files = collectFiles()
  const allText = files.map((file) => file.text).join('\n')
  const problems = []
  let dialogCount = 0

  // 1) Blocking native dialogs have no place inside the embedded panel.
  for (const file of files) {
    for (const match of file.text.matchAll(/\bwindow\.(confirm|prompt|alert)\s*\(/g)) {
      problems.push(`${file.rel} calls window.${match[1]}() —use the panel dialog instead`)
    }
  }

  // 2) Every modal dialog body must be marked and must use the shared a11y hook.
  const dialogs = files.filter((file) => file.rel.includes('/ui/dialogs.js') || file.rel.includes('/ui/confirm-dialog.js'))
  const dialogBodies = allText.match(/role: 'dialog'/g) ?? []
  dialogCount = dialogBodies.length
  if (dialogBodies.length === 0) problems.push('no role=dialog surface found in src/client')
  if (!allText.includes("import { useDialogA11y } from './use-dialog-a11y.js'")) {
    problems.push('the shared useDialogA11y hook is not imported by any dialog module')
  }
  for (const file of dialogs) {
    const bodies = file.text.match(/role: 'dialog'/g) ?? []
    const modals = file.text.match(/'aria-modal':\s*'?true'?/g) ?? []
    if (bodies.length !== modals.length) {
      problems.push(`${file.rel}: ${bodies.length} role=dialog vs ${modals.length} aria-modal`)
    }
    if (bodies.length > 0 && !file.text.includes('useDialogA11y')) {
      problems.push(`${file.rel}: dialog does not use useDialogA11y (focus trap/Escape/restore)`)
    }
  }

  // 3) Toast announcements.
  if (!/role: 'status'[^}]*'aria-live': 'polite'/.test(allText.replace(/\n/g, ' '))) {
    problems.push('the toast is not announced (role="status" + aria-live="polite")')
  }

  // 4) Menus.
  if (!allText.includes("role: 'menu'")) problems.push('no role=menu surface found')
  const menuOwners = files.filter((file) => file.text.includes("role: 'menu'"))
  for (const file of menuOwners) {
    if (!file.text.includes('MenuItem') && !file.text.includes("role: 'menuitem'")) {
      problems.push(`${file.rel}: role=menu surface has no menu items`)
    }
  }

  // 5) One navigation level: the toolbar quick group switches destinations, so
  // the dock body must not repeat it as a tablist or offer a second collapse
  // action; hiding the whole console is the chrome control. It keeps exactly one
  // visible tabpanel, each panel named.
  const dockSource = files.find((file) => file.rel.endsWith('/ui/panel-rail.js'))?.text ?? ''
  for (const marker of ["role: 'tabpanel'", "'aria-label': tabLabel(t, panel.id)", 'mv-dock-body']) {
    if (!dockSource.includes(marker)) problems.push(`right dock misses ${marker}`)
  }
  if (dockSource.includes("role: 'tablist'") || dockSource.includes("role: 'tab'")) {
    problems.push('right dock still renders a second tab navigation; the topbar quick group is the only switcher')
  }
  if (dockSource.includes("dock.collapse")) {
    problems.push('right dock must not keep a panel-only collapse control')
  }
  if ((dockSource.match(/role: 'tabpanel'/g) ?? []).length !== 1) {
    problems.push('right dock must render one tabpanel template')
  }

  // 6) Resize separators announce their current value and range.
  const resizableSource = files.find((file) => file.rel.endsWith('/ui/resizable.js'))?.text ?? ''
  for (const marker of ["role: 'separator'", "'aria-valuemin'", "'aria-valuemax'", "'aria-valuenow'"]) {
    if (!resizableSource.includes(marker)) problems.push(`resize handle misses ${marker}`)
  }

  // 7) Escape is owned by one stack module; dialogs keep their capture hook.
  if (!files.some((file) => file.rel.endsWith('/ui/escape-stack.js'))) problems.push('the shared escape stack is missing')

  // 8) Focus rings for the core controls.
  if (findFocusRing(files) === null) {
    problems.push('no client stylesheet gives the core controls a :focus-visible outline ring')
  }

  // 9) Modal surfaces are named, menu children are legal (ratcheted, see head).
  const modalViolations = scanUnlabelledModals(files)
  const menuViolations = scanIllegalMenuChildren(files)
  // 10) Reduced motion covers every camera flight. Hard gate, no baseline.
  const ungatedFlights = scanUngatedFlights(files)
  for (const entry of ungatedFlights) {
    problems.push(`${entry.rel}:${entry.line}: camera flight duration is not reduced-motion gated —${entry.value}`)
  }
  const updateBaseline = argv.includes('--update-baseline')
  const report = argv.includes('--report')

  if (updateBaseline) {
    const payload = {
      generatedAt: new Date().toISOString(),
      counts: { modals: modalViolations.length, menuChildren: menuViolations.length },
      modals: modalViolations.map((entry) => baselineKey('modal', entry)).sort(),
      menuChildren: menuViolations.map((entry) => baselineKey('menu', entry)).sort(),
    }
    writeFileSync(BASELINE_PATH, `${JSON.stringify(payload, null, 2)}\n`)
    console.log(`a11y baseline: frozen ${payload.counts.modals} unlabelled modal(s), ${payload.counts.menuChildren} illegal menu child(ren) at ${payload.generatedAt}`)
    if (problems.length > 0) {
      console.error(`a11y gate failed: ${problems.length} structural problem(s) the baseline cannot absorb`)
      for (const problem of problems.slice(0, 40)) console.error(`  - ${problem}`)
      return 1
    }
    return 0
  }

  const fresh = (kind, violations) => {
    const baseline = readBaseline()
    if (!baseline) return { added: violations, stale: [], missing: true }
    const frozen = new Set(baseline[kind] ?? [])
    const current = violations.map((entry) => baselineKey(BASELINE_PREFIX[kind], entry))
    const added = violations.filter((entry) => !frozen.has(baselineKey(BASELINE_PREFIX[kind], entry)))
    const stale = [...frozen].filter((key) => !current.includes(key))
    return { added, stale, missing: false }
  }

  const modalState = fresh('modals', modalViolations)
  const menuState = fresh('menuChildren', menuViolations)
  if (modalState.missing || menuState.missing) {
    problems.push('scripts/a11y-baseline.json is missing —run node scripts/check-a11y.mjs --update-baseline once')
  }
  if (report) {
    for (const entry of modalViolations) {
      console.log(`MODAL  ${entry.rel}:${entry.line}  missing ${entry.missing.join(' + ')}  ${entry.snippet}`)
    }
    for (const entry of menuViolations) {
      console.log(`MENU   ${entry.rel}:${entry.line}  <${entry.tag}> ${entry.reason}  ${entry.snippet}`)
    }
    for (const entry of ungatedFlights) {
      console.log(`FLIGHT ${entry.rel}:${entry.line}  duration: ${entry.value}`)
    }
  }
  for (const entry of modalState.added) {
    problems.push(`${entry.rel}:${entry.line}: modal surface misses ${entry.missing.join(' + ')} —${entry.snippet}`)
  }
  for (const entry of menuState.added) {
    problems.push(`${entry.rel}:${entry.line}: menu child <${entry.tag}> has ${entry.reason} —${entry.snippet}`)
  }
  const stale = [...modalState.stale, ...menuState.stale]
  for (const key of stale) console.warn(`a11y: STALE ${key} —no longer present; drop it with --update-baseline`)

  if (problems.length > 0) {
    console.error(`a11y gate failed: ${problems.length} problem(s)`)
    for (const problem of problems.slice(0, 40)) console.error(`  - ${problem}`)
    return 1
  }
  const frozenModals = (readBaseline()?.counts?.modals ?? 0) - modalState.added.length
  const frozenMenus = (readBaseline()?.counts?.menuChildren ?? 0) - menuState.added.length
  console.log(
    `a11y: ${dialogCount} dialog surfaces, toast + menus announced, focus rings present · ${Math.max(frozenModals, 0)} unlabelled modal(s) and ${Math.max(frozenMenus, 0)} illegal menu child(ren) baselined`,
  )
  return 0
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) process.exitCode = main(process.argv.slice(2))
