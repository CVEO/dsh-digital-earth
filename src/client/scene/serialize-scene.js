import { redactSourceUrl } from '../../shared/source-url.js'

export function serializeScene(Cesium, viewer, { layers, overlays, surface, analysis, terrainEffect, imageryTone, shaders, frames }) {
  const carto = viewer.camera.positionCartographic
  const round = (value) => Math.round(value * 1e6) / 1e6
  return {
    ...(surface ? { surface } : {}),
    view: {
      lon: round(Cesium.Math.toDegrees(carto.longitude)),
      lat: round(Cesium.Math.toDegrees(carto.latitude)),
      height: Math.round(carto.height),
      heading: Math.round(Cesium.Math.toDegrees(viewer.camera.heading ?? 0)),
      pitch: Math.round(Cesium.Math.toDegrees(viewer.camera.pitch ?? 0)),
    },
    layers: layers
      .filter(
        (layer) =>
          layer.source !== null &&
          typeof layer.source === 'object' &&
          redactSourceUrl(layer.source.url) === layer.source.url &&
          (typeof layer.source.path === 'string' || typeof layer.source.url === 'string'),
      )
      .map((layer) => ({ name: layer.name, source: layer.source, visible: layer.visible !== false })),
    annotations: {
      draw: overlays.drawCommands,
      measure: overlays.measureCommands,
    },
    analysis,
    ...(Object.keys(imageryTone ?? {}).length ? { imageryTone } : {}),
    terrainEffect,
    shaders: [...shaders.values()].map((entry) => ({
      layer: entry.layerName,
      preset: entry.preset,
      params: { ...entry.params },
    })),
    ...(Object.keys(frames).length > 0
      ? { rasterFrames: frames }
      : {}),
  }
}
