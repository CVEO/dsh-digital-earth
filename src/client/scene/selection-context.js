export function selectionContext(selection) {
  if (!selection) throw Object.assign(new Error('missing_selection'), { code: 'missing_selection' })
  const context = {
    kind: selection.kind,
    captured_at: selection.frame?.captured_at ?? selection.created_at,
    approximate: selection.approximate === true,
    complete: selection.complete === true,
    height_reference: 'ellipsoid',
  }
  if (selection.kind === 'point') Object.assign(context, { lon: selection.lon, lat: selection.lat, height_m: selection.height })
  else if (selection.kind === 'objects') context.overlays = (selection.rows ?? []).slice(0, 40).map((row) => ({ label: String(row.label ?? '').slice(0, 160), kind: row.kind, id: row.id }))
  else if (selection.kind !== 'screen') Object.assign(context, {
    ...(selection.kind === 'building'
      ? {
          lon: selection.lon,
          lat: selection.lat,
          name: selection.name,
          address: selection.address,
          levels: selection.levels,
          building_height_m: selection.building_height_m,
          surface_height_m: selection.surface_height_m,
        }
      : {}),
    ring: selection.ring?.length <= 129 ? selection.ring : undefined, area_m2_approx: selection.area_m2,
    perimeter_m_approx: selection.perimeter_m, boundary_height_m: selection.heightRange,
  })
  if (selection.height_reference && (selection.kind === 'point' || selection.kind === 'building')) {
    context.height_reference = selection.height_reference === 'WGS84_ellipsoid' ? 'ellipsoid' : selection.height_reference
    for (const key of ['coordinate_source', 'name', 'nearby_name', 'name_source', 'address', 'address_provider', 'source_layer', 'above_neighbor_min_m', 'above_neighbor_median_m', 'sample_count', 'surface_height_m', 'height_source', 'height_status', 'height_level']) {
      if (selection[key] != null) context[key] = selection[key]
    }
  }
  context.image_selection = selection.frame?.ring
  return context
}

