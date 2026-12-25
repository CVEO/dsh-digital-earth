import { isPlaceFragment } from '../shared/place-text.js'
import { ABOUT } from './about.js'
import { PROVIDER_PRESETS } from '../shared/provider-presets.js'

const userAgent = `DSH-Digital-Earth/${ABOUT.version} (+https://github.com/CVEO/dsh-digital-earth)`
export const canonical = text => text.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '')
const han = /\p{Script=Han}/u
const metros = [
  ['Q61', 'US', '华盛顿特区', '华盛顿', '華盛頓', 'Washington, D.C.', 'Washington DC', 'Washington'],
  ['Q649', 'RU', '莫斯科', 'Moscow', 'Москва'],
  ['Q612', 'AE', '迪拜', '杜拜', 'Dubai', 'دبي'],
  ['Q90', 'FR', '巴黎', 'Paris'],
  ['Q1490', 'JP', '东京', '東京', 'Tokyo'],
  ['Q84', 'GB', '伦敦', '倫敦', 'London'],
  ['Q60', 'US', '纽约', '紐約', 'New York City', 'New York'],
  ['Q208471', 'CN', '开封', '开封市', '開封', 'Kaifeng'],
  ['Q130272', 'FR', '沙特尔', '沙特爾', 'Chartres'],
  ['Q41876', 'FR', '兰斯', '蘭斯', 'Reims'],
  ['Q456', 'FR', '里昂', 'Lyon'],
  ['Q956', 'CN', '北京', '北京市', 'Beijing', 'Peking'],
  ['Q1867', '', '台北', '台北市', '臺北', '臺北市', 'Taipei'],
  ['Q64', 'DE', '柏林', 'Berlin'],
  ['Q1711', 'DE', '波茨坦', 'Potsdam'],
  ['Q85', 'EG', '开罗', '開羅', 'Cairo'],
  ['Q30832', 'EG', '吉萨', '吉薩', 'Giza'],
]
const contextSeparator = /^[\s,、:-]+/u

function prefixed(input, options) {
  return options.find(({ name }) => input.toLowerCase().startsWith(name.toLowerCase()) &&
    (han.test(name) || contextSeparator.test(input.slice(name.length))))
}

const metroNames = metros.flatMap(([id, code, city, ...names]) => [city, ...names].map(name => ({ id, ...(code && { code }), city, name, names })))
  .sort((a, b) => b.name.length - a.name.length)

function queryLanguage(text) {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja'
  if (han.test(text)) return 'zh'
  if (/\p{Script=Hangul}/u.test(text)) return 'ko'
  if (/\p{Script=Cyrillic}/u.test(text)) return 'ru'
  if (/\p{Script=Arabic}/u.test(text)) return 'ar'
  return 'en'
}

// ICU supplies maintained names for both written Chinese variants and English.
const countries = (() => {
  const names = ['zh-Hans', 'zh-Hant', 'en'].map(locale => new Intl.DisplayNames(locale, { type: 'region', fallback: 'none' }))
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  const labels = new Map()
  for (const a of alphabet) for (const b of alphabet) {
    const code = a + b
    if (['CN', 'HK', 'MO', 'TW', 'EU', 'UN', 'ZZ'].includes(code) || new Intl.Locale(`und-${code}`).region !== code) continue
    const english = names[2].of(code)
    if (!english) continue
    for (const list of names) {
      const name = list.of(code)
      if (name) labels.set(name, { name, english, code })
    }
  }
  return [...labels.values()].sort((a, b) => b.name.length - a.name.length)
})()

export function globalPlaceIntent(query) {
  const input = query.normalize('NFKC').trim()
  if (!/^[\p{L}\p{M}\p{N}\p{Pd}\p{Zs}·・'’ʻ,、.:()!&]{2,72}$/u.test(input) || !/\p{L}/u.test(input)) return null
  const after = (value, context) => value.slice(context?.name.length ?? 0).replace(contextSeparator, '').trim()
  const prefix = prefixed(input, countries)
  let country = after(input, prefix).length >= 2 ? prefix : undefined
  let remainder = after(input, country)
  const suffix = !country && /[,、]\s*([^,、]+)$/u.exec(remainder)
  if (suffix) {
    country = countries.find(({ name }) => name.toLowerCase() === suffix[1].toLowerCase())
    if (country) remainder = remainder.slice(0, suffix.index).trimEnd()
  }
  const metro = prefixed(remainder, metroNames)
  const cityTerm = after(remainder, metro)
  const city = cityTerm.length >= 2 && /\p{L}/u.test(cityTerm) ? metro : undefined
  const term = after(remainder, city)
  return { term, full: input, country, city, language: queryLanguage(term) }
}

async function api(fetchImpl, params, signal, address = PROVIDER_PRESETS.wikidata.url) {
  const url = new URL(address)
  url.search = new URLSearchParams({ format: 'json', ...params })
  for (let attempt = 0; ; attempt += 1) {
    const deadline = AbortSignal.timeout(4400)
    try {
      const response = await fetchImpl(url, {
        headers: { 'User-Agent': userAgent, Accept: 'application/json' }, redirect: 'error',
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      })
      if (response.status >= 500 && attempt === 0 && !signal?.aborted) {
        await response.body?.cancel()
        continue
      }
      if (!response.ok) throw new Error(`Wikidata HTTP ${response.status}`)
      return await response.json()
    } catch (error) {
      if (attempt >= 1 || signal?.aborted || (error.name !== 'TimeoutError' && !(error instanceof TypeError))) throw error
    }
  }
}

async function candidates(fetchImpl, term, language, signal) {
  const payload = await api(fetchImpl, { action: 'wbsearchentities', search: term, language, uselang: language, type: 'item', limit: 6 }, signal)
  return (Array.isArray(payload.search) ? payload.search : []).filter(hit => /^Q[1-9]\d*$/u.test(hit.id))
}

async function wikipediaCandidates(fetchImpl, terms, language, signal) {
  const result = await api(fetchImpl, {
    action: 'query', formatversion: 2, prop: 'pageprops', redirects: 1, converttitles: 1, titles: terms.join('|'),
  }, signal, `https://${language}.wikipedia.org/w/api.php`)
  const query = result.query ?? {}
  return terms.flatMap(term => {
    let title = term
    for (const table of [query.normalized, query.converted, query.redirects]) {
      title = table?.find(entry => entry.from === title)?.to ?? title
    }
    const page = query.pages?.find(entry => entry.title === title)
    const id = page?.pageprops?.wikibase_item
    return /^Q[1-9]\d*$/u.test(id) && page.pageprops.disambiguation === undefined
      ? [{ id, label: page.title, match: { text: term } }] : []
  })
}

function claims(entity, property) {
  return (entity?.claims?.[property] ?? [])
    .filter(claim => claim.rank !== 'deprecated' && claim.mainsnak?.datavalue)
    .sort((a, b) => Number(b.rank === 'preferred') - Number(a.rank === 'preferred'))
    .map(claim => claim.mainsnak.datavalue.value)
}

const entityIds = (entity, property) => claims(entity, property).map(value => value?.id).filter(id => /^Q[1-9]\d*$/u.test(id))
const labelsFor = (entity, languages) => languages.split('|').map(language => entity?.labels?.[language]?.value).find(Boolean)
const cachedMetro = id => metros.find(([metroId]) => metroId === id)

async function loadEntities(fetchImpl, ids, props, languages, signal, cache) {
  const unique = [...new Set(ids)].slice(0, 50)
  if (!unique.length) return {}
  const result = {}
  const missing = []
  for (const id of unique) {
    const key = cache && `${props}:${languages}:${id}`
    const cached = key && cache.get(key)
    if (cached) result[id] = cached
    else missing.push(id)
  }
  if (!missing.length) return result
  const { entities = {} } = await api(fetchImpl, { action: 'wbgetentities', ids: missing.join('|'), props, languages }, signal)
  for (const id of missing) {
    if (!entities[id]) continue
    result[id] = entities[id]
    if (cache) {
      cache.set(`${props}:${languages}:${id}`, entities[id])
      if (cache.size > 512) cache.delete(cache.keys().next().value)
    }
  }
  return result
}

export async function searchGlobalPlaces(fetchImpl, intent, signal, { wikipedia = true, strict = false, entityCache = null } = {}) {
  const terms = [...new Set([intent.term, intent.full])]
  const [regionReply, ...nameReplies] = await Promise.allSettled([
    intent.country ? candidates(fetchImpl, intent.country.english, 'en', signal) : [],
    ...terms.map(term => candidates(fetchImpl, term, queryLanguage(term), signal)),
    wikipedia && (intent.city || intent.country) ? wikipediaCandidates(fetchImpl, terms, intent.language, signal) : [],
  ])
  if (regionReply.status === 'rejected') throw regionReply.reason
  const regions = regionReply.value
  const hits = nameReplies.flatMap(reply => reply.value ?? [])
  const failure = nameReplies.find(reply => reply.status === 'rejected')
  if (strict && !hits.length && failure) throw failure.reason
  const places = [...new Map(hits.map(hit => [hit.id, hit])).values()]
  if (!places.length) return []
  const languages = [...new Set(['zh-hans', 'zh-hant', 'zh', 'en', intent.language])].join('|')
  const load = (ids, props, useCache = false) => loadEntities(fetchImpl, ids, props, languages, signal, useCache ? entityCache : null)
  const entities = await load([...places, ...regions].map(hit => hit.id), 'labels|aliases|claims|sitelinks')
  const country = intent.country && regions.find(({ id }) => claims(entities[id], 'P297').includes(intent.country.code))?.id
  if (intent.country && !country) return []

  const termsFolded = terms.map(canonical)
  const points = places.flatMap(hit => {
    const entity = entities[hit.id]
    const geographic = earthCoordinates(entity)
    if (!geographic) return []
    const labels = entity?.labels ?? {}
    const names = namesOf(labels)
    const aliases = Object.values(entity?.aliases ?? {}).flatMap(entries => entries.map(alias => alias.value))
    const direct = names.some(name => termsFolded.includes(canonical(name)))
    const namesAndAliases = [...names, ...aliases, hit.match?.text].filter(name => typeof name === 'string')
    const exact = namesAndAliases.some(name => termsFolded.includes(canonical(name)))
    if (!exact && !namesAndAliases.some(name => termsFolded.some(term => isPlaceFragment(term, canonical(name))))) return []
    const countries = entityIds(entity, 'P17')
    if (country && hit.id !== country && !countries.includes(country)) return []
    const chinese = [labels['zh-hans'], labels.zh, labels['zh-hant']].find(label => label && han.test(label.value))?.value
    const name = chinese || labels[intent.language]?.value || hit.label
    if (!name) return []
    return [{ hit, entity, name, geographic, countries, parentIds: entityIds(entity, 'P131').slice(0, 3),
      terms: namesAndAliases, match: direct ? 'exact' : exact ? 'alias' : 'fragment' }]
  })
  if (!points.length) return []
  const parents = await load(points.flatMap(point => [...point.parentIds, ...point.countries]), 'labels|claims', true).catch(() => ({}))
  const knownParents = { ...entities, ...parents }
  const upperIds = point => point.parentIds.flatMap(id => entityIds(knownParents[id], 'P131')).slice(0, 4)
  const needUpper = Boolean(intent.city) && points.some(point => point.hit.id !== intent.city.id && !point.parentIds.includes(intent.city.id))
  const upper = needUpper ? await load(points.flatMap(upperIds).filter(id => !knownParents[id] && !cachedMetro(id)), 'labels', true).catch(() => ({})) : {}
  return points.flatMap(({ hit, entity, name, geographic, countries, parentIds, terms, match }) => {
    const ancestry = [...new Set([...parentIds, ...(needUpper ? upperIds({ parentIds }) : [])])]
    if (intent.city && hit.id !== intent.city.id && !ancestry.includes(intent.city.id)) return []
    const metro = ancestry.map(cachedMetro).find(Boolean)
    const countryCode = countries.flatMap(id => claims(knownParents[id], 'P297')).find(code => /^[A-Z]{2}$/u.test(code))
    const city = intent.city?.city ?? metro?.[2]
    const countryIds = new Set(countries)
    const isCountry = id => countryIds.has(id) || Boolean(claims(knownParents[id] ?? upper[id], 'P297').length)
    const regionNames = [...new Set(ancestry.filter(id => !isCountry(id))
      .map(id => cachedMetro(id)?.[2] ?? labelsFor(knownParents[id] ?? upper[id], languages))
      .filter(Boolean))]
    const regionLabel = [...new Set([city, ...regionNames].filter(Boolean))].filter(value => value !== name).slice(0, 3).join(' · ')
    return [{ name, regionNames, regionLabel, city, countryCode,
      detail: [entity.labels?.en?.value, regionLabel]
      .filter((value, index, all) => value && value !== name && all.indexOf(value) === index).join(' · '),
      lon: geographic.longitude, lat: geographic.latitude, wikidata_id: hit.id, match_kind: match,
      aliases: [...new Set(terms)].slice(0, 32),
      prominence: Object.keys(entity.sitelinks ?? {}).filter(site => site.endsWith('wiki') && site !== 'commonswiki').length,
      related: city ? [{ name: city, query: city, relation: 'city' }] : [], relatedIds: parentIds.filter(id => !isCountry(id)),
      ...childLinks(entity, hit.id),
    }]
  })
}

const namesOf = labels => Object.values(labels).map(label => label.value)
const earthCoordinates = entity => claims(entity, 'P625').find(point => point?.globe?.endsWith('/Q2') &&
  Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180 && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90)

const childLimit = 12

function childLinks(entity, id) {
  const childIds = [...new Set(entityIds(entity, 'P527'))].filter(child => child !== id).slice(0, childLimit)
  return childIds.length ? { childIds } : {}
}

export async function childGlobalPlaces(fetchImpl, ids, language, signal) {
  const valid = [...new Set(ids.filter(id => /^Q[1-9]\d{0,11}$/u.test(id)))].slice(0, childLimit)
  const languages = language === 'zh' ? 'zh-hans|zh|zh-hant|en' : 'en|zh|zh-hans'
  const entities = await loadEntities(fetchImpl, valid, 'labels|claims', languages, signal)
  return valid.flatMap(id => {
    const entity = entities[id]
    const name = labelsFor(entity, languages)
    const point = earthCoordinates(entity)
    return name && point ? [{ name, query: name, lon: point.longitude, lat: point.latitude, wikidata_id: id, ...childLinks(entity, id) }] : []
  })
}

export async function relatedGlobalPlaces(fetchImpl, ids, language, signal) {
  const valid = ids.filter(id => /^Q[1-9]\d{0,11}$/u.test(id)).slice(0, 3)
  if (!valid.length) return []
  const { entities = {} } = await api(fetchImpl, { action: 'wbgetentities', ids: valid.join('|'), props: 'labels', languages: language === 'zh' ? 'zh-hans|zh|en' : 'en|zh' }, signal)
  return valid.flatMap(id => {
    const name = namesOf(entities[id]?.labels ?? {})[0]
    return name ? [{ name, query: name, relation: 'administration' }] : []
  })
}
