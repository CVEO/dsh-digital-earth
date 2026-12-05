/**
 * persistence-scan.mjs — the persistence half of the panel gate.
 *
 * The UI audit's fourth blind spot is fake persistence: a value written to
 * localStorage that no reload ever reads back, a persisted state field nothing
 * consumes, a shared size slot, or a second key shadowing the panel kernel
 * width. Everything here is pure text analysis over `{ rel, text }` file
 * records so it can be unit tested without touching the real tree.
 */

const STORAGE_CALL = /\b(getItem|setItem|removeItem)\s*\??\.?\s*\(/g
const QUOTED = /^(['"])((?:(?!\1)[\s\S])*)\1$/
const TEMPLATE = /^`([^`$]*)`$/
const KERNEL_MODULE = 'src/client/ui/panel-state.js'

/** Read one call argument: balanced brackets, quote aware, stops at a top-level comma. */
export function readExpression(text, start) {
  let depth = 0
  let quote = null
  for (let index = start; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === '\\') index += 1
      else if (char === quote) quote = null
      continue
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char
      continue
    }
    if (char === '(' || char === '[' || char === '{') depth += 1
    else if (char === ')' && depth === 0) return text.slice(start, index).trim()
    else if (char === ']' || char === '}') depth -= 1
    else if (char === ',' && depth === 0) return text.slice(start, index).trim()
  }
  return text.slice(start).trim()
}

/** Resolve a storage key expression to a literal key, or null when it is dynamic. */
export function resolveKey(expression, consts = new Map()) {
  const quoted = QUOTED.exec(expression)
  if (quoted) return quoted[2]
  const template = TEMPLATE.exec(expression)
  if (template) return template[1]
  if (/^[A-Za-z_$][\w$]*$/.test(expression) && consts.has(expression)) return consts.get(expression)
  return null
}

/** Every literal `const NAME = 'value'` in one file, so `getItem(PANEL_KEY)` resolves. */
export function constMap(text) {
  const consts = new Map()
  for (const match of text.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*(['"])([^'"\n]*)\2/g)) consts.set(match[1], match[3])
  return consts
}

/** Storage calls in one file with their resolved key (null when dynamic). */
export function collectRecords(file) {
  const consts = constMap(file.text)
  const records = []
  for (const match of file.text.matchAll(STORAGE_CALL)) {
    const raw = readExpression(file.text, match.index + match[0].length)
    const line = file.text.slice(0, match.index).split('\n').length
    records.push({
      kind: match[1],
      raw,
      key: resolveKey(raw, consts),
      legacy: /legacy|deprecated|migrated/i.test(raw),
      line,
    })
  }
  return records
}

/**
 * Pair write and read sites for every statically resolvable storage key.
 * A key written but never read is fake persistence; a key read but never written
 * is a slot that can only ever hold defaults (legacy migration keys are exempt:
 * reading an older slot once is the migration).
 */
export function pairStorageKeys(files) {
  const storage = new Map()
  for (const file of files) {
    for (const record of collectRecords(file)) {
      if (!record.key) continue
      const entry = storage.get(record.key) ?? { reads: [], writes: [], legacyReads: [] }
      if (record.kind === 'getItem') {
        entry.reads.push(`${file.rel}:${record.line}`)
        if (record.legacy) entry.legacyReads.push(`${file.rel}:${record.line}`)
      } else {
        entry.writes.push(`${file.rel}:${record.line}`)
      }
      storage.set(record.key, entry)
    }
  }
  const findings = []
  for (const [key, entry] of [...storage].sort(([left], [right]) => left.localeCompare(right))) {
    const legacy = entry.legacyReads.length > 0 || /legacy|migrated|deprecated/i.test(key)
    if (entry.writes.length > 0 && entry.reads.length === 0) {
      findings.push(`storage key '${key}' is written but never read (${entry.writes[0]})`)
    } else if (entry.reads.length > 0 && entry.writes.length === 0 && !legacy) {
      findings.push(`storage key '${key}' is read but never written (${entry.reads[0]})`)
    }
  }
  return { storage, findings }
}

/** Persisted panel-state fields that no other module ever touches are dead truths. */
export function deadStateFields(files) {
  const kernel = files.find((file) => file.rel === KERNEL_MODULE)
  if (!kernel) return []
  const start = kernel.text.indexOf('export function createPanelState')
  if (start < 0) return []
  const body = kernel.text.slice(start, start + 1400)
  const fields = [...new Set([...body.matchAll(/^ {4}([A-Za-z_$][\w$]*):/gm)].map((match) => match[1]))]
  const outside = files
    .filter((file) => file.rel !== KERNEL_MODULE)
    .map((file) => file.text)
    .join('\n')
  return fields.filter((field) => !new RegExp(`[.\\[]\\s*'?"?${field}\\b`).test(outside))
    .map((field) => `panel state field '${field}' is persisted but never read outside panel-state.js`)
}

/** A floating window given a storage key while restoreSaved is false never restores. */
export function unreadableFloatingGeometry(files) {
  const findings = []
  for (const file of files) {
    if (!file.text.includes('useFloatingWindow')) continue
    for (const match of file.text.matchAll(/restoreSaved:\s*false/g)) {
      const around = file.text.slice(Math.max(0, match.index - 900), match.index + 300)
      if (around.includes('storageKey:')) {
        findings.push(`${file.rel} saves floating geometry under a storage key but restoreSaved is false`)
        break
      }
    }
  }
  return findings
}

/** One size literal shared by every entry of a family cannot distinguish them. */
export function sharedSizeSlots(files) {
  const findings = []
  for (const file of files) {
    if (!/usePanelResize\(/.test(file.text) || !/storageKey:\s*[^,\n]*entry/.test(file.text)) continue
    for (const match of file.text.matchAll(/storageKey:\s*'([^']+)'/g)) {
      const call = file.text.lastIndexOf('usePanelResize(', match.index)
      if (call >= 0 && match.index - call < 400) {
        findings.push(`shared panel-size slot '${match[1]}' in ${file.rel} cannot distinguish tool windows`)
        break
      }
    }
  }
  return findings
}

/** The kernel owns the dock width; another key persisting a width is a shadow truth. */
export function shadowWidthKeys(files, storage) {
  const findings = []
  for (const file of files) {
    if (file.rel === KERNEL_MODULE) continue
    if (!/setItem/.test(file.text) || !/width\s*:/.test(file.text)) continue
    for (const key of storage.keys()) {
      if (!/(?:^|[.\-:_])(?:panel|ui|dock|rail)/i.test(key)) continue
      const writtenHere = collectRecords(file).some((record) => record.key === key && record.kind !== 'getItem')
      if (writtenHere) findings.push(`second panel width truth: '${key}' in ${file.rel} shadows the panel kernel width`)
    }
  }
  return findings
}

/** All persistence findings for a `{ rel, text }[]` file list. */
export function scanPersistence(files) {
  const { storage, findings: pairing } = pairStorageKeys(files)
  const findings = [
    ...pairing,
    ...deadStateFields(files),
    ...unreadableFloatingGeometry(files),
    ...sharedSizeSlots(files),
    ...shadowWidthKeys(files, storage),
  ]
  return { storage, findings: [...new Set(findings)].sort() }
}
