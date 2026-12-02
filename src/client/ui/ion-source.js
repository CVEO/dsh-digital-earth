import React from 'react'
import { probeIonAsset } from '../scene/ion-diagnostics.js'
import { loadMeta } from '../api.js'
import { placeRequest } from './place-providers.js'

const h = React.createElement
const kindTypes = { imagery: 'IMAGERY', terrain: 'TERRAIN', tiles3d: '3DTILES' }

export function ResourceConnectionFields({ kind, source, onChange, onManageConnections, t }) {
  const [providers, setProviders] = React.useState([])
  const [assets, setAssets] = React.useState([])
  const [error, setError] = React.useState('')
  const [probe, setProbe] = React.useState('')
  const activeProbe = React.useRef(null)
  const ion = source.type === 'ion'
  const connectionId = source.connectionId || (ion ? 'ion' : '')
  React.useEffect(() => {
    const controller = new AbortController()
    loadMeta().then(meta => placeRequest(meta.placesUrl, 'GET', null, controller.signal)).then(config => {
      if (!controller.signal.aborted) setProviders(config.providers.filter(p => p.enabled && (ion ? p.type === 'ion' : p.kinds?.includes(kind) && p.type !== 'ion')))
    }).catch(() => {})
    return () => controller.abort()
  }, [ion, kind])
  React.useEffect(() => {
    const controller = new AbortController()
    setAssets([])
    setError('')
    if (ion && connectionId) void (async () => {
      const meta = await loadMeta()
      let cursor = null
      do {
        const response = await fetch(`${meta.providerResourceBase}/${encodeURIComponent(connectionId)}/v1/assets${cursor ? '?cursor=' + encodeURIComponent(cursor) : ''}`, { signal: controller.signal })
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'upstream')
        if (controller.signal.aborted) return
        setAssets(list => [...list, ...data.items.filter(a => a.type === kindTypes[kind])])
        cursor = data.nextPage
      } while (cursor)
    })().catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [connectionId, ion, kind])
  React.useEffect(() => {
    setProbe('')
    return () => { activeProbe.current?.abort(); activeProbe.current = null }
  }, [ion, connectionId, kind, source.assetId])
  async function testAsset() {
    activeProbe.current?.abort()
    const controller = new AbortController()
    activeProbe.current = controller
    let authorized = false
    setProbe('ion.checking')
    const timer = setTimeout(() => {
      if (controller.signal.aborted) return
      controller.abort()
      setProbe(authorized ? 'ion.tileFailed' : 'ion.endpointFailed')
    }, 25000)
    try {
      await probeIonAsset({ ...source, connectionId }, kind, controller.signal, () => {
        authorized = true
        setProbe('ion.checkingTile')
      })
      if (!controller.signal.aborted) setProbe('ion.tileReady')
    } catch (err) {
      if (!controller.signal.aborted) setProbe(authorized ? 'ion.tileFailed' :
        ['ion.noKey', 'ion.invalidKey', 'ion.scope', 'ion.externalProxy', 'ion.wrongType'].includes(err.message) ? err.message : 'ion.endpointFailed')
    } finally {
      clearTimeout(timer)
      if (activeProbe.current === controller) activeProbe.current = null
    }
  }
  const update = patch => onChange({ ...source, ...patch })
  const field = (label, input) => h('label', { className: 'mv-field' }, label, input)
  const errors = { ion_token_missing: 'ion.noKey', ion_token_invalid: 'ion.invalidKey', ion_asset_forbidden: 'ion.scope' }
  return h(React.Fragment, null,
    field(t('ion.connection'), h('select', { value: connectionId, onChange: e => update({ connectionId: e.target.value, ...(ion && { assetId: '' }) }) },
      !ion && h('option', { value: '' }, t('ion.direct')),
      connectionId && !providers.some(p => p.id === connectionId) && h('option', { value: connectionId }, connectionId),
      ...providers.map(p => h('option', { key: p.id, value: p.id }, p.name || p.id)))),
    ion && field(t('ion.asset'), h('input', { type: 'number', min: 1, step: 1, value: source.assetId ?? '', onChange: e => update({ assetId: e.target.value === '' ? '' : Number(e.target.value) }) })),
    ion && assets.length > 0 && field(t('ion.assets'), h('select', {
      value: assets.some(a => a.id === source.assetId) ? source.assetId : '',
      onChange: e => { const asset = assets.find(a => a.id === Number(e.target.value)); if (asset) update({ connectionId, assetId: asset.id, name: source.name || asset.name }) },
    }, h('option', { value: '' }, t('ion.assets')), ...assets.map(a => h('option', { key: a.id, value: a.id }, `${a.name} · ${a.id}`)))),
    ion && h('button', { type: 'button', className: 'mv-cta', disabled: !(Number.isSafeInteger(source.assetId) && source.assetId > 0) || probe === 'ion.checking' || probe === 'ion.checkingTile', onClick: testAsset }, t('ion.testAsset')),
    ion && probe && h('p', { className: 'mv-note', role: 'status' }, t(probe)),
    !ion && connectionId && h('p', { className: 'mv-note' }, t('ion.keyHint')),
    onManageConnections && h('button', { type: 'button', className: 'mv-cta', onClick: onManageConnections }, t('ion.manage')),
    ion && error && h('p', { className: 'mv-note', role: 'status' }, t(errors[error] || 'ion.listError')))
}
