import React from 'react'
import { regionalImagery, orderMapSources } from '../../shared/map-sources.js'

const h = React.createElement

export function RegionField({ draft, setDraft, t }) {
  const locale = globalThis.navigator?.language || ''
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const suggestion = timezone === 'Asia/Shanghai' ? 'cn' : /-[A-Z]{2}$/.test(locale) && !locale.endsWith('-CN') ? 'global' : ''
  const regionLabel = (region, label) => suggestion === region && !draft.settings.region ? t('map.suggested', { region: label }) : label
  const update = patch => setDraft(current => ({ ...current, ...(patch.region && {
    imagery: orderMapSources('imagery', current.imagery, patch.region), terrain: orderMapSources('terrain', current.terrain, patch.region),
  }), settings: { ...current.settings, ...patch } }))
  return h('label', { className: 'mv-field' }, t('map.region'),
      h('select', { value: draft.settings.region || '', onChange: event => {
        const region = event.target.value
        update({ region, imagery: regionalImagery(region) })
      } }, h('option', { value: '', disabled: true }, t('map.unknown')),
      h('option', { value: 'cn' }, regionLabel('cn', t('map.cn'))), h('option', { value: 'global' }, regionLabel('global', t('map.global')))))
}

export function MapSetupHint({ issue, chooseRegion, open, retry, t }) {
  const [dismissed, dismiss] = React.useState('')
  const key = issue?.id || (chooseRegion ? 'region' : '')
  if (!key || key === dismissed) return null
  const title = issue ? t('map.configure', { name: issue.provider === 'tianditu' ? t('places.provider.' + issue.provider) : t('settings.tab.resources') }) : t('map.setup')
  return h('div', { className: 'mv-map-setup' },
    issue && !issue.provider ? h('span', { title: issue.detail }, t('map.offline')) : h('button', { type: 'button', className: 'mv-cta', title: [t('map.offline'), issue?.detail].filter(Boolean).join(' · '), onClick: () => open(issue?.provider) }, title),
    issue && h('button', { type: 'button', className: 'mv-cta', onClick: retry }, t('btn.retry')),
    h('button', { type: 'button', className: 'mv-icon-btn', 'aria-label': t('btn.close'), onClick: () => dismiss(key) }, '×'))
}
