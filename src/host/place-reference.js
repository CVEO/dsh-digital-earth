import { canonical } from './global-place-search.js'

// The report identifies the bridge. The short reach and anchor were traced on
// Tianditu img_w level 18, with the anchor in visible water south of the bridge.
const references = [{
  query: /^(?:(?:湖北省?)?(?:荆州市?)?公安县?|湖北省?(?:荆州市?)?|荆州市?|青吉(?:工业园区?)?)?丹水河(?:民生四路(?:桥|河段)?)?$/u,
  district: /^421022/u,
  regions: new Set(['420000', '421000', '421022']),
  name: '丹水河',
  zh: { name: '丹水河（民生四路河段）', regionLabel: '湖北省 · 荆州市 · 公安县' },
  en: { name: 'Danshui River (Minsheng 4th Road crossing)', regionLabel: 'Gong’an County · Jingzhou · Hubei' },
  coordinates: [112.28446, 30.01097],
  referenceLine: [[112.284195, 30.013090], [112.284259, 30.012495], [112.284345, 30.011873],
    [112.284420, 30.011241], [112.28446, 30.01097], [112.284527, 30.010423], [112.284603, 30.009829]],
  sourceUrl: 'https://feng.ifeng.com/c/8yTZYMr13MW',
  geometryUrl: 'https://www.openstreetmap.org/way/793504581',
}]

export function includePlaceReferences(body, result) {
  if (body.suggest || body.mode) return result
  const ranked = result.candidates ?? result.results
  const input = canonical(body.query)
  const added = references.filter(reference => reference.query.test(input) &&
    (!body.region || reference.regions.has(body.region)) && !ranked.some(row => row.coordinates &&
      canonical(row.name) === reference.name && reference.district.test(String(row.adcode ?? ''))))
    .map(reference => {
      const { coordinates, sourceUrl, geometryUrl } = reference
      const [lon, lat] = coordinates
      const locale = body.language === 'en' ? 'en' : 'zh'
      return { ...reference[locale], lon, lat, coordinates, countryCode: 'CN', coordinate_system: 'WGS84',
        source: { id: 'place-reference', type: 'reference', name: locale === 'zh' ? '资料定位' : 'Source-based location' },
        reference_point: 'mapped_crossing', reference_line: reference.referenceLine, sourceUrl, geometryUrl }
    })
  if (!added.length) return result

  const exact = ranked.filter(row => row.match_kind === 'exact')
  const rows = [...exact, ...added, ...ranked.filter(row => row.match_kind !== 'exact')]
  const pageSize = body.pageSize ?? 8
  return { ...result, unresolved: false, clarification: undefined, results: rows.slice(0, pageSize),
    ...(result.candidates && { candidates: rows, pageSize }),
    ...(Number.isSafeInteger(result.total) && { total: result.total + added.length }) }
}
