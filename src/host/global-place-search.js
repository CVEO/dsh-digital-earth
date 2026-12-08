import { isPlaceFragment } from '../shared/place-text.js'

const endpoint = 'https://www.wikidata.org/w/api.php'
const userAgent = 'DSH-Digital-Earth/1.8 (+https://github.com/CVEO/dsh-digital-earth)'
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
  ['Q1867', 'TW', '台北', '台北市', '臺北', '臺北市', 'Taipei'],
  ['Q64', 'DE', '柏林', 'Berlin'],
  ['Q1711', 'DE', '波茨坦', 'Potsdam'],
  ['Q85', 'EG', '开罗', '開羅', 'Cairo'],
  ['Q30832', 'EG', '吉萨', '吉薩', 'Giza'],
]
const countriesByCode = new Intl.DisplayNames('zh-Hans', { type: 'region' })
const contextSeparator = /^[\s,、:-]+/u

function prefixed(input, options) {
  return options.find(({ name }) => input.toLowerCase().startsWith(name.toLowerCase()) &&
    (han.test(name) || contextSeparator.test(input.slice(name.length))))
}

const metroNames = metros.flatMap(([id, code, city, ...names]) => [city, ...names].map(name => ({ id, code, city, name })))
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
  const city = after(remainder, metro).length >= 2 && (!country || metro?.code === country.code) ? metro : undefined
  const term = after(remainder, city)
  return { term, country, city, language: queryLanguage(term) }
}

async function api(fetchImpl, params, signal) {
  const url = new URL(endpoint)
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

function claims(entity, property) {
  return (entity?.claims?.[property] ?? [])
    .filter(claim => claim.rank !== 'deprecated' && claim.mainsnak?.datavalue)
    .sort((a, b) => Number(b.rank === 'preferred') - Number(a.rank === 'preferred'))
    .map(claim => claim.mainsnak.datavalue.value)
}

export async function searchGlobalPlaces(fetchImpl, intent, signal) {
  const [places, regions] = await Promise.all([
    candidates(fetchImpl, intent.term, intent.language, signal),
    intent.country ? candidates(fetchImpl, intent.country.english, 'en', signal) : [],
  ])
  if (!places.length) return []
  const ids = [...new Set([...places, ...regions].map(hit => hit.id))].join('|')
  const languages = [...new Set(['zh-hans', 'zh-hant', 'zh', 'en', intent.language])].join('|')
  const { entities = {} } = await api(fetchImpl, { action: 'wbgetentities', ids, props: 'labels|aliases|claims|sitelinks', languages }, signal)
  const country = intent.country && regions.find(({ id }) => claims(entities[id], 'P297').includes(intent.country.code))?.id
  if (intent.country && !country) return []

  const term = canonical(intent.term)
  return places.flatMap(hit => {
    const entity = entities[hit.id]
    const labels = entity?.labels ?? {}
    const names = Object.values(labels).map(label => label.value)
    const aliases = Object.values(entity?.aliases ?? {}).flatMap(entries => entries.map(alias => alias.value))
    const direct = names.some(name => typeof name === 'string' && canonical(name) === term)
    const terms = [hit.match?.text, ...names, ...aliases].filter(name => typeof name === 'string')
    const exact = terms.some(name => canonical(name) === term)
    if (!exact && !terms.some(name => isPlaceFragment(term, canonical(name)))) return []
    if (country && hit.id !== country && !claims(entity, 'P17').some(value => value?.id === country)) return []
    const parentIds = claims(entity, 'P131').map(value => value?.id).filter(Boolean)
    if (intent.city && hit.id !== intent.city.id && !parentIds.includes(intent.city.id) &&
      !metros.find(([id, code, city, ...names]) => id === intent.city.id && [city, ...names].some(name =>
        [hit.description, ...namesOf(labels), ...aliases].some(text => text?.toLowerCase().includes(name.toLowerCase()))))) return []
    const geographic = earthCoordinates(entity)
    if (!geographic) return []
    const chinese = [labels['zh-hans'], labels.zh, labels['zh-hant']].find(label => label && han.test(label.value))?.value
    const name = chinese || labels[intent.language]?.value || hit.label
    if (!name) return []
    const placeCity = intent.city ?? metros.map(([id, code, city]) => ({ id, code, city })).find(item => parentIds.includes(item.id))
    return [{ name, detail: [labels.en?.value, placeCity?.city, intent.country?.name ?? (placeCity && countriesByCode.of(placeCity.code)), hit.description]
      .filter((value, index, all) => value && value !== name && all.indexOf(value) === index).join(' · '),
      lon: geographic.longitude, lat: geographic.latitude, wikidata_id: hit.id, match_kind: direct ? 'exact' : exact ? 'alias' : 'fragment',
      aliases: [...new Set(terms)].slice(0, 32),
      prominence: Object.keys(entity.sitelinks ?? {}).filter(site => site.endsWith('wiki') && site !== 'commonswiki').length,
      related: placeCity ? [{ name: placeCity.city, query: placeCity.city, relation: 'city' }] : [], relatedIds: parentIds.slice(0, 3),
    }]
  })
}

const namesOf = labels => Object.values(labels).map(label => label.value)
const earthCoordinates = entity => claims(entity, 'P625').find(point => point?.globe?.endsWith('/Q2') &&
  Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180 && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90)

export async function relatedGlobalPlaces(fetchImpl, ids, language, signal) {
  const valid = ids.filter(id => /^Q[1-9]\d{0,11}$/u.test(id)).slice(0, 3)
  if (!valid.length) return []
  const { entities = {} } = await api(fetchImpl, { action: 'wbgetentities', ids: valid.join('|'), props: 'labels', languages: language === 'zh' ? 'zh-hans|zh|en' : 'en|zh' }, signal)
  return valid.flatMap(id => {
    const name = namesOf(entities[id]?.labels ?? {})[0]
    return name ? [{ name, query: name, relation: 'administration' }] : []
  })
}
