/**
 * scene/place-overlay.js — native HiDPI DOM overlay for place anchors, nearby
 * semantic badges, and frosted-glass labels.
 *
 * Rendering badges and CJK text in the DOM avoids Cesium's 0.85x balanced
 * resolutionScale blur and WebGL texture-atlas fuzziness while keeping real
 * CSS backdrop-filter glassmorphism and crisp OS font hinting.
 */
import { GROUP_GLYPHS } from './place-marker-svg.js'

const overlays = new WeakMap()

function svgEl(doc, tag, attrs = {}) {
  const el = doc.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
  return el
}

function buildBadgeSvg(doc, group, isBadge) {
  if (!isBadge) return null
  const svg = svgEl(doc, 'svg', { viewBox: '0 0 56 56', 'aria-hidden': 'true' })
  const g = svgEl(doc, 'g', { fill: 'none', stroke: 'currentColor', 'stroke-width': '3.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
  g.innerHTML = GROUP_GLYPHS[group] ?? GROUP_GLYPHS.context
  svg.append(g)
  return svg
}

function createOverlay(viewer, Cesium) {
  const container = viewer?.container
  const doc = container?.ownerDocument
  if (!container || !doc || !Cesium?.SceneTransforms?.worldToWindowCoordinates) return null

  const root = doc.createElement('div')
  root.className = 'mv-place-overlay'
  container.append(root)

  let anchor = null
  let scopeTag = null
  let nearbyItems = []
  let selectedId = null
  let hoveredId = null
  let pickHandler = null
  const occluder = Cesium.EllipsoidalOccluder && viewer.scene?.globe?.ellipsoid
    ? new Cesium.EllipsoidalOccluder(viewer.scene.globe.ellipsoid, viewer.camera.positionWC) : null

  function groundPosition(position) {
    if (!position || !Cesium.Cartographic?.fromCartesian || !viewer.scene?.globe?.getHeight) return position
    try {
      const carto = Cesium.Cartographic.fromCartesian(position)
      const h = viewer.scene.globe.getHeight(carto)
      if (Number.isFinite(h)) return Cesium.Cartesian3.fromRadians(carto.longitude, carto.latitude, h)
    } catch {}
    return position
  }

  function project(position, width, height) {
    if (!position) return null
    const world = groundPosition(position)
    if (occluder) {
      occluder.cameraPosition = viewer.camera.positionWC
      if (!occluder.isPointVisible(world)) return null
    }
    const pt = Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, world)
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null
    if (pt.x < -40 || pt.y < -40 || pt.x > width + 40 || pt.y > height + 40) return null
    return pt
  }

  function update() {
    if (viewer.isDestroyed?.()) return dispose()
    const width = viewer.canvas?.clientWidth || container.clientWidth || 0
    const height = viewer.canvas?.clientHeight || container.clientHeight || 0
    if (!width || !height) return

    if (anchor) {
      const pt = project(anchor.position, width, height)
      if (pt) {
        anchor.el.hidden = false
        anchor.el.style.transform = `translate3d(${Math.round(pt.x)}px, ${Math.round(pt.y)}px, 0)`
      } else {
        anchor.el.hidden = true
      }
    }

    if (scopeTag) {
      const pt = project(scopeTag.position, width, height)
      if (pt) {
        scopeTag.el.hidden = false
        scopeTag.el.style.transform = `translate3d(${Math.round(pt.x)}px, ${Math.round(pt.y)}px, 0)`
      } else {
        scopeTag.el.hidden = true
      }
    }

    const camHeight = viewer.camera?.positionCartographic?.height ?? 5000
    root.classList.toggle('is-far', camHeight > 4200)
    const occupied = []
    const ordered = [...nearbyItems].sort((a, b) =>
      Number(b.id === selectedId || b.id === hoveredId) - Number(a.id === selectedId || a.id === hoveredId))

    for (const item of ordered) {
      const pt = project(item.position, width, height)
      if (!pt) {
        item.el.hidden = true
        continue
      }
      const x = Math.round(pt.x)
      const y = Math.round(pt.y)
      item.el.hidden = false
      item.el.style.transform = `translate3d(${x}px, ${y}px, 0)`
      const active = item.id === selectedId || item.id === hoveredId
      item.el.classList.toggle('is-selected', item.id === selectedId)
      item.el.classList.toggle('is-hovered', item.id === hoveredId)

      let showLabel = active
      if (!showLabel && item.showDefault && camHeight <= item.labelMaxHeight) {
        const box = { left: x - 64, right: x + 64, top: y - 40, bottom: y - 10 }
        const overlaps = occupied.some(o => box.left < o.right && box.right > o.left && box.top < o.bottom && box.bottom > o.top)
        if (!overlaps && occupied.length < 18) {
          occupied.push(box)
          showLabel = true
        }
      }
      if (item.labelEl) item.labelEl.hidden = !showLabel
    }
  }

  const removeListener = viewer.scene?.postRender?.addEventListener?.(update)

  function setAnchor(data) {
    anchor?.el.remove()
    anchor = null
    if (!data) return
    const wrap = doc.createElement('div')
    wrap.className = `mv-place-anchor${data.isReference ? ' is-ref' : ''}`
    wrap.style.setProperty('--mv-swatch', data.accent)
    const dot = doc.createElement('span')
    dot.className = 'mv-place-reticle'
    const pill = doc.createElement('span')
    pill.className = 'mv-place-pill'
    const swatch = doc.createElement('i')
    const text = doc.createElement('span')
    text.textContent = data.text
    pill.append(swatch, text)
    wrap.append(pill, dot)
    root.append(wrap)
    anchor = { el: wrap, position: data.position }
    update()
  }

  function setScopeTag(data) {
    scopeTag?.el.remove()
    scopeTag = null
    if (!data) return
    const pill = doc.createElement('span')
    pill.className = 'mv-place-scope-tag'
    pill.textContent = data.text
    root.append(pill)
    scopeTag = { el: pill, position: data.position }
    update()
  }

  function setNearby(items, onPick) {
    for (const item of nearbyItems) item.el.remove()
    nearbyItems = []
    selectedId = null
    hoveredId = null
    pickHandler = onPick ?? null
    const frag = doc.createDocumentFragment()
    for (const entry of items) {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = `mv-place-pin ${entry.isBadge ? 'is-badge' : 'is-dot'}`
      btn.style.setProperty('--mv-swatch', entry.color)
      btn.setAttribute('aria-label', entry.name)
      const icon = buildBadgeSvg(doc, entry.group, entry.isBadge)
      if (icon) btn.append(icon)
      let labelEl = null
      if (entry.name) {
        labelEl = doc.createElement('span')
        labelEl.className = 'mv-place-pin-label'
        labelEl.textContent = entry.name
        labelEl.hidden = true
        btn.append(labelEl)
      }
      btn.addEventListener('pointerdown', event => event.stopPropagation())
      btn.addEventListener('pointerenter', () => { hoveredId = entry.id; update() })
      btn.addEventListener('pointerleave', () => { if (hoveredId === entry.id) { hoveredId = null; update() } })
      btn.addEventListener('click', event => {
        event.stopPropagation()
        selectedId = entry.id
        update()
        pickHandler?.(entry.id)
      })
      frag.append(btn)
      nearbyItems.push({ ...entry, el: btn, labelEl })
    }
    root.append(frag)
    update()
  }

  function setSelected(id) {
    selectedId = id ?? null
    update()
  }

  function dispose() {
    if (typeof removeListener === 'function') removeListener()
    root.remove()
    overlays.delete(viewer)
  }

  const api = { setAnchor, setScopeTag, setNearby, setSelected, update, dispose }
  overlays.set(viewer, api)
  return api
}

export function getPlaceOverlay(viewer, Cesium) {
  if (!viewer || viewer.isDestroyed?.()) return null
  return overlays.get(viewer) ?? createOverlay(viewer, Cesium)
}
