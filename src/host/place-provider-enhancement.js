import { canonical, globalPlaceIntent } from './global-place-search.js'
import { listedChildIntent, listedPlaceChildren, matchesListedChild } from './place-children.js'
import { spatialPlaceChildren } from './place-spatial-children.js'
import { providerPlaceCorrection, providerPlaceForms } from './place-fuzzy.js'
import { distanceKm, rewrittenName } from './place-routing.js'

const taipeiOffice = {
  names: ['台湾地区领导人办公场所', '台北市中正区重庆南路一段122号'],
  aliases: /^(?:(?:台|臺)北市?|台灣|台湾)(?:中華民國|中华民国)?[总總][统統]府$/u,
}
const shortOffice = /^(?:中華民國|中华民国)?[总總][统統]府$/u

export async function providerQueryExpansion(body, { type, primary, rewrite, extraQueries, lookup, signal }) {
  const input = canonical(body.query)
  const context = globalPlaceIntent(body.query)
  const official = type === 'amap' && (taipeiOffice.aliases.test(input) || shortOffice.test(input)) ? taipeiOffice.names : []
  const correction = providerPlaceCorrection(body.query)
  const split = context?.city ? `${context.city.name} ${context.term}` : ''
  const rules = [...new Set([...official, ...extraQueries, correction, split, ...providerPlaceForms(body.query)]
    .filter(query => query && query !== body.query))].slice(0, 4)
  const search = queries => Promise.allSettled(queries.map(query => lookup({ ...body, provider: primary, query, pageSize: 8 }, signal)))
  const ruleResults = search(rules)
  const outcome = await rewrite
  const ruleNames = [...new Set([...extraQueries, ...official, correction].filter(Boolean))]
  const modelNames = outcome?.rewrite?.canonicalQueries ?? []
  const tried = new Set([body.query, ...rules].map(canonical))
  const modelQueries = modelNames.filter(query => !tried.has(canonical(query))).slice(0, type === 'amap' ? 2 : 3)
  const stringifyRows = results => results.flatMap(result => result.value?.results ?? []).map(row =>
    official.length && row.name === official[0] && /[台臺]北/u.test(`${row.city ?? ''} ${row.regionLabel ?? ''}`)
      ? { ...row, aliases: [...row.aliases ?? [], '台北总统府', body.query] } : row)
  const [ruleReplies, aiReplies] = await Promise.all([ruleResults, search(modelQueries)])
  const ruleRewrite = ruleNames.length ? { canonicalQueries: ruleNames } : undefined
  const ai = outcome && { status: outcome.status, modelName: outcome.modelName, reason: outcome.reason,
    elapsedMs: outcome.elapsedMs, suggestions: modelNames, queried: modelQueries.map((query, index) => ({ query,
      returned: aiReplies[index].value?.results.length ?? null })), regionHint: outcome.rewrite?.regionHint }
  return { status: outcome?.status, ai, ruleRewrite, rewrite: outcome?.rewrite
    ? { ...outcome.rewrite, canonicalQueries: [...new Set([...ruleNames, ...modelNames])] } : ruleRewrite,
    rows: stringifyRows(ruleReplies), aiRows: stringifyRows(aiReplies).filter(row => rewrittenName(row, outcome?.rewrite)) }
}

export async function providerRelatedPlaces(parent, queries, candidates, { entry, lookup, language, region, signal }) {
  if (!parent?.coordinates || !['amap', 'photon'].includes(entry.type)) return []
  const search = (request, deadline) => lookup({ ...request, provider: entry.id, region }, deadline)
  const sections = entry.type === 'amap' ? listedPlaceChildren(parent, 'zh').filter(row => row.group === 'scenic') : []
  const listed = sections.length ? ['东湖梨园', ...sections.map(row => row.query)] : []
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
    if (found.length >= 2 || !category || listed.length) return found
    const more = await search({ query: `${parent.name} ${category}`, language, enhanced: true, pageSize: 8 }, signal).catch(() => null)
    return [...found, ...(more?.results ?? []).filter(supported)]
  }
  async function findListed(query) {
    const intent = listedChildIntent(query)
    for (const term of new Set([query, intent.name])) {
      if (signal.aborted) break
      const data = await search({ query: term, language, enhanced: true, pageSize: 6 }, signal).catch(() => null)
      const match = data?.results.find(row => row.coordinates && matchesListedChild(intent, row))
      if (match) return { ...match, related_label: query === '东湖梨园' ? query : intent.name, related_group: 'areas' }
    }
  }
  async function fetchListed() {
    const rows = []
    for (let index = 0; index < listed.length && !signal.aborted; index += 2) {
      rows.push(...await Promise.all(listed.slice(index, index + 2).map(findListed)))
    }
    return rows.filter(Boolean)
  }
  const [known, inferred, named] = await Promise.all([
    fetchListed(),
    queries?.length || parent.bbox ? spatialPlaceChildren({ ...parent, queries: queries?.filter(query => !listed.includes(query)) },
      { providers: [entry], lookup: search, language, signal }) : [],
    fromNames(),
  ])
  const seen = new Set()
  return [...known, ...inferred, ...named].filter(row => {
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
