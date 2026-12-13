import React from 'react'
import { subscribeWorkTree, workTree } from '../scene/work-layers.js'
import { LayerGroup, useGroupOpen } from './layer-group.js'
import { LayerRow, RowEye } from './layer-row.js'

const h = React.createElement
function action(label, onClick, key) {
  return h('button', { type:'button', className:'mv-cta', key, onClick }, label)
}

function WorkLayer({ row, t }) {
  const [expanded, toggle] = useGroupOpen(row.key, false)
  const open = id => row.open && action(t('layers.workOpen'), () => row.open(id))
  if (row.detached) return h(LayerRow, {
    t, name:row.name, off:true, meta:t('layers.workDetached'),
    trail:action(t('layers.workRestore'), row.detach),
  })
  return h('div', { className:'mv-work-layer' },
    h(LayerRow, {
      t, name:row.name, off:!row.shown, meta:row.visible + ' / ' + row.total,
      lead:h(RowEye, { t, visible:row.shown, onToggle:row.toggle }),
      onNameClick:row.open ? () => row.open() : toggle,
      trail:h(React.Fragment, null, open(), h('button', {
        type:'button', className:'mv-icon-btn', 'aria-expanded':expanded,
        'aria-label':t('layers.more'), title:t('layers.more'), onClick:toggle,
      }, expanded ? '▾' : '▸')),
    }),
    expanded && h('div', { className:'mv-work-detail' },
      h('div', { className:'mv-work-actions' },
        row.locate && action(t('btn.flyTo'), row.locate),
        row.actions.map(a => action(a.label, a.run, a.id))),
      row.classes.map(item => h(LayerRow, {
        key:item.id, t, name:item.name, meta:String(item.count), off:!item.visible || !row.shown,
        lead:h(RowEye, { t, visible:item.visible, onToggle:() => row.toggleClass(item.id) }),
        onNameClick:row.open ? () => row.open(item.id) : undefined,
        trail:h(React.Fragment, null,
          item.custom && h('button', {
            type:'button', className:'mv-icon-btn', title:t('layers.workResetColor'),
            'aria-label':t('layers.workResetColor'), onClick:() => row.setColor(item.id, null),
          }, '↺'),
          h('input', { type:'color', value:item.color ?? '#38bdf8', title:t('layers.workColor'),
            'aria-label':item.name + ' · ' + t('layers.workColor'),
            onChange:e => row.setColor(item.id, e.target.value) }),
          open(item.id)),
      })),
      action(t('layers.workDetach'), row.detach)))
}

function PublishedLayer({ row, t, openTool, onToggleOverlayVisible, onFlyAgentOverlay, onRemoveAgentOverlay, onExportOverlay }) {
  const [expanded, toggle] = React.useState(false)
  const { toolId, layerId } = row.publication
  const history = toolId && openTool && (() => openTool(toolId, { edition:layerId }))
  const locate = () => onFlyAgentOverlay?.(row.kind, row.index)
  return h('div', { className:'mv-published-layer' },
    h(LayerRow, {
      t, name:row.label, meta:t('layers.editionReadOnly'), off:row.hidden,
      lead:h(RowEye, { t, visible:!row.hidden, onToggle:() => onToggleOverlayVisible?.(row.kind, row.index, row.hidden) }),
      onNameClick:history || locate,
      trail:h(React.Fragment, null, history && action(t('layers.editionOpen'), history), h('button', {
        type:'button', className:'mv-icon-btn', 'aria-expanded':expanded,
        'aria-label':t('layers.more'), title:t('layers.more'), onClick:toggle,
      }, expanded ? '▾' : '▸')),
    }),
    expanded && h('div', { className:'mv-work-actions' },
      action(t('btn.flyTo'), locate),
      onExportOverlay && action(t('layers.exportVector'), () => onExportOverlay(row.index)),
      action(t('layers.removeFromScene'), () => onRemoveAgentOverlay?.(row.kind, row.index))))
}

export function WorkLayers(props) {
  const { t, surfaceId, sessionId, agentOverlays } = props
  const snapshot = () => workTree(surfaceId, sessionId)
  const rows = React.useSyncExternalStore(subscribeWorkTree, snapshot, snapshot) ?? snapshot()
  const [open, toggle] = useGroupOpen('work')
  const [shown, togglePublished] = useGroupOpen('published')
  const editions = (agentOverlays ?? []).filter(row => row.publication)
  if (!rows.length && !editions.length) return null
  return h('div', { className:'mv-work-tree' },
    !!rows.length && h(LayerGroup, { id:'work', t, title:t('layers.work'), count:rows.length, open, onToggle:toggle },
      rows.map(row => h(WorkLayer, { key:row.key, row, t }))),
    !!editions.length && h(LayerGroup, { id:'published', t, title:t('layers.editions'),
      count:editions.length, open:shown, onToggle:togglePublished },
      editions.map(row => h(PublishedLayer, { ...props, key:row.id, row }))))
}
