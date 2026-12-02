import { TERRAIN_EFFECTS, terrainEffectRequest } from '../../shared/terrain-effect.js'

function visibleRange(C, viewer) {
  const { globe, canvas } = viewer.scene
  const heights = []
  for (const x of [0.2, 0.5, 0.8]) {
    for (const y of [0.25, 0.5, 0.75]) {
      const ray = viewer.camera.getPickRay(new C.Cartesian2(x * canvas.clientWidth, y * canvas.clientHeight))
      const point = ray && globe.pick(ray, viewer.scene)
      const height = point && globe.ellipsoid.cartesianToCartographic(point)?.height
      if (Number.isFinite(height)) heights.push(height)
    }
  }
  return heights.length ? [Math.floor(Math.min(...heights)) - 1, Math.ceil(Math.max(...heights)) + 1] : null
}

function ramp(cyclic, opacity) {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 1
  const ctx = canvas.getContext('2d')
  const gradient = ctx.createLinearGradient(0, 0, 255, 0)
  const colors = cyclic ? ['#3079ab', '#66c2a5', '#fcad60', '#965b98', '#3079ab'] : ['#204f81', '#50a995', '#efd375', '#ad6957']
  colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color + Math.round(opacity * 255).toString(16).padStart(2, '0')))
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 256, 1)
  return canvas
}

export function terrainEffectSupported(C, provider, preset) {
  if (!provider || (C?.EllipsoidTerrainProvider && provider instanceof C.EllipsoidTerrainProvider)) return false
  return preset === 'elevation' || preset === 'contour' || !!provider.hasVertexNormals
}

export function terrainEffectCommand(C, viewer, owner, raw, onRefit) {
  const args = terrainEffectRequest(raw)
  const globe = viewer?.scene?.globe
  const previous = owner.current
  if (args.action === 'list') return { operation: 'list', surface: 'terrain', presets: TERRAIN_EFFECTS,
    active: previous ? [{ layer: 'terrain', preset: previous.args.preset }] : [] }
  if (!globe) throw Error('Terrain unavailable')
  if (args.action === 'reset') {
    if (previous && globe.material === previous.material) globe.material = previous.original
    owner.current = null
  } else {
    if (!terrainEffectSupported(C, viewer.terrainProvider, args.preset)) throw Error('Terrain vertex normals required')
    const opacity = args.opacity ?? 0.65
    const types = { elevation: 'ElevationRamp', slope: 'SlopeRamp', aspect: 'AspectRamp', contour: 'ElevationContour' }
    let material
    if (args.preset === 'hillshade') {
      material = new C.Material({ fabric: { type: 'EarthTerrainHillshade', uniforms: { opacity }, source: `czm_material czm_getMaterial(czm_materialInput materialInput){
        czm_material m=czm_getDefaultMaterial(materialInput);
        float light=cos(materialInput.slope)*0.65+sin(materialInput.slope)*cos(materialInput.aspect-5.50)*0.76;
        m.diffuse=vec3(clamp(light,0.12,1.0)); m.alpha=opacity; return m; }` } })
    } else {
      material = C.Material.fromType(types[args.preset])
      if (args.preset === 'contour') {
        Object.assign(material.uniforms, { spacing: args.interval ?? 20, width: 1.3, color: C.Color.WHITE.withAlpha(opacity) })
      } else {
        material.uniforms.image = ramp(args.preset === 'aspect', opacity)
        if (args.preset === 'elevation') {
          const [low, high] = args.min_height === undefined ? visibleRange(C, viewer) ?? [-500, 4500] : [args.min_height, args.max_height]
          Object.assign(material.uniforms, { minimumHeight: low, maximumHeight: high })
        }
      }
    }
    const original = previous && globe.material === previous.material ? previous.original : globe.material
    globe.material = material
    const range = args.preset === 'elevation'
      ? { minimum: material.uniforms.minimumHeight, maximum: material.uniforms.maximumHeight, mode: args.min_height === undefined ? 'auto' : 'custom' } : undefined
    const entry = owner.current = { original, material, args, range }
    if (range?.mode === 'auto' && viewer.scene.postRender) {
      // A source switch can have a camera but no tiles on its first frame.
      // Refit once after the replacement terrain has rendered, then lock the scale.
      let frames = 0
      let remove
      const started = Date.now()
      entry.cancel = () => { remove?.(); remove = undefined }
      remove = viewer.scene.postRender.addEventListener(() => {
        if (owner.current !== entry || Date.now() - started > 30000) return entry.cancel()
        if (++frames < 2) { viewer.scene.requestRender(); return }
        if (!globe.tilesLoaded) return
        const bounds = visibleRange(C, viewer)
        if (!bounds) { entry.cancel(); return }
        entry.cancel()
        range.minimum = bounds[0]
        range.maximum = bounds[1]
        Object.assign(material.uniforms, { minimumHeight: range.minimum, maximumHeight: range.maximum })
        onRefit?.()
        viewer.scene.requestRender()
      })
    }
  }
  previous?.cancel?.()
  if (previous?.material && !previous.material.isDestroyed?.()) previous.material.destroy?.()
  viewer.scene.requestRender()
  return { operation: args.action, surface: 'terrain', layer: 'terrain', preset: args.preset, ...(owner.current?.range && { range: owner.current.range }) }
}

export function readTerrainEffect(raw) {
  if (raw?.action !== 'apply' || raw.surface !== 'terrain') return null
  try { return terrainEffectRequest(raw) } catch { return null }
}

// A retired mesh contour cannot be transferred to the globe automatically:
// the terrain underneath a building is a different dataset.
export function migrateModelShader(item) {
  const stack = Array.isArray(item.preset) ? item.preset : [item.preset]
  const presets = stack.filter(p => p !== 'contour')
  if (!presets.length) return []
  const params = { ...item.params }
  delete params.interval
  return [{ layer: item.layer, preset: presets.length === 1 ? presets[0] : presets, params }]
}
