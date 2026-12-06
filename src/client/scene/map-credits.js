import { escapeHtml } from '../format.js'

const credits = new WeakMap()

export function rememberMapCredit(Cesium, provider, source) {
  if (!provider || !Cesium.Credit || !(source.credit || source.approvalNumber)) return provider
  const name = escapeHtml(source.credit || source.name || '')
  const link = /^https?:\/\//i.test(source.creditUrl || '') ? escapeHtml(source.creditUrl) : ''
  const text = [link ? `<a href="${link}" target="_blank" rel="noopener noreferrer">${name}</a>` : name,
    escapeHtml(source.approvalNumber || '')].filter(Boolean).join(' · ')
  credits.set(provider, new Cesium.Credit(text, true))
  return provider
}

// Register source metadata with the same display Cesium and the capture pipeline use.
export function trackMapCredits(viewer) {
  const scene = viewer.scene
  const display = viewer.creditDisplay || viewer.cesiumWidget?.creditDisplay || scene.frameState?.creditDisplay
  if (!display?.addStaticCredit || !scene.preUpdate?.addEventListener) return
  let previous = new Set()
  scene.preUpdate.addEventListener(() => {
    const visible = new Set()
    if (scene.globe?.show !== false) {
      const add = provider => { const credit = credits.get(provider); if (credit) visible.add(credit) }
      add(viewer.terrainProvider)
      const layers = scene.imageryLayers
      for (let i = 0; i < layers.length; i++) {
        const layer = layers.get(i)
        if (layer.show && layer.alpha > 0) add(layer.imageryProvider)
      }
    }
    for (const credit of previous) if (!visible.has(credit)) display.removeStaticCredit(credit)
    for (const credit of visible) if (!previous.has(credit)) display.addStaticCredit(credit)
    previous = visible
  })
}
