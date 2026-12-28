/**
 * client/nearby-water-audit.js — objective GIS helpers for river-corridor
 * nearby inspection: perpendicular distance to a river reach, corridor polygon
 * generation, relative DEM elevation formatting, and neutral AI spatial briefs.
 *
 * Intentionally avoids assigning risk scores or inferred pollutant claims to
 * named businesses based solely on POI names.
 */

/** Perpendicular distance in meters from [lon, lat] to a WGS84 polyline [[lon, lat], ...]. */
export function distanceToRiverMeters(point, line) {
  if (!point || !Array.isArray(line) || line.length < 2) return null
  const [lon, lat] = point
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null
  const cosLat = Math.max(0.05, Math.cos((lat * Math.PI) / 180))
  const toXY = ([x, y]) => [(x - lon) * 111320 * cosLat, (y - lat) * 110574]
  let best = Infinity
  for (let i = 0; i < line.length - 1; i += 1) {
    const [ax, ay] = toXY(line[i])
    const [bx, by] = toXY(line[i + 1])
    const dx = bx - ax
    const dy = by - ay
    const lenSq = dx * dx + dy * dy
    const t = lenSq > 0 ? Math.max(0, Math.min(1, (-ax * dx - ay * dy) / lenSq)) : 0
    const px = ax + t * dx
    const py = ay + t * dy
    const dist = Math.hypot(px, py)
    if (dist < best) best = dist
  }
  return Number.isFinite(best) ? Math.round(best) : null
}

/** Build a closed 4-corner corridor polygon around a river reach (extends longitudinally too). */
export function buildRiverCorridorRing(line, halfWidthMeters = 800, extendMeters = 1200) {
  if (!Array.isArray(line) || line.length < 2) return null
  const start = line[0]
  const end = line[line.length - 1]
  const midLon = (start[0] + end[0]) / 2
  const midLat = (start[1] + end[1]) / 2
  const cosLat = Math.max(0.05, Math.cos((midLat * Math.PI) / 180))
  const sx = (start[0] - midLon) * 111320 * cosLat
  const sy = (start[1] - midLat) * 110574
  const ex = (end[0] - midLon) * 111320 * cosLat
  const ey = (end[1] - midLat) * 110574
  const vx = ex - sx
  const vy = ey - sy
  const len = Math.hypot(vx, vy)
  if (len < 1) return null
  const ux = vx / len
  const uy = vy / len
  const nx = -uy
  const ny = ux
  const a = [sx - ux * extendMeters, sy - uy * extendMeters]
  const b = [ex + ux * extendMeters, ey + uy * extendMeters]
  const toLonLat = ([x, y]) => [
    Number((midLon + x / (111320 * cosLat)).toFixed(6)),
    Number((midLat + y / 110574).toFixed(6)),
  ]
  return [
    toLonLat([a[0] + nx * halfWidthMeters, a[1] + ny * halfWidthMeters]),
    toLonLat([b[0] + nx * halfWidthMeters, b[1] + ny * halfWidthMeters]),
    toLonLat([b[0] - nx * halfWidthMeters, b[1] - ny * halfWidthMeters]),
    toLonLat([a[0] - nx * halfWidthMeters, a[1] - ny * halfWidthMeters]),
  ]
}

export function formatElevationDiff(t, deltaH) {
  if (!Number.isFinite(deltaH)) return null
  if (deltaH >= 1.5) return { kind: 'up', text: t('places.nearbyElevHigh', { n: `+${deltaH.toFixed(1)}` }) }
  if (deltaH <= -1.5) return { kind: 'down', text: t('places.nearbyElevLow', { n: deltaH.toFixed(1) }) }
  return { kind: 'flat', text: t('places.nearbyElevFlat') }
}

export function buildNearbySpatialBrief({ title, center, areaLabel, rows, starredIds, elevations, riverLine, compassOf, groupLabelOf, en = false }) {
  const starredSet = starredIds ?? new Set()
  const ranked = rows.map(item => ({
    item,
    starred: starredSet.has(item.id),
    riverMeters: distanceToRiverMeters([item.lon, item.lat], riverLine),
    deltaH: elevations?.get(item.id),
  })).sort((a, b) => {
    if (a.starred !== b.starred) return Number(b.starred) - Number(a.starred)
    if (Number.isFinite(a.riverMeters) && Number.isFinite(b.riverMeters)) return a.riverMeters - b.riverMeters
    return (a.item.meters ?? Infinity) - (b.item.meters ?? Infinity)
  })

  const sample = ranked.slice(0, 18)
  const coordText = Array.isArray(center) ? `${center[0].toFixed(5)}, ${center[1].toFixed(5)} (WGS84)` : '—'

  if (en) {
    return [
      `[Nearby Spatial Features Summary]`,
      `Reference location: ${title} · ${coordText}`,
      `Scope: ${areaLabel} · ${rows.length} visible features${starredSet.size ? ` (${starredSet.size} manually marked for follow-up)` : ''}`,
      '',
      'Objective spatial proximity list (public map POIs & terrain relief):',
      ...sample.map(({ item, starred, riverMeters, deltaH }, i) => {
        const dist = item.meters >= 1000 ? `${(item.meters / 1000).toFixed(1)} km` : `${item.meters} m`
        const river = Number.isFinite(riverMeters) ? `, ${riverMeters} m to river` : ''
        const elev = Number.isFinite(deltaH) ? `, Δh ${deltaH >= 0 ? '+' : ''}${deltaH.toFixed(1)} m` : ''
        const tag = item.category || groupLabelOf(item.group)
        return `${i + 1}. ${starred ? '[Marked] ' : ''}[${tag}] ${item.name || tag} (${dist} ${compassOf(item.bearing)}${river}${elev}) — ${item.detail || item.source}`
      }),
      '',
      'Note: These entries reflect spatial proximity from public map sources only and contain no discharge, permit, or pipe-network evidence. Please do not infer wrongdoing for any entity; help organize follow-up public-record checks and field/hydrologic observation priorities.',
    ].join('\n')
  }

  return [
    `【周边地物客观空间分布摘要】`,
    `参考位置：${title}（${coordText}）`,
    `分析范围：${areaLabel} · 当前显示 ${rows.length} 条${starredSet.size ? `（人工标记待核查 ${starredSet.size} 条）` : ''}`,
    '',
    '按空间邻近关系整理的周边地物（来源：公开地图 POI 与地形高程）：',
    ...sample.map(({ item, starred, riverMeters, deltaH }, i) => {
      const dist = item.meters >= 1000 ? `${(item.meters / 1000).toFixed(1)} km` : `${item.meters} m`
      const river = Number.isFinite(riverMeters) ? ` · 距河 ${riverMeters} m` : ''
      const elev = Number.isFinite(deltaH) ? ` · 高程差 ${deltaH >= 0 ? '+' : ''}${deltaH.toFixed(1)} m` : ''
      const tag = item.category || groupLabelOf(item.group)
      return `${i + 1}. ${starred ? '★[待核查] ' : ''}[${tag}] ${item.name || tag}（${dist} ${compassOf(item.bearing)}${river}${elev}）｜${item.detail || item.source}`
    }),
    '',
    '说明：以上仅为公开地图空间邻近信息与相对高程差，不包含工艺、排污许可或排放证据，请勿据此推定任何具体企业存在排污问题。请协助梳理公开资料核查建议与水文采样/现场观察优先方向。',
  ].join('\n')
}

export function buildEntityLookupBrief({ item, detail, refTitle, riverMeters, deltaH, compass, groupLabel, en = false }) {
  const merged = { ...item, ...detail }
  const name = merged.name || merged.category || groupLabel || '—'
  const coord = [merged.lon, merged.lat].every(Number.isFinite) ? `${merged.lon.toFixed(5)}, ${merged.lat.toFixed(5)} (WGS84)` : '—'
  const dist = Number.isFinite(merged.meters)
    ? (merged.meters >= 1000 ? `${(merged.meters / 1000).toFixed(1)} km` : `${merged.meters} m`) : ''
  const spatial = [
    dist && (compass ? `${dist} · ${compass}` : dist),
    Number.isFinite(riverMeters) && (en ? `${riverMeters} m to river` : `距河 ${riverMeters} m`),
    Number.isFinite(deltaH) && (en ? `Δh ${deltaH >= 0 ? '+' : ''}${deltaH.toFixed(1)} m` : `高程差 ${deltaH >= 0 ? '+' : ''}${deltaH.toFixed(1)} m`),
  ].filter(Boolean).join(' · ')
  const typeText = merged.typeLabel ? [...new Set(merged.typeLabel.split(';').map(s => s.trim()).filter(Boolean))].join(' / ') : (merged.category || groupLabel)
  const extra = [
    merged.businessArea && (en ? `Area: ${merged.businessArea}` : `所属区域/园区：${merged.businessArea}`),
    merged.tel && (en ? `Phone: ${merged.tel}` : `公开电话：${merged.tel}`),
    merged.tags && (en ? `Map tags: ${merged.tags}` : `地图标签：${merged.tags}`),
    merged.osmTags && (en
      ? `OSM tags: ${Object.entries(merged.osmTags).map(([k, v]) => `${k}=${v}`).join(', ')}`
      : `OSM 属性：${Object.entries(merged.osmTags).map(([k, v]) => `${k}=${v}`).join('，')}`),
  ].filter(Boolean)

  if (en) {
    return [
      `[Public Information Lookup Request]`,
      `Entity: ${name}`,
      typeText && `Map category: ${typeText}`,
      merged.detail && `Address: ${merged.detail}`,
      `Coordinates: ${coord}`,
      refTitle && spatial && `Relative to ${refTitle}: ${spatial}`,
      ...extra,
      merged.sourceUrl && `Map source: ${merged.sourceUrl}`,
      '',
      'Please look up publicly available information for this entity (registered business scope, main products/operations, facility overview, and any public announcements or news) with verifiable source links. Report verified public details only and do not assume any violation without direct evidence.',
    ].filter(Boolean).join('\n')
  }

  return [
    `【地图实体公开信息查询】`,
    `名称：${name}`,
    typeText && `地图分类：${typeText}`,
    merged.detail && `地址：${merged.detail}`,
    `坐标：${coord}`,
    refTitle && spatial && `相对参考点（${refTitle}）：${spatial}`,
    ...extra,
    merged.sourceUrl && `地图来源：${merged.sourceUrl}`,
    '',
    '请帮我联网检索该实体的公开资料，包括：工商经营范围、主营产品或设施用途、公开环评/排污许可或相关新闻报道，并尽量附上可核查的出处链接。请仅陈述客观公开信息，不要在缺乏直接证据时推断其存在违法或排污行为。',
  ].filter(Boolean).join('\n')
}
