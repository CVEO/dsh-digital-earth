import { canonical } from './global-place-search.js'

// The scenic areas surround the lake. They are subdivisions of the scenic area,
// not bodies of water contained by the lake itself.
const eastLakeSource = 'https://www.whdonghu.gov.cn/zwgk_6255/xxgkml/jgsz/dwjj/'
const eastLakeWaterSource = 'https://hbj.wuhan.gov.cn/fbjd_19/xxgkml/ghjh/sswgh/202301/t20230119_2136681.html'
const eastLakeNames = /^(?:武汉)?东湖(?:(?:生态旅游(?:风景)?|旅游|风景名胜|风景)区)?$|^eastlake(?:scenicarea)?(?:wuhan)?$/u
export const isEastLakeName = name => eastLakeNames.test(canonical(name))
const eastLakeSections = [
  ['听涛景区', 'Tingtao Scenic Area'],
  ['磨山景区', 'Moshan Scenic Area'],
  ['落雁景区', 'Luoyan Scenic Area'],
  ['吹笛景区', 'Chuidi Scenic Area'],
]
const atEastLake = ({ lon, lat }) => lon >= 114.32 && lon <= 114.52 && lat >= 30.49 && lat <= 30.64
const liyuan = { name: '东湖生态旅游风景区梨园', query: '东湖梨园' }
const greenway = { name: '东湖绿道', query: '东湖绿道' }
// Published monitoring sites, used as reference points when the map has no lake feature.
const eastLakeWaters = [['郭郑湖', 'Guozheng Lake', 114.3804, 30.5536], ['汤菱湖', 'Tangling Lake', 114.4015, 30.5726]]

export function listedPlaceChildren(place, language) {
  if (place.wikidata_id !== 'Q845631' && !(isEastLakeName(place.name) && atEastLake(place))) return []

  const item = ([zh, en], query, sourceUrl, group) => ({ name: language === 'en' ? en : zh, query, sourceUrl, group })
  const sections = eastLakeSections.map(section => item(section, `东湖${section[0]}`, eastLakeSource, 'scenic'))
  sections.splice(2, 0, item([greenway.name, 'East Lake Greenway'], greenway.query, eastLakeSource, 'scenic'))
  return [...sections,
    ...eastLakeWaters.map(water => item(water, water[0], eastLakeWaterSource, 'water'))]
}

export function listedScenicChildren(place, language) {
  const sections = listedPlaceChildren(place, language).filter(item => item.group === 'scenic')
  return sections.length ? [{ name: language === 'en' ? 'East Lake Liyuan' : liyuan.query,
    query: liyuan.query, sourceUrl: eastLakeSource, group: 'scenic' }, ...sections] : []
}

export function listedChildIntent(query, nearby) {
  const full = canonical(query)
  const nearParent = nearby && atEastLake({ lon: nearby[0], lat: nearby[1] })
  if (['东湖梨园', '武汉梨园', '武汉东湖梨园'].includes(full)) return liyuan
  if (full === '梨园') return { ...liyuan, ambiguous: !nearParent }
  const text = full.replace(/^武汉/u, '')
  if (text === greenway.name || text === 'eastlakegreenway') return greenway
  const water = eastLakeWaters.find(([name, english]) => [name, `东湖${name}`, canonical(english)].includes(text))
  if (water) return { name: water[0], query: water[0] }
  for (const [name, en] of eastLakeSections) {
    const short = name.slice(0, -2)
    const child = { name, query: `东湖${name}` }
    if (full === short) return { ...child, ambiguous: !nearParent }
    if ([name, child.query, `东湖${short}`, `${short}东湖`, `${name}东湖`, canonical(en)].includes(text)) return child
  }
}

export function matchesListedChild(intent, row) {
  return Boolean(intent && atEastLake(row) && [intent.name, intent.query, `东湖${intent.name}`].includes(canonical(row.name)))
}

export function listedWaterReference(intent) {
  const water = eastLakeWaters.find(([name]) => name === intent?.name)
  if (!water) return null
  const [name, , lon, lat] = water
  return { name, lon, lat, city: '武汉市', regionLabel: '湖北省 · 武汉市 · 东湖', reference_point: 'monitoring', sourceUrl: eastLakeWaterSource }
}
