/** Keep provider order intact, including distinct POIs which happen to share a name. */
export function placeKey(row) {
  return row.poiId ? `${row.source?.id ?? ''}:${row.poiId}` : JSON.stringify([row.name, row.region, row.adcode, row.lon, row.lat, row.address, row.detail])
}

export function placePage(response, request) {
  const rows = Array.isArray(response.results) ? response.results : []
  const named = list => [...new Map(list.filter(row => row?.name).map(row => [placeKey(row), row])).values()]
  const total = Number.isSafeInteger(response.total) && response.total >= 0 ? response.total : null
  const maxResults = Number.isSafeInteger(response.maxResults) && response.maxResults > 0 ? response.maxResults : null
  const available = Math.min(total ?? 0, maxResults ?? Infinity)
  const totalPages = response.pagination === 'pages' && total > 0 && Number.isInteger(response.pageSize) && response.pageSize > 0
    ? Math.ceil(available / response.pageSize) : null
  return {
    rows: named(rows), request, total, totalPages, maxResults, pageNumber: response.page ?? request.page ?? 1,
    ...(response.relatedPlaces?.length || response.relatedSuggestions?.length ? {
      relatedPlaces: named(response.relatedPlaces ?? []), relatedSuggestions: response.relatedSuggestions,
      relatedParentKey: response.relatedParent && placeKey(response.relatedParent), relatedTo: response.relatedTo,
    } : {}),
    ...(response.sourceOnly && { sourceOnly: true }),
    fallback: response.fallback, fallbackReason: response.fallbackReason, targetType: response.targetType,
    pending: response.pending, clarification: response.clarification, searchStage: response.searchStage,
    ...(response.unresolved && { unresolved: true }), ...(response.ai && { ai: response.ai }),
    ...(Array.isArray(response.candidates) && { candidates: named(response.candidates), pageSize: response.pageSize ?? 8 }),
    limited: response.pagination === 'limited', nextPage: response.nextPage > (request.page || 1) ? response.nextPage : null,
  }
}

export function placePageRows(page, source, localPage) {
  if (!page) return { rows: [], number: 1, pages: null }
  const filtered = (page.candidates ?? page.rows).filter(row => !source || (row.source?.id ?? page.request.provider) === source)
  if (!page.candidates) return { rows: filtered, number: page.pageNumber, pages: page.totalPages, total: page.total,
    prev: page.pageNumber > 1 ? page.pageNumber - 1 : null, next: page.nextPage }
  const pages = Math.max(1, Math.ceil(filtered.length / page.pageSize))
  const number = Math.max(1, Math.min(localPage, pages))
  return { rows: filtered.slice((number - 1) * page.pageSize, number * page.pageSize), number, pages, total: filtered.length,
    prev: number > 1 ? number - 1 : null, next: number < pages ? number + 1 : null }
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
  return row.regionLabel || row.city || row.district || row.detail || row.address || ''
}

export function searchViewport(viewer) {
  try {
    const rectangle = viewer?.camera?.computeViewRectangle?.(viewer.scene?.globe?.ellipsoid)
    return rectangle && [rectangle.west, rectangle.south, rectangle.east, rectangle.north]
      .map(angle => Math.round(angle * 1800 / Math.PI) / 10)
  } catch { return null }
}
