import { drawRasterTile } from './raster-pixels.js'

// Probe the clicked/view-centre pixel before committing a new raster edition.
// This confirms coverage at one location. A neutral underlay handles holes elsewhere.
export async function checkRasterCoverage(provider, view, C, signal) {
  if (!view) throw Error('no_view')
  const position = C.Cartographic.fromDegrees(view.lon, view.lat)
  if (!C.Rectangle.contains(provider.rectangle, position)) throw Error('no_coverage')
  const level = Math.max(provider.minimumLevel ?? 0, Math.min(provider.maximumLevel ?? 23, view.zoom))
  const scheme = provider.tilingScheme
  const tile = scheme.positionToTileXY(position, level)
  if (!tile) throw Error('no_coverage')
  signal?.throwIfAborted()
  const image = await provider.requestImage(tile.x, tile.y, level)
  signal?.throwIfAborted()
  if (!image) throw Error('tile_busy')
  if (provider.tileDiscardPolicy?.isReady() && provider.tileDiscardPolicy.shouldDiscardImage(image)) throw Error('no_coverage')
  const rect = scheme.tileXYToNativeRectangle(tile.x, tile.y, level)
  const point = scheme instanceof C.GeographicTilingScheme
    ? { x: view.lon, y: view.lat } : scheme.projection.project(position)
  const pixel = (fraction, size) => Math.min(size - 1, Math.max(0, Math.floor(fraction * size)))
  const x = pixel((point.x - rect.west) / (rect.east - rect.west), image.width)
  const y = pixel((rect.north - point.y) / (rect.north - rect.south), image.height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  drawRasterTile(context, image, -x, -y)
  if (!context.getImageData(0, 0, 1, 1).data[3]) throw Error('no_coverage')
}

export function makeCoverageBackdrop(C) {
  return new C.GridImageryProvider({
    cells: 4, color: C.Color.fromCssColorString('#616977'),
    backgroundColor: C.Color.fromCssColorString('#4f5660'), glowWidth: 0,
  })
}

// The probe above fetches a source image. Cesium must also select terrain tiles
// and upload the actual layer textures before it can replace the displayed frame.
export function waitForRasterFrame(viewer, C, staged, signal) {
  const { scene, camera, canvas, imageryLayers } = viewer
  const center = new C.Cartesian2()
  const wanted = new Set(staged.flatMap(({ layer, backdrop }) => backdrop ? [layer, backdrop] : [layer]))
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const off = scene.postRender.addEventListener(() => {
      if (!scene.globe.tilesLoaded) {
        // tilesLoaded includes unrelated slow basemaps and terrain refinements.
        // In the bundled renderer, wait only for this layer's visible textures.
        // Other Cesium versions fall back to the public globe-wide ready flag.
        const drawn = scene.globe._surface?._tilesToRender
        if (!drawn?.length || !drawn.every(tile => tile.data?.imagery?.length &&
          tile.data.imagery.every(part => !wanted.has(part.loadingImagery?.imageryLayer)))) return
      }
      center.x = canvas.clientWidth / 2
      center.y = canvas.clientHeight / 2
      const ray = camera.getPickRay(center)
      const ready = ray && imageryLayers.pickImageryLayers(ray, scene)
      if (!ready || ![...wanted].every(layer => ready.includes(layer))) return
      cleanup()
      resolve()
    })
    const abort = () => { cleanup(); reject(signal.reason) }
    function cleanup() {
      off()
      signal.removeEventListener('abort', abort)
    }
    signal.addEventListener('abort', abort, { once: true })
    scene.requestRender()
  })
}
