import React from 'react'
import { applyTone, normalizeTone } from '../scene/imagery-tone.js'
import { terrainEffectCommand, terrainEffectSupported } from '../shader/terrain-effect.js'

export function useSurfaceEffects(cesiumRef, viewerRef, imageryRef, shaderEngine, dirty) {
  const toneRef = React.useRef({})
  const terrainOwner = React.useRef(null)
  const pendingTerrainEffect = React.useRef(null)
  const [, refresh] = React.useState(0)
  function changed() {
    refresh(n => n + 1)
    dirty()
  }
  function changeTone(value) {
    toneRef.current = normalizeTone(value)
    applyTone(imageryRef.current, toneRef.current)
    viewerRef.current?.scene.requestRender()
    changed()
  }
  function shaderCommand(args = {}) {
    if (args.surface !== 'terrain') return shaderEngine.command(args)
    const result = terrainEffectCommand(cesiumRef.current, viewerRef.current, terrainOwner, args, () => refresh(n => n + 1))
    if (args.action !== 'list') {
      pendingTerrainEffect.current = null
      changed()
    }
    return result
  }
  function syncTerrainEffect() {
    const args = pendingTerrainEffect.current ?? terrainOwner.current?.args
    if (!args) return
    if (terrainEffectSupported(cesiumRef.current, viewerRef.current?.terrainProvider, args.preset)) shaderCommand(args)
    else if (terrainOwner.current) {
      terrainEffectCommand(cesiumRef.current, viewerRef.current, terrainOwner, { surface: 'terrain', action: 'reset' })
      pendingTerrainEffect.current = args
      changed()
    }
  }
  return { toneRef, changeTone, terrainOwner, pendingTerrainEffect, shaderCommand, syncTerrainEffect }
}
