import React from 'react'

import { formatArea } from '../format.js'
const h = React.createElement
const CAPSULE_STYLE_ID = 'dsh-digital-earth-selection-capsule-css'

const CAPSULE_CSS = `
.de-sel-capsule-wrap{display:inline-flex;flex-direction:column;vertical-align:middle;max-width:100%;margin:2px 0}
.de-sel-capsule{display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:2px 8px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:999px;corner-shape:round;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12px;line-height:1.45;cursor:pointer;text-align:left}
.de-sel-capsule:hover{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-interactive-bg-hover)}
.de-sel-capsule-badge{font-weight:600;color:var(--dsw-alias-state-business-primary);white-space:nowrap}
.de-sel-capsule-meta{color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.de-sel-capsule-approx{padding:0 5px;border-radius:999px;corner-shape:round;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);font-size:11px;white-space:nowrap}
.de-sel-capsule-detail{display:block;margin-top:4px;padding:8px 10px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1.5;white-space:pre-wrap;word-break:break-word;max-height:180px;overflow:auto}
`

export function installSelectionCapsuleCss() {
  if (typeof document === 'undefined') return undefined
  document.getElementById(CAPSULE_STYLE_ID)?.remove()
  const style = document.createElement('style')
  style.id = CAPSULE_STYLE_ID
  style.textContent = CAPSULE_CSS
  document.head.appendChild(style)
  return () => style.remove()
}

function kindLabel(t, kind) {
  if (kind === 'point') return t('capsule.kind.point')
  if (kind === 'screen') return t('capsule.kind.screen')
  if (kind === 'objects') return t('capsule.kind.objects')
  return t('capsule.kind.area')
}

function metricsLabel(t, data) {
  const parts = []
  if (data.kind === 'point' && Number.isFinite(data.lon) && Number.isFinite(data.lat)) {
    parts.push(`${data.lon.toFixed(5)}, ${data.lat.toFixed(5)}`)
    if (Number.isFinite(data.height_m)) parts.push(`${Math.round(data.height_m)} m`)
  } else if (data.kind === 'objects' && data.overlays_count > 0) {
    parts.push(t('capsule.objectsCount', { n: data.overlays_count }))
  } else if (Number.isFinite(data.area_m2_approx)) {
    parts.push(formatArea(data.area_m2_approx))
  }
  if (Number.isFinite(data.boundary_height_min) && Number.isFinite(data.boundary_height_max)) {
    parts.push(`${Math.round(data.boundary_height_min)}–${Math.round(data.boundary_height_max)} m`)
  }
  return parts.join(' · ')
}

/** Inline keyed renderer for `conversation.user.text.node` (`inline: true`). */
export function SelectionCapsuleNode({ node, raw, t }) {
  const [expanded, setExpanded] = React.useState(false)
  const translate = typeof t === 'function' ? t : (key) => key
  const data = node?.data ?? {}
  const metrics = metricsLabel(translate, data)
  const detailLines = [
    `${translate('capsule.meta.kind')}: ${kindLabel(translate, data.kind)}`,
    `${translate('capsule.meta.approximate')}: ${data.approximate ? 'true' : 'false'} · ${translate('capsule.meta.complete')}: ${data.complete ? 'true' : 'false'} · ${data.height_reference || 'ellipsoid'}`,
  ]
  if (data.raw_json) detailLines.push(data.raw_json)

  return h('span', { className: 'de-sel-capsule-wrap' },
    h('button', {
      type: 'button',
      className: 'de-sel-capsule',
      'aria-expanded': expanded,
      'aria-label': translate('capsule.toggle'),
      title: typeof raw === 'string' ? raw.slice(0, 240) : translate('capsule.title'),
      onClick: () => setExpanded((prev) => !prev),
    },
      h('span', { className: 'de-sel-capsule-badge' }, `${translate('capsule.title')} · ${kindLabel(translate, data.kind)}`),
      metrics ? h('span', { className: 'de-sel-capsule-meta' }, metrics) : null,
      data.approximate ? h('span', { className: 'de-sel-capsule-approx' }, translate('capsule.approximate')) : null,
    ),
    expanded ? h('span', { className: 'de-sel-capsule-detail', role: 'region', 'aria-label': translate('capsule.details') },
      detailLines.join('\n'),
    ) : null,
  )
}
