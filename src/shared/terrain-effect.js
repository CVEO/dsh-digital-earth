export const MODEL_EFFECTS = Object.freeze(['height-false-color', 'clay', 'hillshade', 'scan', 'water', 'water-depth'])
export const TERRAIN_EFFECTS = ['elevation', 'contour', 'slope', 'aspect', 'hillshade']

export function terrainEffectRequest(input) {
  const { action, preset } = input
  if (!['list', 'reset', 'apply'].includes(action)) throw Error('shader: invalid terrain action')
  const keys = ['action', 'surface']
  if (action === 'apply') {
    if (!TERRAIN_EFFECTS.includes(preset)) throw Error('shader: unknown terrain preset')
    keys.push('preset', 'opacity')
    if (preset === 'contour') keys.push('interval')
    if (preset === 'elevation') keys.push('min_height', 'max_height')
  }
  if (Object.keys(input).some(key => !keys.includes(key))) throw Error('shader: unexpected terrain parameter')
  for (const key of ['min_height', 'max_height', 'interval', 'opacity']) {
    if (input[key] !== undefined && !Number.isFinite(input[key])) throw Error('shader: invalid ' + key)
  }
  if (input.opacity !== undefined && (input.opacity < 0 || input.opacity > 1)) throw Error('shader: opacity must be 0..1')
  if (input.interval !== undefined && (input.interval < 1 || input.interval > 500)) throw Error('shader: interval must be 1..500 m')
  if ((input.min_height === undefined) !== (input.max_height === undefined) || input.min_height >= input.max_height) throw Error('shader: supply an ordered elevation range')
  return { ...input }
}
