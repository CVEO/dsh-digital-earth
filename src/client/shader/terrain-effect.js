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

// Pure-GLSL color ramps avoid binding an extra sampler2D on GlobeFS, preventing
// MAX_TEXTURE_IMAGE_UNITS(16) link failures on Windows WebGL when shadows or
// multiple imagery layers are active alongside a terrain material.
const LINEAR_RAMP_GLSL = `vec3 rampColor(float t){
  vec3 c0=vec3(0.125,0.310,0.506),c1=vec3(0.314,0.663,0.584),c2=vec3(0.937,0.827,0.459),c3=vec3(0.678,0.412,0.341);
  float s=clamp(t,0.0,1.0)*3.0;
  return s<1.0?mix(c0,c1,s):s<2.0?mix(c1,c2,s-1.0):mix(c2,c3,s-2.0);
}`

const CYCLIC_RAMP_GLSL = `vec3 rampColor(float t){
  vec3 c0=vec3(0.188,0.475,0.671),c1=vec3(0.400,0.761,0.647),c2=vec3(0.988,0.678,0.376),c3=vec3(0.588,0.357,0.596);
  float s=fract(t)*4.0;
  return s<1.0?mix(c0,c1,s):s<2.0?mix(c1,c2,s-1.0):s<3.0?mix(c2,c3,s-2.0):mix(c3,c0,s-3.0);
}`

function createRampMaterial(C, preset, opacity, bounds) {
  if (preset === 'elevation') {
    const [minimumHeight, maximumHeight] = bounds
    return new C.Material({
      fabric: {
        type: 'EarthTerrainElevation',
        uniforms: { minimumHeight, maximumHeight, opacity },
        source: `${LINEAR_RAMP_GLSL}
          czm_material czm_getMaterial(czm_materialInput materialInput){
            czm_material m=czm_getDefaultMaterial(materialInput);
            float t=(materialInput.height-minimumHeight)/max(1.0,maximumHeight-minimumHeight);
            m.diffuse=rampColor(t); m.alpha=opacity; return m;
          }`,
      },
    })
  }
  if (preset === 'slope') {
    return new C.Material({
      fabric: {
        type: 'EarthTerrainSlope',
        uniforms: { opacity },
        source: `${LINEAR_RAMP_GLSL}
          czm_material czm_getMaterial(czm_materialInput materialInput){
            czm_material m=czm_getDefaultMaterial(materialInput);
            m.diffuse=rampColor(materialInput.slope/1.5707963); m.alpha=opacity; return m;
          }`,
      },
    })
  }
  return new C.Material({
    fabric: {
      type: 'EarthTerrainAspect',
      uniforms: { opacity },
      source: `${CYCLIC_RAMP_GLSL}
        czm_material czm_getMaterial(czm_materialInput materialInput){
          czm_material m=czm_getDefaultMaterial(materialInput);
          m.diffuse=rampColor(materialInput.aspect/6.2831853); m.alpha=opacity; return m;
        }`,
    },
  })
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
    let material
    if (args.preset === 'hillshade') {
      material = new C.Material({ fabric: { type: 'EarthTerrainHillshade', uniforms: { opacity }, source: `czm_material czm_getMaterial(czm_materialInput materialInput){
        czm_material m=czm_getDefaultMaterial(materialInput);
        float light=cos(materialInput.slope)*0.65+sin(materialInput.slope)*cos(materialInput.aspect-5.50)*0.76;
        m.diffuse=vec3(clamp(light,0.12,1.0)); m.alpha=opacity; return m; }` } })
    } else if (args.preset === 'contour') {
      material = C.Material.fromType('ElevationContour')
      Object.assign(material.uniforms, { spacing: args.interval ?? 20, width: 1.3, color: C.Color.WHITE.withAlpha(opacity) })
    } else {
      const bounds = args.preset === 'elevation'
        ? (args.min_height === undefined ? visibleRange(C, viewer) ?? [-500, 4500] : [args.min_height, args.max_height])
        : null
      material = createRampMaterial(C, args.preset, opacity, bounds)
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
