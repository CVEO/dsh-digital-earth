// Keep only the latest screenshot per viewer. Its ID is valid in the originating session.
import { canvasCssSize } from './screen-coords.js'

const capturedViews = new WeakMap()

function matrixValues(matrix) {
  return matrix ? Array.from({ length: 16 }, (_, index) => matrix[index]) : null
}

function collectionState(collection, properties, values) {
  for (let index = 0; index < (collection?.length ?? 0); index += 1) {
    const item = collection.get(index)
    values.push(item)
    for (const key of properties) values.push(item[key])
    if (item.modelMatrix) values.push(...matrixValues(item.modelMatrix))
  }
}

function sceneSignature(viewer) {
  const { scene, camera, canvas } = viewer
  const size = canvasCssSize(viewer, { requireLayout: true })
  const view = matrixValues(camera?.viewMatrix)
  const projection = matrixValues(camera?.frustum?.projectionMatrix)
  if (!size || !view?.every(Number.isFinite) || !projection?.every(Number.isFinite)) return null
  const values = [
    size.width, size.height, canvas.width, canvas.height, scene?.mode,
    scene?.globe?.show, scene?.globe?.depthTestAgainstTerrain, viewer.terrainProvider,
    ...view, ...projection,
  ]
  collectionState(scene?.primitives, ['show'], values)
  collectionState(viewer.imageryLayers, ['show', 'alpha'], values)
  for (const entity of viewer.entities?.values ?? []) values.push(entity, entity.show)
  return values
}

export function rememberCaptureView(viewer, session) {
  const signature = sceneSignature(viewer)
  if (!signature || !session) return null
  const id = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),
    (byte) => byte.toString(16).padStart(2, '0')).join('')
  capturedViews.set(viewer, { id, session, signature, resolutionScale: viewer.resolutionScale })
  return id
}

export function pickFromCaptureView(viewer, session, id, pick) {
  const frame = capturedViews.get(viewer)
  const stale = () => new Error(
    '[stale_capture] The screenshot view is no longer available or the scene changed. next: Run earth_capture again and use its capture_id without moving the view.',
  )
  if (!frame || frame.id !== id || frame.session !== session) throw stale()
  const previousScale = viewer.resolutionScale
  const resized = previousScale !== frame.resolutionScale
  try {
    if (resized) {
      viewer.resolutionScale = frame.resolutionScale
      viewer.resize()
    }
    const check = () => {
      const current = sceneSignature(viewer)
      if (!current || current.length !== frame.signature.length ||
          current.some((value, index) => !Object.is(value, frame.signature[index]))) throw stale()
    }
    check()
    const result = pick()
    check()
    return result
  } finally {
    if (resized) {
      viewer.resolutionScale = previousScale
      viewer.resize()
    }
  }
}
