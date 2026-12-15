import { createVectorPreview } from './vector-preview.js'

// The scene owns display state only. Project records and action handlers belong
// to the extension and are released when its surface or session goes away.
const trees = new Map()
const subscribers = new Set()
const empty = []
const notify = () => { for (const fn of subscribers) fn() }
export function subscribeWorkTree(fn) {
  subscribers.add(fn)
  return () => subscribers.delete(fn)
}
export function workTree(surfaceId, sessionId) {
  const tree = trees.get(surfaceId)
  return tree?.sessionId === sessionId ? tree?.rows ?? empty : empty
}

const color = value => /^#[0-9a-f]{6}$/i.test(value) ? value : undefined
function preferences(key) {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(key))
    return { hidden: !!saved?.hidden, detached: !!saved?.detached,
      off: new Set(saved?.off), colors: new Map(saved?.colors) }
  } catch {
    return { off: new Set(), colors: new Map() }
  }
}

function validate(groups) {
  const unique = entries => Array.isArray(entries) &&
    entries.every(id => id != null && id !== '') && new Set(entries).size === entries.length
  if (!Array.isArray(groups) || !unique(groups.map(g => g.id))) throw Error('invalid_work_layers')
  for (const group of groups) {
    if (!Array.isArray(group.features) || !unique(group.features.map(f => f.id ?? f.properties?.id)) ||
        !unique((group.classes ?? []).map(c => c.id))) throw Error('invalid_work_layer')
  }
}

export function createWorkLayers(surfaceId, sessionId, ref) {
  const owners = new Map()
  const tree = { sessionId, rows: empty }
  let disposed = false
  function update() {
    if (disposed) return
    tree.rows = [...owners.values()].flatMap(owner => [...owner.layers.values()].map(layer => layer.row))
    trees.set(surfaceId, tree)
    notify()
  }
  function release(layer) {
    layer.unpick?.()
    layer.preview.clear()
  }
  function connect(owner, focus, alive) {
    const layers = new Map(), picks = new Set(), listeners = new Set()
    let stats = empty
    const attached = () => !disposed && owners.get(owner)?.layers === layers
    function publish() {
      update()
      const next = [...layers.values()].map(({ row: { id, visible, total } }) => ({ id, visible, total }))
      if (JSON.stringify(next) === JSON.stringify(stats)) return
      stats = next
      for (const fn of listeners) fn(stats)
    }
    function draw(layer) {
      const { group, prefs, preview, key } = layer
      const { viewerRef, cesiumRef, openTool } = ref.current
      const viewer = viewerRef.current
      const shown = !prefs.detached && !prefs.hidden
      const classes = new Map((group.classes ?? []).map(c => [c.id, {
        id:c.id, name:c.name, color:color(prefs.colors.get(c.id)) ?? color(c.color),
        visible:!prefs.off.has(c.id), count:0, custom:prefs.colors.has(c.id),
      }]))
      const features = []
      for (const feature of group.features) {
        const item = classes.get(group.classOf?.(feature))
        if (item) item.count++
        if (!shown || item?.visible === false) continue
        features.push(!item?.color || item.color === feature.properties?.color ? feature :
          { ...feature, properties:{ ...feature.properties, color:item.color } })
      }
      const valid = () => attached() && alive() && layers.get(group.id)?.group === group
      if (viewer && viewer !== layer.viewer) {
        layer.unpick?.()
        layer.viewer = viewer
        layer.unpick = preview.onPick(viewer, id => {
          if (!attached() || !alive()) return
          if (picks.size) for (const fn of picks) fn(id)
          else layer.group.onPick?.(id, ref.current.openTool)
        })
      }
      preview.showAll(viewer, cesiumRef.current, features, group.activeId)
      function change(mutate) {
        if (!valid()) return
        mutate()
        try {
          globalThis.localStorage?.setItem(key, JSON.stringify({
            hidden:prefs.hidden, detached:prefs.detached, off:[...prefs.off], colors:[...prefs.colors],
          }))
        } catch { /* Storage is optional for this session. */ }
        draw(layer)
        publish()
      }
      layer.row = {
        key, id:group.id, name:group.name, classes:[...classes.values()], shown,
        visible:features.length, total:group.features.length, detached:prefs.detached,
        toggle:() => change(() => { prefs.hidden = !prefs.hidden }),
        detach:() => change(() => { prefs.detached = !prefs.detached }),
        toggleClass:id => change(() => prefs.off.has(id) ? prefs.off.delete(id) : prefs.off.add(id)),
        setColor:(id, hex) => change(() => color(hex) ? prefs.colors.set(id, hex) : prefs.colors.delete(id)),
        open:group.onOpen && (id => { if (valid()) group.onOpen(id, openTool) }),
        locate:group.focus && (() => { if (valid() && viewer) focus(...group.focus) }),
        actions:(group.actions ?? []).map(action => ({ id:action.id, label:action.label,
          run:() => { if (valid()) action.run(openTool) } })),
      }
    }
    function clear() {
      if (!attached()) return
      owners.delete(owner)
      for (const layer of layers.values()) release(layer)
      layers.clear()
      publish()
    }
    function render() {
      for (const layer of layers.values()) draw(layer)
      publish()
    }
    return {
      setWorkLayers(groups) {
        if (disposed || !alive()) throw Error('surface_closed')
        validate(groups)
        if (!groups.length) return clear()
        if (!attached()) {
          owners.get(owner)?.clear()
          owners.set(owner, { layers, render, clear, teardown() {
            for (const layer of layers.values()) release(layer)
            layers.clear()
            picks.clear()
            listeners.clear()
            stats = empty
          } })
        }
        const previous = new Map(layers)
        layers.clear()
        for (const group of groups) {
          const key = 'mv.pref.work.' + JSON.stringify([sessionId, owner, group.id])
          const layer = previous.get(group.id) ?? { key, prefs:preferences(key), preview:createVectorPreview() }
          previous.delete(group.id)
          layer.group = group
          layers.set(group.id, layer)
        }
        for (const layer of previous.values()) release(layer)
        render()
      },
      clearWorkLayers:clear,
      workLayerStats:() => stats,
      onWorkLayersChanged(fn) { listeners.add(fn); return () => listeners.delete(fn) },
      onPick(fn) { picks.add(fn); return () => picks.delete(fn) },
      inBox:(engine, rect) => [...layers.values()].flatMap(layer => layer.preview.inBox(engine, rect)),
    }
  }
  const stop = ref.current.subscribeViewerReady?.(() => {
    for (const owner of owners.values()) owner.render()
  })
  return {
    connect,
    dispose() {
      disposed = true
      stop?.()
      for (const owner of owners.values()) owner.teardown()
      owners.clear()
      tree.rows = empty
      if (trees.get(surfaceId) === tree) { trees.delete(surfaceId); notify() }
    },
  }
}
