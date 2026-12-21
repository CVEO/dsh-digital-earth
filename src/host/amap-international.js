import { amapResults } from './amap-scope.js'

const domestic = new Set(['CN', 'HK', 'MO', 'TW'])
export const internationalCountry = code => /^[A-Z]{2}$/u.test(code ?? '') && !domestic.has(code)
const internationalErrors = new Map([
  ['10001', 'amap_invalid_key'], ['10003', 'amap_key_daily_limit'], ['10012', 'amap_overseas_denied'],
  ['10041', 'amap_overseas_denied'], ['10044', 'amap_account_daily_limit'], ['10045', 'amap_overseas_daily_limit'],
  ['20011', 'amap_overseas_denied'], ['40003', 'amap_overseas_balance'],
])

export function isAmapInternationalLimit(code) {
  return code?.endsWith('_daily_limit') || code === 'amap_overseas_balance'
}

// Amap country adcodes start with the three-digit country code; ICU exposes
// the ISO numeric to alpha-2 aliases via locale canonicalization.
let countryCodes
function countryAdcode(country) {
  if (!countryCodes) {
    countryCodes = new Map(Array.from({ length: 1000 }, (_, number) => {
      const code = String(number).padStart(3, '0')
      return [new Intl.Locale(`en-${code}`).region, code]
    }))
    // ICU aliases some retired codes to their modern successor. Prefer the current ISO codes.
    for (const [region, code] of Object.entries({ RU: '643', CZ: '203', ET: '231', FR: '250', DE: '276', CW: '531',
      SA: '682', FM: '583', RS: '688', YE: '887', SD: '729', JE: '832' })) countryCodes.set(region, code)
  }
  return `${countryCodes.get(country) ?? '000'}000000`
}

export async function amapInternationalSearch({ query, country, key, language, signal, fetch }) {
  if (!key) throw Object.assign(new Error('key'), { status: 409, code: 'key' })
  const url = new URL('https://sg-restapi.opnavi.com/v3/place/text')
  const city = countryAdcode(country)
  url.search = new URLSearchParams({ key, keywords: query, city, langCode: language, offset: '6', extensions: 'all' })
  const response = await fetch(url, { signal, redirect: 'error' })
  if (!response.ok) {
    await response.body?.cancel()
    const code = response.status === 429 ? 'rate' : [401, 403].includes(response.status) ? 'amap_overseas_denied' : 'provider'
    throw Object.assign(new Error('amap_international'), { status: response.status, code })
  }
  const data = await response.json()
  const code = internationalErrors.get(String(data?.infocode))
  if (code) {
    throw Object.assign(new Error('amap_international'), { code })
  }
  const countryPrefix = city.slice(0, 3)
  let rows
  try { rows = amapResults(data, 6, country) }
  catch (error) {
    if (error.code === 'denied') error.code = 'amap_overseas_denied'
    throw error
  }
  if (countryPrefix === '000') return rows
  const ids = new Set((Array.isArray(data.pois) ? data.pois : []).filter(row => !row.adcode ||
    String(row.adcode).startsWith(countryPrefix)).map(row => row.id))
  return rows.filter(row => ids.has(row.poiId))
}
