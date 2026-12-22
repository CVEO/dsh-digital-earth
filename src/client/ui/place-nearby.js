import React from 'react'
import { placeRequest, providerLabel } from './place-providers.js'
import { nearbyAppearance } from '../nearby-appearance.js'

const h = React.createElement

function sourceSummary(t, source, info) {
  const name = source === 'osm' ? 'OpenStreetMap' : providerLabel(t, 'amap')
  const messages = { ok: 'places.nearbyCount', partial: 'places.nearbyPartial',
    unavailable: 'places.nearbyUnavailable', unconfigured: 'places.nearbyUnconfigured' }
  return t(messages[info.status], { source: name, n: info.count })
}

function NearbyEvidence({ t, data, onLocate, selected }) {
  const counts = new Map()
  for (const row of data.rows) counts.set(row.group, 1 + (counts.get(row.group) ?? 0))
  const osmUsable = data.sources.osm.status === 'ok'
  return h(React.Fragment, null,
    h('div', { className: 'mv-place-details', role: 'status' },
      Object.entries(data.sources).map(([source, info]) => h('span', { key: source }, sourceSummary(t, source, info))),
      data.limited && h('span', null, t('places.nearbyLimited')),
      !data.rows.length && Object.values(data.sources).every(info => info.status === 'ok') && h('span', null, t('places.nearbyEmpty'))),
    counts.size > 0 && h('div', { className: 'mv-place-actions mv-nearby-legend', 'aria-label': t('places.nearbyLegend') },
      [...counts].map(([group, count]) => {
        const { color, label } = nearbyAppearance(group)
        return h('span', { key: group }, h('i', { style: { background: color }, 'aria-hidden': true }), label(t), ' ', count)
      })),
    h('ul', { 'aria-label': t('places.nearby') }, data.rows.map(item => {
      const { label } = nearbyAppearance(item.group)
      const name = item.name ?? `${t('places.nearbyFeature')} · ${label(t)}`
      const summary = [label(t), item.meters >= 1000 ? `${(item.meters / 1000).toFixed(1)} km` : `${item.meters} m`,
        item.bearing != null && t('places.nearbyBearing', { n: item.bearing }), item.source === 'osm' ? 'OpenStreetMap' : providerLabel(t, 'amap'),
        item.centerPoint && t('places.nearbyApprox')].filter(Boolean).join(' · ')
      return h('li', { key: item.id, className: 'mv-nearby-entry' },
        h('button', { type: 'button', className: 'mv-places-row', title: item.detail, 'aria-current': selected === item.id ? 'location' : undefined,
          onClick: () => onLocate({ ...item, name }) }, h('strong', null, name), h('span', null, summary)),
        item.sourceUrl && h('a', { className: 'mv-place-link', href: item.sourceUrl, target: '_blank', rel: 'noreferrer',
          'aria-label': `${t('places.nearbyFeatureSource')} · ${name}` }, '↗'))
    })),
    osmUsable && h('a', { className: 'mv-place-link', href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noreferrer' },
      t('places.nearbyAttribution')))
}

export function NearbyPlaces({ t, url, row, scope, provider, language, onLocate, onNearbyMarkers, onTianditu, basemap }) {
  const [open, setOpen] = React.useState(false)
  const [radius, setRadius] = React.useState(3000)
  const [state, setState] = React.useState(null)
  const [selected, setSelected] = React.useState(null)
  const [imagery, setImagery] = React.useState(null)
  const active = React.useRef(null)
  const markers = React.useRef(onNearbyMarkers)
  markers.current = onNearbyMarkers
  React.useEffect(() => () => { active.current?.abort(); markers.current?.([]) }, [])
  function clearResults() { markers.current?.([]); setSelected(null) }

  function toggle() {
    if (open) { active.current?.abort(); clearResults(); setState(null) }
    setOpen(!open)
  }

  async function search() {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    clearResults()
    setState({ busy: true })
    const area = scope?.mode === 'polygon' ? { ring: scope.ring } : { center: scope?.center ?? row.coordinates, radius }
    try {
      const data = await placeRequest(url, 'POST', { mode: 'nearbyAnalysis', ...area, provider, language }, controller.signal)
      if (!controller.signal.aborted) { setState({ data }); markers.current?.(data.rows) }
    } catch {
      if (!controller.signal.aborted) setState({ failed: true })
    }
  }

  async function showImagery() {
    setImagery('busy')
    const center = scope?.ring ? [0, 1].map(index => {
      const axis = scope.ring.map(point => point[index])
      return (Math.min(...axis) + Math.max(...axis)) / 2
    }) : scope?.center ?? row.coordinates
    setImagery(await onTianditu(center))
  }

  return h('section', { className: 'mv-nearby' },
    h('div', null, h('button', { type: 'button', className: 'mv-place-chip', onClick: toggle, 'aria-expanded': open },
      t(open ? 'places.nearbyClose' : 'places.nearby'))),
    open && h(React.Fragment, null,
      h('div', { className: 'mv-place-actions' },
        scope?.mode !== 'polygon' && h('label', { className: 'mv-place-control' }, t('places.nearbyRadius'),
          h('select', { value: radius, disabled: state?.busy, onChange: event => { setRadius(Number(event.target.value)); clearResults(); setState(null) } },
            [1000, 3000, 5000].map(value => h('option', { key: value, value }, `${value / 1000} km`)))),
        h('button', { type: 'button', className: 'mv-place-chip', onClick: search, disabled: state?.busy }, t('places.nearbySearch')),
        Boolean(state?.data?.rows.length) && onNearbyMarkers && h('button', { type: 'button', className: 'mv-place-link',
          onClick: () => { setSelected(null); onNearbyMarkers(state.data.rows) } }, t('places.nearbyOverview')),
        onTianditu && h('button', { type: 'button', className: 'mv-place-link', onClick: showImagery, disabled: imagery === 'busy',
          title: t('places.nearbyImageryDate') }, t('places.nearbyImagery'))),
      (basemap || imagery) && h('span', { className: 'mv-place-summary', role: 'status' },
        basemap && t('places.nearbyBasemap', { name: basemap }),
        imagery === 'busy' ? ' · ' + t('places.busy') : ['unavailable', 'missing'].includes(imagery) ? ' · ' + t('places.nearbyImageryUnavailable') : ''),
      h('span', { className: 'mv-place-summary' }, t('places.nearbyCaution')),
      state?.busy && h('span', { role: 'status' }, t('places.busy')),
      state?.failed && h('span', { role: 'status' }, t('places.nearbyFailed')),
      state?.data && h(NearbyEvidence, { t, data: state.data, selected, onLocate: item => { setSelected(item.id); onLocate(item) } })))
}
