import { setTimeout as wait } from 'node:timers/promises'
import { canonical } from './global-place-search.js'
import { amapLocalityIntent, enrichAmapLocalities } from './amap-localities.js'
import { isEastLakeName } from './place-children.js'
import { explicitPlaceType, matchesPlaceLocality, splitPlaceLocality } from './place-fuzzy.js'
import { providerQueryExpansion, providerRelatedPlaces } from './place-provider-enhancement.js'
import { placeSearchHints, searchInterpretedPlace } from './place-semantic.js'
import { enhancedPlaces } from './places-enhanced.js'

const detailQuestion = /(?:最[高低大小长短远近美火有适受早古]|(?:的|哪)[个座栋家]?(?:地方|位置)|家乡|祖籍|出生地|看.{1,10}的地方|推荐|哪[些几座个]|有什么)|\b(?:where\s+(?:was|were|can|should|did)|which|best|tallest|highest|near(?:est)?\s+to|birthplace|hometown)\b/iu

function uniqueExactPlace(result, query) {
  const full = canonical(query)
  const { name, regions } = splitPlaceLocality(query)
  const exact = result?.results?.filter(row => row.coordinates && [row.name, ...row.aliases ?? []].some(value => {
    const key = canonical(value)
    return key === full || regions.length && key === canonical(name) && matchesPlaceLocality(row, regions)
  })) ?? []
  return exact.length === 1
}

function landmarkSuggestions(hints, native) {
  const suggestions = hints.landmarks.map(item => ({ name: item.name, regionLabel: item.where, searchOnly: true }))
  const names = new Set(suggestions.map(row => canonical(row.name)))
  return { results: [...suggestions, ...native?.results?.filter(row => !names.has(canonical(row.name))) ?? []].slice(0, 5) }
}

export async function searchSelectedProvider(body, { entry, original, saved, lookup, supplement, viewport, nearby, rewrite, signal, onPreview }) {
  const primary = entry.id
  const pageSize = body.pageSize ?? 8
  const input = { ...body, query: original, viewport }
  const hints = placeSearchHints(body, entry)
  const maps = AbortSignal.any([signal, AbortSignal.timeout(8000)].filter(Boolean))
  const locality = entry.type === 'amap' && !body.suggest && !body.mode && !body.targetType &&
    !hints.overseas && !hints.landmarks.length && !isEastLakeName(body.query) && amapLocalityIntent(body.query)
  const lookupNaturalName = locality ? async (request, deadline) => {
    const native = await lookup(request, deadline)
    if (request.scope || request.query !== body.query) return native
    return enrichAmapLocalities(body, locality, native, supplement, deadline)
  } : lookup
  const lookupShortName = entry.type === 'amap' && !body.region ? lookup : null
  const extraQueries = saved.filter(row => row.source?.id === primary).map(row => row.name)
  const relatedLookup = !body.suggest && !body.mode && ((parent, queries, rows, deadline) => providerRelatedPlaces(parent, queries, rows,
    { entry, lookup: supplement, language: body.language, region: body.region, signal: deadline }))

  function ordinary(decision, nativeProbe, deadline = maps) {
    const routeLookup = (timer, native) => providerQueryExpansion(body, { type: entry.type, primary, extraQueries, lookup: supplement,
      signal: AbortSignal.any([timer, deadline]),
      native, rewrite: decision, review: decision && rewrite?.review && (evidence => rewrite.review(input, deadline, evidence)) })
    const request = { ...body, ...(body.suggest && { pageSize: 5 }), ...(decision?.status === 'fallback' && { exactFallback: true }) }
    return enhancedPlaces(request, { primary, nearby, viewport, lookup: lookupNaturalName, lookupShortName, routeLookup, relatedLookup,
      nativeProbe, sourceOnly: true, signal, onPreview })
  }

  const supplemental = deadline => enhancedPlaces({ ...body, ai: false, candidatePool: true, pageSize: Math.max(pageSize, 24) },
    { primary, lookup, lookupShortName, nearby, viewport, sourceOnly: true, signal: deadline })
  const interpreted = (decision, deadline = maps) => searchInterpretedPlace(body, decision, { entry, hints, lookup: decision ? supplement : lookup,
    relatedLookup, deadline, signal, pageSize,
    ordinary: () => supplemental(deadline), onPreview, rewrite: decision && rewrite?.review && (evidence => rewrite.review(input, deadline, evidence)) })

  if (body.deferChildren && !body.suggest && !body.mode && isEastLakeName(body.query)) return ordinary(null)
  if (body.suggest && hints.overseas && hints.landmarks.length) return landmarkSuggestions(hints, await ordinary(null).catch(() => null))
  if (body.ai !== true || body.suggest || body.mode) return await interpreted(null) ?? ordinary(null)

  const descriptive = explicitPlaceType(body.query) || detailQuestion.test(body.query)
  if (!descriptive && (hints.overseas && hints.landmarks.length || hints.landmarks.some(item => item.exact))) return interpreted(null)

  let nativeProbe
  let ready
  if (!descriptive && !hints.overseas) {
    const result = lookupNaturalName(body, maps)
    nativeProbe = { query: body.query, result }
    ready = result.then(response => response?.results?.some(row => row.locality_match) || uniqueExactPlace(response, body.query), () => false)
  }
  if (!descriptive && hints.overseas) {
    const known = await interpreted(null, AbortSignal.any([maps, AbortSignal.timeout(850)]))
    if (known?.results.some(row => !row.alternateNameMatch)) return known
  }
  if (ready && await Promise.race([ready, wait(locality ? 2850 : 650, false, { ref: false })])) return ordinary(null, nativeProbe)

  signal?.throwIfAborted()
  onPreview?.([], { searchStage: 'ai' })
  const controller = new AbortController()
  const deadline = AbortSignal.any([maps, controller.signal, AbortSignal.timeout(6500)])
  const plan = Promise.resolve(rewrite?.(input, deadline) ?? { status: 'fallback', reason: 'unavailable' })
  const decision = ready ? await Promise.race([plan, ready.then(exact => exact ? null : plan)]) : await plan
  if (!decision) {
    controller.abort()
    return ordinary(null, nativeProbe)
  }
  if (deadline.aborted && !signal?.aborted) return ordinary({ status: 'fallback', reason: 'timeout' }, nativeProbe)
  signal?.throwIfAborted()
  return await interpreted(decision, deadline) ?? ordinary(decision, nativeProbe, deadline)
}
