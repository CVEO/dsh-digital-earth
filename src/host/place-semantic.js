import { canonical, globalPlaceIntent } from './global-place-search.js'
import { cityNameKey } from './place-fuzzy.js'
import { internationalCountry, isAmapInternationalLimit } from './amap-international.js'
import { findLandmarks } from './landmark-catalog.js'
import { rewrittenTerm } from './place-routing.js'
import { matchesPlaceLocality } from './place-fuzzy.js'

export function placeSearchHints(body, entry) {
  const geo = globalPlaceIntent(body.query)
  const language = body.language === 'en' ? 'en' : 'zh'
  const landmarks = entry.type === 'amap' && !body.region ? findLandmarks(geo, language)
    .sort((a, b) => b.prominence - a.prominence)
    .map(row => ({ name: row.name, query: internationalCountry(row.countryCode) ? row.aliases[1]
      : row.aliases.find(name => canonical(name).startsWith(canonical(row.city))) ?? row.aliases[0], country: row.countryCode, city: row.city,
      where: row.regionLabel, aliases: row.aliases, exact: row.match_kind === 'alias' })) : []
  const country = entry.type === 'amap' && [geo?.country?.code, geo?.city?.code].find(internationalCountry)
  return { country, landmarks, overseas: Boolean(country || landmarks.some(item => internationalCountry(item.country))) }
}

export async function searchInterpretedPlace(body, decision, { entry, hints, rewrite, lookup, ordinary, relatedLookup, deadline, signal, pageSize, onPreview }) {
  if (body.suggest) return null
  const plan = decision?.rewrite
  const { country, landmarks } = hints
  const foreign = entry.type === 'amap' && [country, plan?.regionHint?.countryCode,
    ...plan?.answers?.map(item => item.country) ?? []].find(internationalCountry)
  const overseas = foreign || hints.overseas
  const catalogMatch = hints.landmarks.some(item => item.exact)
  if (plan?.intent !== 'resolve' && plan?.intent !== 'clarify' && !overseas && !catalogMatch) return null
  const intent = { ...(plan ?? { intent: 'lookup', canonicalQueries: [body.query] }) }
  if (foreign && !intent.regionHint?.countryCode && !intent.answers?.some(item => item.country)) intent.regionHint = { countryCode: foreign }
  const [result, related] = await Promise.all([
    resolvePlaceQuestion(intent, { query: body.query, primary: entry.id, type: entry.type, targetType: body.targetType,
      matches: landmarks, lookup, signal: deadline, pageSize, review: rewrite, requiredCountry: country }).then(result => {
      if (result.results.length) onPreview?.(result.results)
      return result
    }),
    (overseas || catalogMatch) && plan?.intent !== 'clarify' ? ordinary?.().catch(() => null) : null,
  ])
  signal?.throwIfAborted()
  const parent = result.results[0]
  const children = parent && internationalCountry(parent.countryCode) && relatedLookup && !result.targetType && (intent.intent === 'lookup' || plan?.subQueries?.length)
    ? await relatedLookup(parent, plan?.subQueries, result.results, AbortSignal.any([deadline, AbortSignal.timeout(1250)])).catch(() => []) : []
  const named = combinePlaceResults(result.results, related, pageSize, children)
  return { ...result, ...named, ...(children.length && { relatedPlaces: children, relatedParent: parent, relatedTo: parent.name }),
    ...(decision && { ai: { status: decision.status, modelName: decision.modelName, reason: decision.reason,
    elapsedMs: decision.elapsedMs, interpretation: result.interpretation, intent: plan?.intent,
    answerKind: plan?.answerKind, suggestions: plan?.canonicalQueries,
    queried: result.queried, review: result.reviews, added: result.results.length } }) }
}

function combinePlaceResults(verified, ordinary, pageSize, children) {
  if (!ordinary && !children.length) return null
  const seen = new Set(verified.map(candidateKey))
  const results = [...verified]
  for (const row of [...children, ...ordinary?.candidates ?? ordinary?.results ?? []]) {
    const key = candidateKey(row)
    if (seen.has(key)) continue
    seen.add(key)
    results.push(children.includes(row) ? row : { ...row, alternateNameMatch: true })
  }
  return { results: results.slice(0, pageSize), candidates: results }
}

async function resolvePlaceQuestion(plan, { query, primary, type, targetType, matches, lookup, review, signal, pageSize, requiredCountry }) {
  const base = { provider: primary, type, sourceOnly: true, page: 1, pageSize, pagination: 'limited', nextPage: null }
  if (plan.intent === 'clarify' && !matches.length) return { ...base, results: [], clarification: plan.interpretation }
  targetType ??= plan.targetType
  const proposed = plan.answers?.length ? plan.answers : (plan.canonicalQueries ?? []).map(name => ({ name, query: name }))
  const country = requiredCountry || plan.regionHint?.countryCode
  const catalogNames = new Set(matches.flatMap(item => item.aliases).map(canonical))
  const answers = [...matches, ...proposed.filter(item => !catalogNames.has(canonical(item.name)))]
    .filter(item => !requiredCountry || !item.country || item.country === requiredCountry)
    .map(item => ({ ...item, country: item.country || country }))
    .filter(item => plan.intent === 'lookup' || canonical(item.query) !== canonical(query))
    .slice(0, 4)
  const locate = (item, target = targetType) => lookup({ query: item.query, targetType: target, country: item.country, pageSize: 6 }, signal)
  const replies = await Promise.allSettled(answers.map(item => locate(item)))
  const errors = replies.map(reply => reply.status === 'fulfilled' ? undefined
    : signal.aborted || ['TimeoutError', 'AbortError'].includes(reply.reason?.name) ? 'timeout'
      : typeof reply.reason?.code === 'string' ? reply.reason.code : 'provider')
  const rowsFor = (item, rows = []) => rows.filter(row => row.coordinates && matchesPlaceType(row, targetType) &&
    (!internationalCountry(item.country) || row.countryCode === item.country))
  const records = replies.map((reply, index) => rowsFor(answers[index], reply.value?.results))
  const trace = answers.map((item, index) => ({ query: item.query, returned: replies[index].value?.results.length ?? null,
    ...(targetType === 'city' && { verified: records[index].length }) }))
  const matchesAnswer = (item, row) => rewrittenTerm(row, { canonicalQueries: [item.name, item.query, ...item.aliases ?? []],
    regionHint: { ...plan.regionHint, city: item.city ?? plan.regionHint?.city, countryCode: item.country } }) || compoundLandmarkName(row, item)
  const accepted = records.map((rows, index) => rows.find(row => matchesAnswer(answers[index], row)))
  for (let index = 0; index < answers.length && !signal.aborted; index++) {
    const item = answers[index]
    if (accepted[index] || isAmapInternationalLimit(errors[index])) continue
    // Descriptive map queries can fail even when the provider indexes the official name.
    if (canonical(item.query) === canonical(item.name) && errors[index] !== 'rate') continue
    try {
      const reply = await locate({ ...item, query: item.name })
      const rows = rowsFor(item, reply?.results)
      records[index].push(...rows)
      trace.push({ query: item.name, returned: reply?.results.length ?? null })
      accepted[index] = rows.find(row => matchesAnswer(item, row))
      errors[index] = undefined
    } catch (error) { errors[index] = error.code ?? (signal.aborted ? 'timeout' : 'provider') }
  }
  const confirmed = accepted.flatMap((row, index) => row ? [{ ...row,
    ...(plan.intent === 'resolve' && { matched_rewrite: answers[index].query }) }] : [])
  let results = confirmed
  let audit
  if (review && plan.intent === 'resolve' && !signal.aborted && (records.some(rows => rows.length) || !errors.some(isAmapInternationalLimit))) {
    const tried = new Set(answers.map(item => `${targetType ?? ''}:${keyFor(item.query, targetType)}`))
    const retry = (queries, target) => Promise.allSettled(queries.map(term => locate({ query: term, country }, target)))
    audit = await reviewPlaceSearch(plan, { targetType, primary, lookups: trace, rows: records.flat(),
      review, lookup: retry, signal, tried, country })
    if (audit.reviews) results = plan.answerKind === 'recommendation'
      ? [...audit.selected, ...confirmed] : audit.selected
  }
  const unique = [...new Map(results.map(row => [candidateKey(row), row])).values()]
  const pending = answers.flatMap(({ name, where, country }, index) => {
    const rows = records[index]
    return rows.some(row => unique.some(found => candidateKey(found) === candidateKey(row)))
      ? [] : [{ name, where, country, reason: errors[index] ?? (rows.length ? 'unverified' : 'empty') }]
  })
  return { ...base, results: unique.slice(0, pageSize).map(row => ({ ...row, match_kind: plan.intent === 'resolve' && audit?.reviews ? 'semantic' : 'alias' })),
    targetType, unresolved: !unique.length, pending, queried: audit?.steps ?? trace, reviews: audit?.reviews,
    interpretation: audit?.interpretation || plan.interpretation }
}

function compoundLandmarkName(row, item) {
  if (!item.city || !item.aliases || !matchesPlaceLocality(row, [item.city])) return false
  const parts = row.name.split(/\s*[-—·]\s*/u).map(canonical)
  const core = parts.at(-1)
  return parts.length >= 2 && core.length >= 2 && item.aliases.some(alias => canonical(alias) === core) && parts[0].includes(core)
}

export function matchesPlaceType(row, target) {
  return !target || row.placeType === 'city' || target === 'locality' && row.placeType === 'locality'
}

const candidateKey = row => row.poiId || JSON.stringify([row.name, row.adcode, row.lon, row.lat])
const field = value => String(value ?? '').slice(0, 120)

export async function reviewPlaceSearch(plan, { targetType, primary, lookups, rows, review, lookup, signal, tried, country }) {
  const steps = [...lookups]
  const unique = rows => {
    const values = new Map()
    for (const row of rows) {
      const key = candidateKey(row)
      if (!values.has(key) && row.source?.id === primary && row.coordinates &&
        (!internationalCountry(country) || row.countryCode === country)) values.set(key, row)
    }
    return values
  }
  let candidates = unique(rows)
  let intent = plan.intent
  let selected = []
  let reviews = 0
  let interpretation = ''
  for (let step = 0; step < 2 && !signal.aborted; step += 1) {
    const eligible = [...candidates.values()].filter(row => matchesPlaceType(row, targetType)).slice(0, 12)
    const observations = eligible.map((row, id) => ({ id, name: field(row.name), type: field(row.typeLabel || row.placeType),
      region: field(row.regionLabel || row.city || row.detail) }))
    const result = await review({ plan, targetType, observations, lookups: steps, final: step === 1 })
    if (!result?.rewrite) break
    reviews += 1
    const verdict = result.rewrite
    interpretation = verdict.interpretation || interpretation
    if (verdict.intent === 'resolve') intent = 'resolve'
    const previousType = targetType
    targetType = targetType === 'city' ? targetType : verdict.targetType ?? targetType
    selected = [...new Set(verdict.selectedIds)].map(id => eligible[id]).filter(row => row && matchesPlaceType(row, targetType))
    if (step === 1) break
    const names = verdict.nextQueries.filter(query => !tried.has(`${targetType ?? ''}:${keyFor(query, targetType)}`))
    if (!names.length && (selected.length || targetType === previousType)) break
    const queries = names.length ? names : plan.canonicalQueries.slice(0, 2)
    if (!queries.length) break
    const found = await lookup(queries, targetType)
    const rows = found.map((reply, index) => {
      const results = reply.value?.results
      steps.push({ query: queries[index], returned: results?.length ?? null })
      return results?.slice(0, 4) ?? []
    }).flat()
    candidates = unique([...selected, ...rows, ...candidates.values()])
  }
  return { selected, reviews, intent, targetType, steps, interpretation }
}

export function keyFor(query, target) {
  return target === 'city' ? cityNameKey(query) : canonical(query)
}
