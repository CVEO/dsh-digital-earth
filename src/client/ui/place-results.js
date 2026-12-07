/** Keep provider order intact, including distinct POIs which happen to share a name. */
export function placeKey(row) {
  return row.poiId ? `${row.source?.id ?? ''}:${row.poiId}` : JSON.stringify([row.name, row.region, row.adcode, row.lon, row.lat, row.address, row.detail])
}

export function mergePlacePage(previous, response, request, append) {
  const rows = Array.isArray(response.results) ? response.results : []
  if (append && !rows.length && !response.nextPage) return { ...previous, nextPage: null }
  const items = new Map((append ? previous.rows : []).map(row => [placeKey(row), row]))
  for (const row of rows) if (row?.name) items.set(placeKey(row), row)
  const total = Number.isSafeInteger(response.total) && response.total >= 0 ? response.total : null
  const maxResults = Number.isSafeInteger(response.maxResults) && response.maxResults > 0 ? response.maxResults : null
  const available = Math.min(total ?? 0, maxResults ?? Infinity)
  const totalPages = response.pagination === 'pages' && total > 0 && Number.isInteger(response.pageSize) && response.pageSize > 0
    ? Math.ceil(available / response.pageSize) : null
  return {
    rows: [...items.values()], request, total, totalPages, maxResults, pageNumber: response.page ?? request.page ?? 1,
    fallback: response.fallback ?? (append ? previous.fallback : undefined),
    fallbackReason: response.fallbackReason ?? (append ? previous.fallbackReason : undefined),
    limited: response.pagination === 'limited', nextPage: response.nextPage > (request.page || 1) ? response.nextPage : null,
  }
}

export function placeScope(mode, selection) {
  if (mode === 'text') return undefined
  if (mode === 'around') {
    return selection?.kind === 'point' && [selection.lon, selection.lat].every(Number.isFinite)
      ? { mode, center: [selection.lon, selection.lat], radius: 1000 } : null
  }
  if (mode === 'polygon') {
    return selection?.ring?.length >= 3 && !['screen', 'objects', 'point'].includes(selection.kind)
      && selection.ring.every(point => Array.isArray(point) && point.length >= 2 && point.slice(0, 2).every(Number.isFinite))
      ? { mode, ring: selection.ring.map(point => point.slice(0, 2)) } : null
  }
  return { mode }
}

export function canLocate(row) {
  const box = row?.bbox
  return [row?.lon, row?.lat].every(Number.isFinite) ||
    Boolean(box && [box.west, box.south, box.east, box.north].every(Number.isFinite))
}

export function placeDetail(row) {
  const location = row.detail || [row.district, row.address].filter(Boolean).join(' · ')
  return [...new Set([row.typeLabel || row.level, location].filter(Boolean))].join(' · ')
    || (Number.isFinite(row.lon) && Number.isFinite(row.lat) ? [row.lon, row.lat].map(n => n.toFixed(4)).join(', ') : '')
}
