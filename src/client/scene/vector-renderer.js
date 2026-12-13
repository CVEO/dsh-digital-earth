/**
 * scene/vector-renderer.js — render Agent/user GeoJSON overlays and measurements into Cesium.
 *
 * Extracted from ViewerSurface.js so the viewer stays under its size budget and
 * the vector rendering logic can be unit-tested cleanly without a full React tree.
 */
import { drawMeasuredFace } from './measurement-geometry.js'
import { measureResultOf } from './measure-commit.js'
import { formatArea, formatDistance, formatValue } from '../format.js'
import { ensureAnnotationFeatureId } from './annotation-model.js'
import { addAgentElevatedLabel, addAgentGroundLabel, agentLabelText, agentOverlayColor, agentSurfaceHeight } from './overlay-helpers.js'
import { VECTOR_COLORS, vectorLabel } from './vector-style.js'

const finiteNumber = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/**
 * Resolve 3D polygon extrusion or per-vertex Z rendering intent from GeoJSON
 * properties and coordinates. Returns `null` for plain ground-draped polygons.
 */
export function polygonVolume(properties, rings) {
  const props = properties && typeof properties === 'object' ? properties : {}
  if (props.height_mode === 'absolute' && rings.every(ring => ring.every(p => Number.isFinite(p[2])))) {
    if (!props.extruded) return { mode: '3d', perPositionHeight: true }
  }
  if (props.extruded === false) return null
  const baseExplicit = finiteNumber(props.base_height_m) ?? finiteNumber(props.ground_height_m) ?? finiteNumber(props.baseHeight)
  const roofExplicit = finiteNumber(props.extruded_height_m) ?? finiteNumber(props.extrudedHeight)
  const relHeight = finiteNumber(props.height_m) ?? finiteNumber(props.building_height_m) ?? finiteNumber(props.height)
  const baseHeight = baseExplicit ?? 0
  if (roofExplicit !== null && roofExplicit > baseHeight) {
    return { mode: 'extruded', baseHeight, extrudedHeight: roofExplicit }
  }
  if (relHeight !== null && relHeight > 0 && (roofExplicit === null || props.mode3d === true || props.extruded === true)) {
    // When extrudedHeight was not explicitly given, relative `height_m` extrudes from base.
    if (finiteNumber(props.extruded_height_m) === null && finiteNumber(props.extrudedHeight) === null) {
      if (props.extruded !== false && (baseExplicit !== null || props.height_m != null || props.building_height_m != null || props.mode3d === true)) {
        return { mode: 'extruded', baseHeight, extrudedHeight: baseHeight + relHeight }
      }
    }
  }
  if (props.mode3d === true && Array.isArray(rings?.[0]) && rings[0].length >= 3) {
    const hasZ = rings[0].every((pos) => Array.isArray(pos) && pos.length >= 3 && Number.isFinite(pos[2]))
    if (hasZ) return { mode: '3d', perPositionHeight: true }
  }
  return null
}

export function createVectorRenderer({ getState, getVector, t, markSceneDirty, syncOverlayCount }) {
  /**
   * Draw a GeoJSON FeatureCollection using each feature’s saved height mode.
   *
   * `origin` records who owns the command ('agent' by default, 'user' for the
   * annotation tool and 'import' for local files) so clearing one origin never
   * deletes another's data.
   */
  function drawAgentOverlay(Cesium, viewer, geojson, style, caption, origin = 'agent') {
    const state = getState()
    const vector = getVector()
    const firstEntity = state.draw.length
    const color = agentOverlayColor(Cesium, style)
    const byType = { points: 0, lines: 0, polygons: 0 }
    const bbox = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity }
    let drawn = 0
    let descriptor = null
    // F2: descriptors of this command, so a feature can be edited in place.
    const descriptors = []
    const add = (options) => {
      const entity = vector.add(options, descriptor)
      state.draw.push(entity)
      return entity
    }
    const track = (coordinates) => {
      if (Array.isArray(coordinates)) {
        if (typeof coordinates[0] === 'number' && coordinates.length >= 2) {
          const [lon, lat] = coordinates
          if (Number.isFinite(lon) && Number.isFinite(lat)) {
            bbox.west = Math.min(bbox.west, lon)
            bbox.south = Math.min(bbox.south, lat)
            bbox.east = Math.max(bbox.east, lon)
            bbox.north = Math.max(bbox.north, lat)
          }
        } else {
          for (const item of coordinates) track(item)
        }
      }
    }
    const flat2d = (positions) => {
      // Cesium's fromDegreesArray takes lon/lat pairs; optional heights are
      // dropped on purpose here because these primitives are ground-draped.
      const flat = []
      for (const position of positions) {
        if (!Array.isArray(position) || position.length < 2) continue
        flat.push(position[0], position[1])
      }
      return flat
    }
    const nameOf = (properties) => {
      const name = properties?.name
      return typeof name === 'string' && name.trim() !== '' ? name.trim() : ''
    }
    const drawLabel = (position, name, properties) => {
      if (!name) return
      const [lon, lat, z] = position
      const mode = properties?.height_mode
      if (mode === 'absolute' && Number.isFinite(z)) return addAgentElevatedLabel(Cesium, add, lon, lat, z, name)
      if (mode === 'terrain' || mode === 'terrain_offset') {
        const offset = mode === 'terrain_offset'
        return add({
          position: Cesium.Cartesian3.fromDegrees(lon, lat, offset ? properties.terrain_offset_m ?? 0 : 0),
          label: vectorLabel(Cesium, name, { heightReference: offset ? Cesium.HeightReference.RELATIVE_TO_TERRAIN : Cesium.HeightReference.CLAMP_TO_TERRAIN }),
        })
      }
      return addAgentGroundLabel(Cesium, add, lon, lat, name)
    }
    const offsetPositions = (ring, offset) => {
      const positions = []
      for (const [lon, lat] of ring) {
        const height = viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(lon, lat))
        if (!Number.isFinite(height)) return []
        positions.push(Cesium.Cartesian3.fromDegrees(lon, lat, height + offset))
      }
      return positions
    }
    const drawLine = (coordinates, name, lineColor, properties) => {
      if (!Array.isArray(coordinates) || coordinates.length < 2) return
      const relative = properties?.height_mode === 'terrain_offset'
      const fixed = properties?.height_mode === 'absolute' && coordinates.every(p => Number.isFinite(p[2]))
      add({
        polyline: {
          positions: relative ? new Cesium.CallbackProperty(() => offsetPositions(coordinates, properties.terrain_offset_m ?? 0), false)
            : fixed ? Cesium.Cartesian3.fromDegreesArrayHeights(flat3d(coordinates)) : Cesium.Cartesian3.fromDegreesArray(flat2d(coordinates)),
          width: 3,
          material: lineColor,
          depthFailMaterial: lineColor.withAlpha(0.55),
          clampToGround: !relative && !fixed,
          ...((fixed || relative) && Cesium?.ArcType?.NONE !== undefined ? { arcType: Cesium.ArcType.NONE } : {}),
          ...(properties?.height_mode === 'terrain' ? { classificationType: Cesium.ClassificationType.TERRAIN } : {}),
        },
      })
      byType.lines += 1
      drawn += 1
      track(coordinates)
      if (name !== '') {
        const middle = coordinates[Math.floor(coordinates.length / 2)]
        drawLabel(middle, name, properties)
      }
    }
    const flat3d = (positions, fallbackZ = 0) => {
      const flat = []
      for (const position of positions) {
        if (!Array.isArray(position) || position.length < 2) continue
        const z = typeof position[2] === 'number' && Number.isFinite(position[2]) ? position[2] : fallbackZ
        flat.push(position[0], position[1], z)
      }
      return flat
    }
    const drawPolygon = (rings, name, properties, polyColor = color) => {
      if (!Array.isArray(rings) || rings.length === 0 || !Array.isArray(rings[0])) return
      const volume = polygonVolume(properties, rings)
      const isExtruded = volume?.mode === 'extruded'
      const relative = !isExtruded && properties?.height_mode === 'terrain_offset'
      const isPerPos3d = relative || (volume?.mode === '3d' && properties?.height_mode !== 'terrain')
      const outer = isPerPos3d
        ? Cesium.Cartesian3.fromDegreesArrayHeights(flat3d(rings[0]))
        : Cesium.Cartesian3.fromDegreesArray(flat2d(rings[0]))
      if (outer.length < 3) return
      const holes = rings.slice(1).map((ring) =>
        new Cesium.PolygonHierarchy(
          isPerPos3d ? Cesium.Cartesian3.fromDegreesArrayHeights(flat3d(ring)) : Cesium.Cartesian3.fromDegreesArray(flat2d(ring)),
        ),
      )
      const classificationType = !isPerPos3d && !isExtruded ? (properties?.height_mode === 'terrain' ? Cesium?.ClassificationType?.TERRAIN : Cesium?.ClassificationType?.BOTH) : undefined
      const polygonSpec = {
        hierarchy: relative ? new Cesium.CallbackProperty(() => {
          const positions = rings.map(ring => offsetPositions(ring, properties.terrain_offset_m ?? 0))
          return new Cesium.PolygonHierarchy(positions[0], positions.slice(1).map(hole => new Cesium.PolygonHierarchy(hole)))
        }, false) : new Cesium.PolygonHierarchy(outer, holes),
        material: polyColor.withAlpha(isExtruded || isPerPos3d ? 0.36 : 0.26),
        outline: isExtruded || isPerPos3d,
        ...(isExtruded || isPerPos3d ? { outlineColor: polyColor.withAlpha(0.95) } : {}),
        perPositionHeight: isPerPos3d,
        ...(classificationType !== undefined ? { classificationType } : {}),
        ...(isExtruded ? { height: volume.baseHeight, extrudedHeight: volume.extrudedHeight } : {}),
      }
      add({ polygon: polygonSpec })
      // Ground polygons do not draw an outline reliably, so trace the rings.
      for (const ring of rings) {
        if (!Array.isArray(ring) || ring.length < 2) continue
        const closed = ring.slice()
        const first = closed[0]
        const last = closed[closed.length - 1]
        if (first[0] !== last[0] || first[1] !== last[1]) closed.push(first)
        const linePositions = isPerPos3d
          ? Cesium.Cartesian3.fromDegreesArrayHeights(flat3d(closed))
          : isExtruded
            ? Cesium.Cartesian3.fromDegreesArrayHeights(flat3d(closed, volume.extrudedHeight))
            : Cesium.Cartesian3.fromDegreesArray(flat2d(closed))
        add({
          polyline: {
            positions: relative ? new Cesium.CallbackProperty(() => offsetPositions(closed, properties.terrain_offset_m ?? 0), false) : linePositions,
            classificationType,
            width: 2,
            material: polyColor,
            depthFailMaterial: polyColor.withAlpha(0.55),
            clampToGround: !isPerPos3d && !isExtruded,
            ...((isPerPos3d || isExtruded) && Cesium?.ArcType?.NONE !== undefined ? { arcType: Cesium.ArcType.NONE } : {}),
          },
        })
      }
      byType.polygons += 1
      drawn += 1
      for (const ring of rings) track(ring)
      if (name !== '') {
        let lon = 0
        let lat = 0
        let zSum = 0
        for (const position of rings[0]) {
          lon += position[0]
          lat += position[1]
          if (typeof position[2] === 'number' && Number.isFinite(position[2])) zSum += position[2]
        }
        const count = rings[0].length
        if (!isExtruded && (relative || properties?.height_mode === 'terrain')) {
          drawLabel([lon / count, lat / count], name, properties)
        } else if (isExtruded) {
          addAgentElevatedLabel(Cesium, add, lon / count, lat / count, volume.extrudedHeight + 1.5, name)
        } else if (isPerPos3d) {
          addAgentElevatedLabel(Cesium, add, lon / count, lat / count, zSum / count + 1.5, name)
        } else {
          addAgentGroundLabel(Cesium, add, lon / count, lat / count, name)
        }
      }
    }
    const drawPoint = (coordinates, name, pointColor, properties) => {
      if (!Array.isArray(coordinates) || coordinates.length < 2) return
      add({
        position: Cesium.Cartesian3.fromDegrees(coordinates[0], coordinates[1], properties?.height_mode === 'terrain_offset' ? properties.terrain_offset_m ?? 0 : coordinates[2]),
        point: {
          pixelSize: 11,
          color: pointColor,
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 2,
          heightReference: properties?.height_mode === 'terrain_offset' ? Cesium.HeightReference.RELATIVE_TO_TERRAIN
            : properties?.height_mode === 'terrain' ? Cesium.HeightReference.CLAMP_TO_TERRAIN
            : properties?.height_mode === 'absolute' ? Cesium.HeightReference.NONE : Cesium.HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      })
      byType.points += 1
      drawn += 1
      track(coordinates)
      drawLabel(coordinates, name, properties)
    }
    const drawGeometry = (geometry, properties, feature) => {
      if (geometry === null || typeof geometry !== 'object') return
      const label = agentLabelText(nameOf(properties) || properties?.class_name, caption)
      const featureStyle = typeof properties?.style === 'string' && VECTOR_COLORS[properties.style] ? properties.style : style
      const extraction = properties?.source_kind === 'ortho' ||
        (typeof properties?.class_key === 'string' && (properties.status === 'accepted' || (Number.isInteger(properties.class_id) && properties.area_m2 != null)))
      const classColor = extraction && /^#[0-9a-f]{6}$/i.test(properties?.color) ? properties.color : null
      const featureColor = classColor ? Cesium.Color.fromCssColorString(classColor) :
        (featureStyle === style ? color : agentOverlayColor(Cesium, featureStyle))
      descriptor = {
        group: {},
        kind: t('layers.vectorDrawn'),
        style: featureStyle,
        extraction,
        classColor,
        featureKind: typeof properties?.kind === 'string' ? properties.kind : undefined,
        title: label || t('layers.vectorDrawn'),
        summary: t(`vector.geometry.${String(geometry.type ?? '').replace('Multi', '')}`),
        feature: feature ?? null,
        command: null,
        rows: Object.entries(properties ?? {})
          .filter(([key]) => key !== 'name' && key !== 'feature_id')
          .slice(0, 12)
          .map(([key, value]) => [key, formatValue(value)]),
      }
      descriptors.push(descriptor)
      switch (geometry.type) {
        case 'GeometryCollection':
          for (const child of geometry.geometries ?? []) drawGeometry(child, properties, feature)
          break
        case 'Point':
          drawPoint(geometry.coordinates, label, featureColor, properties)
          break
        case 'MultiPoint':
          for (const position of geometry.coordinates ?? []) drawPoint(position, label, featureColor, properties)
          break
        case 'LineString':
          drawLine(geometry.coordinates, label, featureColor, properties)
          break
        case 'MultiLineString':
          for (const line of geometry.coordinates ?? []) drawLine(line, label, featureColor, properties)
          break
        case 'Polygon':
          drawPolygon(geometry.coordinates, label, properties, featureColor)
          break
        case 'MultiPolygon':
          for (const polygon of geometry.coordinates ?? []) drawPolygon(polygon, label, properties, featureColor)
          break
        default:
          break
      }
    }
    const rawFeatures = Array.isArray(geojson?.features)
      ? geojson.features
      : geojson?.type === 'Feature'
        ? [geojson]
        : []
    const features = rawFeatures.map((item) => (item?.type === 'Feature' ? ensureAnnotationFeatureId(item) : item))
    // Keep one shape: per-feature actions index into `features`, so a bare
    // Feature must be stored as a one-feature collection, not as-is.
    const storedGeojson = rawFeatures.length > 0 ? { type: 'FeatureCollection', features } : geojson
    for (const feature of features) {
      if (feature?.geometry?.type === 'GeometryCollection') {
        for (const child of feature.geometry.geometries ?? []) {
          drawGeometry(child, feature.properties, feature)
        }
      } else {
        drawGeometry(feature?.geometry, feature?.properties, feature)
      }
    }
    state.drawnFeatures += drawn
    if (drawn > 0) {
      const command = {
        geojson: storedGeojson,
        style,
        drawn,
        origin: origin === 'user' || origin === 'import' ? origin : 'agent',
        ...(typeof caption === 'string' && caption !== '' ? { caption } : {}),
      }
      state.entityGroups.set(command, state.draw.slice(firstEntity))
      state.drawCommands.push(command)
      // F2: the card can now address the exact command + feature behind an entity.
      for (const item of descriptors) {
        item.command = command
        vector?.refresh?.(item)
      }
      markSceneDirty()
    }
    syncOverlayCount()
    const rounded = (value, digits = 6) => Math.round(value * 10 ** digits) / 10 ** digits
    const hasBox = Number.isFinite(bbox.west) && Number.isFinite(bbox.east)
    return {
      drawn,
      by_type: byType,
      bbox: hasBox
        ? { west: rounded(bbox.west), south: rounded(bbox.south), east: rounded(bbox.east), north: rounded(bbox.north) }
        : null,
    }
  }

  /** Compute and (by default) draw a measurement; returns structured values. */
  function measureAgentOverlay(Cesium, viewer, args) {
    const state = getState()
    const vector = getVector()
    const firstEntity = state.measure.length
    const mode = args.mode
    const points = Array.isArray(args.points) ? args.points : []

    if (points.length < 2) throw new Error(t('agent.badMeasure', { message: 'need at least 2 points' }))
    const located = points.map((position, index) => {
      const lon = position[0]
      const lat = position[1]
      const storedHeight = args.result && mode === 'height' ? [args.result.height_from_m, args.result.height_to_m][index] : undefined
      const sampled = Number.isFinite(position[2]) ? position[2] : Number.isFinite(storedHeight) ? storedHeight : agentSurfaceHeight(Cesium, viewer, lon, lat)
      if (sampled === null && !args.result && (mode === 'height' || ['spatial', 'face'].includes(args.basis))) {
        throw new Error(t('measure.noHeight'))
      }
      return { lon, lat, height: sampled ?? 0, sampled }

    })
    const positions = located.map((point) => Cesium.Cartesian3.fromDegrees(point.lon, point.lat, point.height))
    const draw = args.draw !== false
    const color = Cesium.Color.fromCssColorString(VECTOR_COLORS.accent)
    const descriptor = { group: {}, kind: t('layers.vectorMeasured'), title: t(`tool.${mode}`), summary: '' }
    const add = (options) => {
      const entity = vector.add(options, descriptor)
      state.measure.push(entity)
      return entity
    }
    const dot = (lon, lat, height) =>
      add({
        position: Cesium.Cartesian3.fromDegrees(lon, lat, height),
        point: {
          pixelSize: 8,
          color,
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 1,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      })
    const result = args.result ? { ...args.result, basis: args.result.basis ?? 'legacy', drawn: draw } : measureResultOf(Cesium, mode, positions, args.basis)
    if (!result) throw new Error(t('agent.badMeasure', { message: 'incomplete measurement' }))
    result.drawn = draw
    if (mode === 'distance') {
      const distance = result.distance_m
      if (draw) {
        for (const point of located) dot(point.lon, point.lat, point.height)
        add({
          polyline: {
            positions,
            arcType: result.basis === 'spatial' ? Cesium.ArcType?.NONE : Cesium.ArcType?.GEODESIC,
            width: 3,
            material: color,
            depthFailMaterial: color.withAlpha(0.55),
            clampToGround: false,
          },
        })
        const last = located[located.length - 1]
        addAgentElevatedLabel(Cesium, add, last.lon, last.lat, last.height, `${t(`measure.${result.basis}`)} · ${formatDistance(distance)}`)
      }
    } else if (mode === 'area') {
      if (points.length < 3) throw new Error(t('agent.badMeasure', { message: 'area needs at least 3 points' }))
      const area = result.area_m2
      if (draw) {
        if (result.basis === 'face') drawMeasuredFace(Cesium, positions, add, color)
        else add({ polygon: { hierarchy: new Cesium.PolygonHierarchy(positions), material: color.withAlpha(0.28), outline: false, perPositionHeight: true } })
        add({
          polyline: {
            positions: [...positions, positions[0]],
            width: 3,
            material: color,
            depthFailMaterial: color.withAlpha(0.55),
            clampToGround: false,
          },
        })
        let lon = 0
        let lat = 0
        for (const point of located) {
          lon += ((point.lon - located[0].lon + 540) % 360) - 180
          lat += point.lat
        }
        addAgentElevatedLabel(Cesium, add, ((located[0].lon + lon / located.length + 540) % 360) - 180, lat / located.length, located.reduce((sum, p) => sum + p.height, 0) / located.length, `${t(`measure.${result.basis}`)} · ${formatArea(area)}`)
      }
    } else if (mode === 'height') {
      if (points.length !== 2) throw new Error(t('agent.badMeasure', { message: 'height needs exactly 2 points' }))
      const from = located[0]
      const to = located[1]
      const delta = result.height_m
      const horizontal = result.horizontal_m
      if (draw) {
        for (const point of located) dot(point.lon, point.lat, point.height)
        add({
          polyline: {
            positions: located.map((point) => Cesium.Cartesian3.fromDegrees(point.lon, point.lat, point.height)),
            width: 3,
            material: color,
            depthFailMaterial: color.withAlpha(0.55),
          },
        })
        add({
          position: Cesium.Cartesian3.fromDegrees(to.lon, to.lat, to.height),
          label: vectorLabel(
            Cesium,
            t('measure.height', { value: `${delta >= 0 ? '+' : ''}${delta.toFixed(2)} m`, distance: formatDistance(horizontal) }),
          ),
        })
      }
    } else {
      throw new Error(t('agent.badMeasure', { message: `unsupported mode ${String(mode)}` }))
    }
    // `measured_points` counts what is currently drawn, matching the entity
    // count in `overlays`; a numeric-only measurement adds no overlay.
    if (draw) {
      state.measuredCount += points.length
      const savedPoints = located.map((p, index) => p.sampled === null ? points[index].slice() : [p.lon, p.lat, p.height])
      const command = { mode, points: savedPoints, basis: result.basis, draw: true, result }
      // Batch A: user-drawn measurements are tagged so an Agent clear keeps them.
      if (args.origin === 'user') command.origin = 'user'
      state.entityGroups.set(command, state.measure.slice(firstEntity))
      state.measureCommands.push(command)
      markSceneDirty()
    }
    syncOverlayCount()
    descriptor.summary = state.measure.slice(firstEntity).map((entity) => entity.label?.text?.getValue?.()).filter(Boolean).join(' · ')
    vector?.refresh?.(descriptor)
    return result
  }
  //#endregion Agent overlays

  return { drawAgentOverlay, measureAgentOverlay }
}
