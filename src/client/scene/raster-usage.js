const restrictions = new WeakMap()
export function rememberRasterUsage(layer, usage) {
  if (usage) restrictions.set(layer, { ...usage })
}

export function allowsRasterOutput(viewer, use) {
  const layers = viewer?.imageryLayers
  if (viewer?.scene?.globe?.show === false || !layers?.get) return true
  for (let i = 0; i < layers.length; i++) {
    const layer = layers.get(i)
    if (layer.show === false || layer.alpha === 0) continue
    const usage = restrictions.get(layer)
    if (usage?.[use] === false) return false
  }
  return true
}

export function requireRasterOutput(viewer, use) {
  if (!allowsRasterOutput(viewer, use)) {
    throw Object.assign(Error('restricted_source'), { code: 'restricted_source' })
  }
}
