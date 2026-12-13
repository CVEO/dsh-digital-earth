import { unprojectGround } from './screen-geodesy.js'
import { isSelectionActive } from './selection-tools.js'

const sessions = new WeakMap()

export function routeMapInput(viewer, action, position, shift = false) {
  const session = sessions.get(viewer)
  if (!session) return false
  if (action === 'point' && !session.box) session.point(session.ground(position), shift)
  if (action === 'finish') session.finish?.()
  return true
}

// A workspace owns clicks until release. Leave normal pan/zoom to Cesium
// except while dragging a rectangle, and leave the persistent AOI untouched.
export function collectInput(viewer, Cesium, options) {
  const canvas = viewer?.scene?.canvas
  if (!canvas || sessions.has(viewer)) throw Error('busy')
  const ground = position => {
    const hit = unprojectGround(viewer, Cesium, position)
    return hit && [hit.lon,hit.lat]
  }
  const session = { ...options,ground }
  const abort = new AbortController()
  const previous = canvas.style.cursor
  const pixels = event => {
    const rect = canvas.getBoundingClientRect()
    return new Cesium.Cartesian2(event.clientX-rect.left,event.clientY-rect.top)
  }
  const listen = (type,fn) => canvas.addEventListener(type,fn,{ capture:true,signal:abort.signal })
  let drag
  function stop() {
    if (!drag) return
    if (canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id)
    drag = null
    options.preview?.(null)
  }
  if (options.box) {
    listen('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || isSelectionActive(viewer)) return
      event.stopImmediatePropagation()
      event.preventDefault()
      canvas.setPointerCapture(event.pointerId)
      drag = {id:event.pointerId,start:pixels(event)}
    })
    listen('pointermove',event => {
      if (event.pointerId !== drag?.id) return
      event.stopImmediatePropagation()
      options.preview?.([drag.start,pixels(event)])
    })
    listen('pointerup',event => {
      if (event.pointerId !== drag?.id) return
      event.stopImmediatePropagation()
      const {start} = drag, end = pixels(event)
      stop()
      if (Math.abs(start.x-end.x)>3 && Math.abs(start.y-end.y)>3) options.box(ground(start),ground(end))
    })
    listen('lostpointercapture',stop)
    listen('pointercancel',stop)
    window.addEventListener('blur',stop,{signal:abort.signal})
  }
  canvas.style.cursor = 'crosshair'
  sessions.set(viewer, session)
  return () => {
    if (sessions.get(viewer) !== session) return
    sessions.delete(viewer)
    abort.abort()
    stop()
    canvas.style.cursor = previous
  }
}

export function groundAt(viewer, Cesium, x, y) {
  const box = viewer.scene.canvas.getBoundingClientRect()
  const hit = unprojectGround(viewer,Cesium,new Cesium.Cartesian2(x-box.left,y-box.top))
  return hit && [hit.lon,hit.lat]
}

// Reproject only on camera/viewport changes. Draft coordinates stay geographic.
export function observeProjection(viewer, Cesium, points, update) {
  const { scene } = viewer
  const world = points.map(([lon,lat]) => {
    const height = scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(lon,lat))
    return Cesium.Cartesian3.fromDegrees(lon,lat,height || 0)
  })
  function sync() {
    update(world.map(p => {
      const pixel = Cesium.SceneTransforms.worldToWindowCoordinates(scene,p)
      return pixel ? [pixel.x,pixel.y] : null
    }))
  }
  sync()
  // Camera.changed may wait for a large percentage change. Update on every
  // rendered camera move so handles stay attached during slow pans, too.
  let last
  const off = scene.postRender?.addEventListener(() => {
    const matrix = viewer.camera.viewMatrix
    if (!matrix || (last && Cesium.Matrix4.equals(last,matrix))) return
    last = Cesium.Matrix4.clone(matrix,last)
    sync()
  })
  const end = viewer.camera.moveEnd?.addEventListener(sync)
  const resize = new ResizeObserver(sync)
  resize.observe(scene.canvas)
  return () => { off?.(); end?.(); resize.disconnect() }
}
