import { canonical } from './global-place-search.js'
import { matchesPlaceLocality, splitPlaceLocality } from './place-fuzzy.js'

const suffix = /(?:街道|[镇乡])$/u
const stem = name => canonical(name).replace(suffix, '')
const sharedSounds = ['州洲', '岗冈', '泾经', '岭领', '桥乔', '圩墟', '藤滕']
const townLevel = /^(?:乡镇|镇|乡|街道|township|street)$/iu

const historicalSeats = [{
  query: /^(?:古)?睦州$/u, name: '睦州（梅城镇）', town: '梅城镇',
  address: '浙江省杭州市建德市梅城镇', adcode: '330182',
  sourceUrl: 'https://www.jiande.gov.cn/module/download/downfile.jsp?classid=0&filename=897b4023c6e247d89f776bad185ce0e3.pdf#page=6',
}]

function similarNames(name) {
  const chars = Array.from(name)
  return chars.flatMap((char, index) => {
    const pair = sharedSounds.find(group => group.includes(char))
    return pair ? [chars.with(index, pair.replace(char, '')).join('')] : []
  }).slice(0, 2)
}

export function amapLocalityIntent(query) {
  const { regions, name } = splitPlaceLocality(query)
  const key = stem(name)
  if (!/^[\p{Script=Han}]{2,5}$/u.test(key)) return null
  return { name, key, regions, variants: similarNames(key), historical: historicalSeats.find(row => row.query.test(canonical(query))) }
}

function governmentTown(row) {
  return row.name.match(/^(.{2,9}(?:街道|[镇乡]))(?:人民政府|办事处)$/u)?.[1]
}

export async function enrichAmapLocalities(body, intent, native, lookup, deadline) {
  if (!native || !intent.historical && native.results.some(row => row.coordinates && canonical(row.name) === canonical(body.query))) return native
  const signal = AbortSignal.any([deadline, AbortSignal.timeout(2300)])
  const find = (query, mode, pageSize = 8) => lookup({ ...body, query, scope: { mode }, pageSize }, signal)
    .then(result => result?.results ?? [], () => [])
  const qualifies = row => !intent.regions.length || matchesPlaceLocality(row, intent.regions)
  const names = new Set([intent.key, ...intent.variants])
  const geocodedTown = (rows, name, code) => rows.find(row => row.coordinates && row.adcode === code &&
    townLevel.test(row.level ?? '') && canonical(row.name).endsWith(canonical(name)) && qualifies(row))

  async function history() {
    const seat = intent.historical
    if (!seat || body.region && !seat.adcode.startsWith(body.region.replace(/(?:0000|00)$/u, ''))) return null
    const row = geocodedTown(await find(seat.address, 'address', 3), seat.town, seat.adcode)
    return row && { ...row, name: seat.name, locality_match: 'historical', sourceUrl: seat.sourceUrl,
      reference_point: 'town_anchor', placeType: 'locality' }
  }

  async function modern() {
    const officials = native.results.flatMap(row => {
      const name = governmentTown(row)
      return name && names.has(stem(name)) && row.adcode && qualifies(row)
        ? [{ name, evidence: row, government: /乡镇级政府|街道办事处/u.test(row.typeLabel ?? '') }] : []
    })
    const tips = officials.length ? [] : await find(intent.name, 'tips')
    const proposals = [...officials, ...tips.filter(row => suffix.test(row.name) && names.has(stem(row.name)) && row.adcode && qualifies(row))
      .map(row => ({ name: row.name, evidence: row, government: false }))]
    const probes = [...new Set((proposals.length ? proposals.map(row => row.name) : [intent.name, ...intent.variants]))].slice(0, 2)
    const areas = (await Promise.all(probes.map(query => find(query, 'district')))).flat()
    const confirmed = new Map()
    for (const district of areas) {
      if (district.level !== 'street' || !names.has(stem(district.name)) || !district.adcode) continue
      confirmed.set(`${district.adcode}:${district.name}`, district)
    }
    for (const item of officials) {
      const key = `${item.evidence.adcode}:${item.name}`
      if (item.government && item.evidence.coordinates && !confirmed.has(key)) {
        confirmed.set(key, { name: item.name, adcode: item.evidence.adcode })
      }
    }
    return (await Promise.all([...confirmed.values()].slice(0, 3).map(async district => {
      const name = district.name
      const fixed = proposals.find(item => item.name === name && item.evidence.adcode === district.adcode)
      const earlier = fixed?.evidence ?? native.results.find(row => row.adcode === district.adcode && row.regionLabel && qualifies(row))
      if (intent.regions.length && earlier && !qualifies(earlier)) return null
      const location = earlier?.regionLabel ?? intent.regions.join('')
      const address = location.replace(/\s*·\s*/gu, '') + name
      const point = geocodedTown(await find(address, 'address', 3), name, district.adcode)
        ?? (fixed?.government && fixed.evidence.coordinates ? fixed.evidence : null)
      if (!point || !qualifies(point)) return null
      return { ...point, name, poiId: undefined, address: undefined, detail: undefined,
        locality_match: stem(name) === intent.key ? 'exact' : 'correction',
        reference_point: point === fixed?.evidence ? 'town_office' : 'town_anchor', placeType: 'locality' }
    }))).filter(Boolean)
  }

  const [historical, towns] = await Promise.all([history(), modern()])
  if (!historical && !towns.length) return native
  // Keep the native paging size while adding the independently checked town candidates.
  const added = historical ? [historical, ...towns] : towns
  return { ...native, results: [...added, ...native.results],
    ...(Number.isSafeInteger(native.total) && { total: native.total + added.length }) }
}
