import { canonical, globalPlaceIntent } from './global-place-search.js'
import { listedChildIntent, listedScenicChildren, matchesListedChild } from './place-children.js'
import { spatialPlaceChildren } from './place-spatial-children.js'
import { cityNameKey, providerPlaceCorrection, providerPlaceForms } from './place-fuzzy.js'
import { distanceKm, rewrittenTerm } from './place-routing.js'
import { keyFor, matchesPlaceType, reviewPlaceSearch } from './place-semantic.js'

const taipeiOffice = {
  names: ['台湾地区领导人办公场所', '台北市中正区重庆南路一段122号'],
  aliases: /^(?:(?:台|臺)北市?|台灣|台湾)(?:中華民國|中华民国)?[总總][统統]府$/u,
}
const shortOffice = /^(?:中華民國|中华民国)?[总總][统統]府$/u

export async function providerQueryExpansion(body, { type, primary, rewrite, extraQueries, lookup, native, review, signal }) {
  const input = canonical(body.query)
  const context = globalPlaceIntent(body.query)
  const official = type === 'amap' && (taipeiOffice.aliases.test(input) || shortOffice.test(input)) ? taipeiOffice.names : []
  const correction = providerPlaceCorrection(body.query)
  const split = context?.city ? `${context.city.name} ${context.term}` : ''
  const rules = [...new Set([...official, ...extraQueries, correction, split, ...providerPlaceForms(body.query)]
    .filter(query => query && query !== body.query))].slice(0, 4)
  const search = (queries, targetType = body.targetType) => Promise.allSettled(queries.map(query =>
    lookup({ ...body, targetType, provider: primary, query, pageSize: 8 }, signal)))
  const ruleResults = search(rules)
  const outcome = await rewrite
  const ruleNames = [...new Set([...extraQueries, ...official, correction].filter(Boolean))]
  const targetType = body.targetType ?? outcome?.rewrite?.targetType
  const cityHint = targetType === 'city' && outcome?.rewrite?.regionHint?.city
  const modelNames = [...new Set([...(outcome?.rewrite?.canonicalQueries ?? []), cityHint].filter(Boolean))]
  const termKey = targetType === 'city' ? cityNameKey : canonical
  const tried = new Set((targetType === body.targetType ? [body.query, ...rules] : []).map(termKey))
  const modelQueries = [...new Map(modelNames.map(query => [termKey(query), query])).values()]
    .filter(query => !tried.has(termKey(query))).slice(0, type === 'amap' ? 2 : 3)
  const stringifyRows = results => results.flatMap(result => result.value?.results ?? []).map(row =>
    official.length && row.name === official[0] && /[台臺]北/u.test(`${row.city ?? ''} ${row.regionLabel ?? ''}`)
      ? { ...row, aliases: [...row.aliases ?? [], '台北总统府', body.query] } : row)
  const [ruleReplies, aiReplies] = await Promise.all([ruleResults, search(modelQueries, targetType)])
  const modelRewrite = outcome?.rewrite && { ...outcome.rewrite, canonicalQueries: modelNames,
    regionHint: outcome.rewrite.regionHint ?? (context?.city && { city: context.city.city, countryCode: context.city.code }) }
  const ruleRewrite = ruleNames.length ? { canonicalQueries: ruleNames } : undefined
  const matched = aiReplies.map((result, index) => stringifyRows([result]).flatMap(row => {
    const query = modelQueries[index]
    const term = matchesPlaceType(row, targetType) && rewrittenTerm(row, { ...modelRewrite, canonicalQueries: [query] })
    return term ? [{ ...row, matched_rewrite: term }] : []
  }))
  const ai = outcome && { status: outcome.status, modelName: outcome.modelName, reason: outcome.reason,
    elapsedMs: outcome.elapsedMs, targetType, suggestions: modelNames, queried: modelQueries.map((query, index) => ({ query,
      returned: aiReplies[index].value?.results.length ?? null, verified: matched[index].length,
    })), regionHint: outcome.rewrite?.regionHint }
  let semantic
  if (review && modelRewrite?.intent && !signal.aborted) {
    const originalRows = (await native?.catch(() => null))?.results ?? []
    const exact = originalRows.some(row => row.coordinates && [row.name, ...row.aliases ?? []].some(name => canonical(name) === input))
    if (modelRewrite.intent === 'resolve' || !exact) {
      const searched = new Set([...tried, ...modelQueries.map(termKey)].map(query => `${targetType ?? ''}:${keyFor(query, targetType)}`))
      semantic = await reviewPlaceSearch(modelRewrite, { targetType, primary, review, signal, tried: searched, lookup: search,
        lookups: ai.queried, rows: [...matched.flat(), ...stringifyRows(aiReplies), ...originalRows, ...stringifyRows(ruleReplies)] })
      Object.assign(ai, { review: semantic.reviews, queried: semantic.steps, targetType: semantic.targetType, interpretation: semantic.interpretation })
    }
  }
  return { status: outcome?.status, ai, semantic, ruleRewrite, rewrite: modelRewrite
    ? { ...modelRewrite, canonicalQueries: [...new Set([...ruleNames, ...modelNames])] } : ruleRewrite,
    rows: stringifyRows(ruleReplies), aiRows: matched.flat() }
}

export async function providerRelatedPlaces(parent, queries, candidates, { entry, lookup, language, region, signal }) {
  if (!parent?.coordinates || !['amap', 'photon'].includes(entry.type)) return []
  const search = (request, deadline) => lookup({ ...request, provider: entry.id, region, country: parent.countryCode }, deadline)
  const listed = entry.type === 'amap' ? listedScenicChildren(parent, language) : []
  const category = /(?:大学|学院|校园|校区)$/u.test(parent.name) ? '教学楼' :
    /(?:景区|公园|遗址|博物馆|博物院|宫|园|湖|山)$/u.test(parent.name) ? '景点' :
      /\b(?:university|college|campus)\b/iu.test(parent.name) ? 'buildings' :
        /\b(?:park|museum|palace|lake)\b/iu.test(parent.name) ? 'attractions' : ''
  const parentName = canonical(parent.name)
  const supported = row => {
    if (!category || !row.coordinates || canonical(row.name) === parentName || distanceKm(row, parent) > 10) return false
    if (parent.city && row.city && canonical(parent.city) !== canonical(row.city)) return false
    if (/停车场|公交站|地铁站|购物服务|住宿服务|餐饮服务|游客中心|售票处|检票处|管理处|行政地名|住宅小区/u.test(`${row.name} ${row.typeLabel ?? ''}`)) return false
    if (/(?:镇|街道|小区)$/u.test(row.name)) return false
    const address = row.address ?? row.detail
    return canonical(row.name).includes(parentName) || Boolean(address && !/附近|对面|旁边/u.test(address) && canonical(address).includes(parentName))
  }
  async function fromNames() {
    const found = candidates.filter(supported)
    if (found.length >= 2 || !category) return found
    const more = await search({ query: `${parent.name} ${category}`, language, enhanced: true, pageSize: 8 }, signal).catch(() => null)
    return [...found, ...(more?.results ?? []).filter(supported)]
  }
  async function findListed({ query, name }) {
    const intent = listedChildIntent(query)
    for (const term of new Set([query, intent.name])) {
      if (signal.aborted) break
      const data = await search({ query: term, language, enhanced: true, pageSize: 6 }, signal).catch(() => null)
      const match = data?.results.find(row => row.coordinates && matchesListedChild(intent, row))
      if (match) return { ...match, related_label: name, related_query: query, related_group: 'areas' }
    }
  }
  if (listed.length) {
    const rows = []
    for (let index = 0; index < listed.length && !signal.aborted; index += 2) {
      rows.push(...await Promise.all(listed.slice(index, index + 2).map(findListed)))
    }
    return rows.filter(row => row?.source?.id === entry.id)
  }
  const [inferred, named] = await Promise.all([
    queries?.length || parent.bbox ? spatialPlaceChildren({ ...parent, queries },
      { providers: [entry], lookup: search, language, signal }) : [],
    fromNames(),
  ])
  const seen = new Set()
  return [...inferred, ...named].filter(row => {
    const name = canonical(row.name)
    if (row.source?.id !== entry.id || !row.coordinates || seen.has(name)) return false
    seen.add(name)
    return true
  }).slice(0, 6).map(row => ({ ...row, related_group: row.related_group ?? relatedGroup(row) }))
}

function relatedGroup(row) {
  if (/(?:大门|入口|出口|[东南西北]门|\bgate\b|\bentrance\b)/iu.test(row.name)) return 'entrances'
  if (/(?:校区|学部|[教学实验]楼|\bcampus\b)/iu.test(row.name)) return 'campus'
  if (/(?:[湖山]$|景区|园区|[东西南北]园$|馆区|院区|\bdistrict\b|\bgarden\b)/iu.test(row.name)) return 'areas'
  return 'places'
}
