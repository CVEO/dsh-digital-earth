/**
 * scene/selection-highlight.js — clean 3D building & rooftop highlight.
 *
 * - Batched 3D Tiles (e.g. Cesium OSM Buildings / BIM): tints the picked feature.
 * - Unbatched mesh with a footprint ring & elevation bounds: draws a clean extruded
 *   3D translucent volume (height..extrudedHeight) plus a crisp rooftop outline so
 *   lines never drape into vertical bands down multi-story exterior walls.
 * - Always mounts a depth-safe glowing rooftop beacon at `anchor`.
 */

const HIGHLIGHT_CSS = '#38bdf8'
const OUTLINE_CSS = '#7dd3fc'

export function createSelectionHighlight({ getViewer, getCesium } = {}) {
  let activeFeature = null
  const activeEntities = []

  function clear() {
    const viewer = typeof getViewer === 'function' ? getViewer() : null
    if (activeFeature) {
      const { feature, prevColor } = activeFeature
      activeFeature = null
      try {
        if (!feature?.tileset?.isDestroyed?.()) {
          feature.color = prevColor
        }
      } catch {
        /* tileset may already be disposed */
      }
    }
    while (activeEntities.length > 0) {
      const entity = activeEntities.pop()
      try {
        viewer?.entities?.remove?.(entity)
      } catch {
        /* viewer may already be destroyed */
      }
    }
    try {
      viewer?.scene?.requestRender?.()
    } catch {
      /* ignore destroyed scene */
    }
  }

  function apply({ picked, anchor, footprintRing, groundHeightM = null, roofHeightM = null } = {}) {
    clear()
    const viewer = typeof getViewer === 'function' ? getViewer() : null
    const Cesium = typeof getCesium === 'function' ? getCesium() : null
    if (!viewer || !Cesium) return

    let batchedHit = false
    if (
      typeof Cesium.Cesium3DTileFeature === 'function' &&
      picked instanceof Cesium.Cesium3DTileFeature &&
      typeof Cesium.Color?.fromCssColorString === 'function'
    ) {
      try {
        if (!picked.tileset?.isDestroyed?.()) {
          const prevColor = typeof Cesium.Color.clone === 'function' && picked.color
            ? Cesium.Color.clone(picked.color)
            : undefined
          activeFeature = { feature: picked, prevColor }
          picked.color = Cesium.Color.fromCssColorString(HIGHLIGHT_CSS).withAlpha(0.76)
          batchedHit = true
        }
      } catch {
        activeFeature = null
      }
    }

    if (
      !batchedHit &&
      Array.isArray(footprintRing) &&
      footprintRing.length >= 4 &&
      typeof viewer.entities?.add === 'function' &&
      typeof Cesium.PolygonHierarchy === 'function' &&
      typeof Cesium.Cartesian3?.fromDegrees === 'function' &&
      typeof Cesium.Color?.fromCssColorString === 'function'
    ) {
      try {
        const ringVerts = footprintRing.slice(0, -1)
        const hasVolume = Number.isFinite(roofHeightM) && Number.isFinite(groundHeightM) && roofHeightM > groundHeightM + 2
        if (ringVerts.length >= 3) {
          const baseColor = Cesium.Color.fromCssColorString(HIGHLIGHT_CSS)
          const fill = baseColor.withAlpha(hasVolume ? 0.14 : 0.24)
          const strokeBase = Cesium.Color.fromCssColorString(OUTLINE_CSS)
          const stroke = strokeBase.withAlpha(0.92)
          const basePos = ringVerts.map(([lon, lat]) => Cesium.Cartesian3.fromDegrees(lon, lat))
          const polySpec = hasVolume
            ? {
                hierarchy: new Cesium.PolygonHierarchy(basePos),
                height: groundHeightM,
                extrudedHeight: roofHeightM + 0.6,
                material: fill,
                outline: true,
                outlineColor: strokeBase.withAlpha(0.72),
              }
            : {
                hierarchy: new Cesium.PolygonHierarchy(basePos),
                material: fill,
                classificationType: Cesium.ClassificationType?.CESIUM_3D_TILE ?? Cesium.ClassificationType?.BOTH,
              }
          const poly = viewer.entities.add({ polygon: polySpec })
          if (poly) { poly.__mvHighlight = true; activeEntities.push(poly) }

          const topZ = hasVolume ? roofHeightM + 0.8 : null
          const linePos = ringVerts.map(([lon, lat]) =>
            topZ !== null ? Cesium.Cartesian3.fromDegrees(lon, lat, topZ) : Cesium.Cartesian3.fromDegrees(lon, lat),
          )
          const line = viewer.entities.add({
            polyline: {
              positions: [...linePos, linePos[0]],
              width: 2.8,
              clampToGround: !hasVolume,
              ...(hasVolume ? {} : { classificationType: Cesium.ClassificationType?.CESIUM_3D_TILE ?? Cesium.ClassificationType?.BOTH }),
              material: stroke,
            },
          })
          if (line) { line.__mvHighlight = true; activeEntities.push(line) }
        }
      } catch {
        /* fallback cleanly to anchor beacon */
      }
    }

    if (anchor && typeof viewer.entities?.add === 'function' && typeof Cesium.Color?.fromCssColorString === 'function') {
      try {
        const fill = Cesium.Color.fromCssColorString(HIGHLIGHT_CSS)
        const halo = fill.withAlpha(0.28)
        const outline = Cesium.Color.WHITE ?? fill
        const depthInf = Number.POSITIVE_INFINITY
        const haloEnt = viewer.entities.add({
          position: anchor,
          point: { pixelSize: 28, color: halo, disableDepthTestDistance: depthInf },
        })
        if (haloEnt) { haloEnt.__mvHighlight = true; activeEntities.push(haloEnt) }
        const coreEnt = viewer.entities.add({
          position: anchor,
          point: { pixelSize: 13, color: fill.withAlpha(0.98), outlineColor: outline, outlineWidth: 2.5, disableDepthTestDistance: depthInf },
        })
        if (coreEnt) { coreEnt.__mvHighlight = true; activeEntities.push(coreEnt) }
      } catch {
        /* ignore */
      }
    }

    try {
      viewer.scene?.requestRender?.()
    } catch {
      /* ignore */
    }
  }

  return { apply, clear }
}
