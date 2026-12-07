const buildingSuffix = /((?:综合实验|综合教学|实验|教学|科研|实训|行政|办公|综合)?)(?:大)?楼$/u
const organization = /^(.+?(?:大学|学院|学校|中学|小学))(?:[\p{Script=Han}]{2,6}?(?:学部|校区))?(.+)$/u
const aliasKey = name => name.normalize('NFKC').replace(/\s+/gu, '')

// Wuhan University uses both names for the building at its Faculty of Information Sciences.
// https://news.whu.edu.cn/info/1002/67796.htm
// https://www.sgg.whu.edu.cn/info/1348/37411.htm
const knownBuildings = [{
  query: '武汉大学星湖综合实验大楼',
  names: ['星湖综合实验大楼', '武汉大学星湖综合实验大楼', '武汉大学信息学部星湖综合实验大楼'],
  aliases: ['星湖楼', '星湖综合实验楼', '武大星湖楼', '武汉大学星湖楼', '武汉大学信息学部星湖楼', '武大信息学部星湖楼', '武大信部星湖楼'],
  locality: /武汉|洪山区|Wuhan|Hongshan/iu,
  // OSM way 505746697, center reported at https://mapcarta.com/W505746697.
  mapPoint: { lon: 114.35034, lat: 30.52965 },
  detail: '湖北省武汉市洪山区 · 武汉大学信息学部',
}]

export function knownBuilding(name) {
  const key = aliasKey(name)
  return knownBuildings.find(record => [...record.names, ...record.aliases].includes(key))
}

export function matchesKnownBuilding(record, row) {
  return Boolean(record && record.names.includes(aliasKey(row.name ?? '')) &&
    record.locality.test(`${row.name ?? ''} ${row.detail ?? ''}`))
}

export function buildingName(name) {
  const key = aliasKey(name)
  const suffix = key.match(buildingSuffix)
  if (!suffix) return null
  const qualifiedStem = key.slice(0, -suffix[0].length)
  const campus = qualifiedStem.match(organization)
  const stem = campus?.[2] ?? qualifiedStem
  if (!/^[\p{Script=Han}]{2,12}$/u.test(stem)) return null
  return { stem, qualifiedStem, campus: campus?.[1], type: suffix[1].replace(/^综合(?=.)/u, '') }
}

export function matchesBuildingAbbreviation(building, row) {
  if (!building) return false
  const candidate = buildingName(row.name ?? '')
  return Boolean(candidate && building.stem === candidate.stem &&
    (!building.type || !candidate.type || building.type === candidate.type) &&
    (!building.campus || `${row.name ?? ''} ${row.detail ?? ''}`.includes(building.campus)))
}

export function providerAliases(...values) {
  return [...new Set(values.flat().filter(name => typeof name === 'string')
    .flatMap(name => name.split(/[;；]/u)).map(name => name.trim())
    .filter(name => name.length >= 2 && name.length <= 160))].slice(0, 48)
}

export function osmAliases(tags) {
  return providerAliases(...Object.entries(tags ?? {})
    .filter(([key]) => /^(?:loc_name|alt_name|old_name|short_name|official_name|name):[\w-]+$|^(?:loc_name|alt_name|old_name|short_name|official_name)$/u.test(key))
    .map(([, value]) => value))
}
