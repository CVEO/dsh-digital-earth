import { ION_TILESETS, ION_WORLD_TERRAIN } from '../../shared/ion-presets.js'
import React from 'react'
import { probeIonAsset } from '../scene/ion-diagnostics.js'
import { loadMeta } from '../api.js'
import { placeRequest } from './place-providers.js'

const h = React.createElement
const kindTypes = { imagery: 'IMAGERY', terrain: 'TERRAIN', tiles3d: '3DTILES' }

export function ResourceConnectionFields({
  kind,
  source,
  onChange,
  onManageConnections,
  hideManage = false,
  primaryAction = null,
  t,
}) {
  const [providers, setProviders] = React.useState([])
  const [assets, setAssets] = React.useState([])
  const [loadingAssets, setLoadingAssets] = React.useState(false)
  const [error, setError] = React.useState('')
  const [probe, setProbe] = React.useState('')
  const activeProbe = React.useRef(null)
  const ion = source.type === 'ion'
  const assetKind = kind === 'tiles3d' && source.assetId === ION_WORLD_TERRAIN.id ? 'terrain' : kind
  const connectionId = source.connectionId || (ion ? 'ion' : '')

  React.useEffect(() => {
    const controller = new AbortController()
    loadMeta()
      .then((meta) => placeRequest(meta?.placesUrl, 'GET', null, controller.signal))
      .then((config) => {
        if (!controller.signal.aborted) {
          setProviders(
            (config?.providers ?? []).filter((p) => p.enabled && (ion ? p.type === 'ion' : p.kinds?.includes(kind) && p.type !== 'ion')),
          )
        }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [ion, kind])

  React.useEffect(() => {
    const controller = new AbortController()
    setAssets([])
    setError('')
    setLoadingAssets(Boolean(ion && connectionId))
    if (ion && connectionId) {
      void (async () => {
        const meta = await loadMeta()
        if (!meta?.providerResourceBase) throw new Error('ion_host_unavailable')
        let cursor = null
        do {
          const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
          const url = `${meta.providerResourceBase}/${encodeURIComponent(connectionId)}/v1/assets${qs}`
          const response = await fetch(url, { signal: controller.signal, credentials: 'same-origin' })
          const data = await response.json().catch(() => ({}))
          if (!response.ok) throw new Error(data.error || (response.status === 404 ? 'ion_host_unavailable' : 'upstream'))
          if (controller.signal.aborted) return
          const items = Array.isArray(data.items) ? data.items.filter((a) => a.type === kindTypes[kind]) : []
          setAssets((list) => [...list, ...items])
          cursor = data.nextPage
        } while (cursor)
      })()
        .catch((err) => {
          if (!controller.signal.aborted) setError(err.message || 'upstream')
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoadingAssets(false)
        })
    }
    return () => controller.abort()
  }, [connectionId, ion, kind])

  React.useEffect(() => {
    setProbe('')
    return () => {
      activeProbe.current?.abort()
      activeProbe.current = null
    }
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
      await probeIonAsset({ ...source, connectionId }, assetKind, controller.signal, () => {
        authorized = true
        setProbe('ion.checkingTile')
      })
      if (!controller.signal.aborted) setProbe('ion.tileReady')
    } catch (err) {
      if (!controller.signal.aborted) {
        const known = ['ion.noKey', 'ion.invalidKey', 'ion.scope', 'ion.externalProxy', 'ion.wrongType', 'ion.hostUnavailable']
        setProbe(authorized ? 'ion.tileFailed' : known.includes(err.message) ? err.message : 'ion.endpointFailed')
      }
    } finally {
      clearTimeout(timer)
      if (activeProbe.current === controller) activeProbe.current = null
    }
  }

  const update = (patch) => onChange({ ...source, ...patch })
  const field = (label, input) => h('label', { className: 'mv-field' }, label, input)
  const providerLabel = (p) => {
    const base = p.name || (p.type === 'ion' ? t('ion.type') : p.id)
    return p.needsKey && p.configured === false ? `${base} (${t('ion.needsKey')})` : base
  }
  const errorKeyMap = {
    ion_host_unavailable: 'ion.hostUnavailable',
    ion_token_missing: 'ion.noKey',
    ion_token_invalid: 'ion.invalidKey',
    ion_asset_forbidden: 'ion.scope',
  }
  const listErrorKey = error ? (errorKeyMap[error] || 'ion.listError') : ''
  const hideDuplicateHostError = probe === 'ion.hostUnavailable' && listErrorKey === 'ion.hostUnavailable'

  const connectionSelect = h(
    'select',
    {
      value: connectionId,
      onChange: (e) => update({ connectionId: e.target.value, ...(ion && { assetId: '' }) }),
    },
    !ion && h('option', { value: '' }, t('ion.direct')),
    connectionId && !providers.some((p) => p.id === connectionId) && h('option', { value: connectionId }, ion ? t('ion.type') : connectionId),
    ...providers.map((p) => h('option', { key: p.id, value: p.id }, providerLabel(p))),
  )

  const assetInput = h('input', {
    type: 'number',
    min: 1,
    step: 1,
    value: source.assetId ?? '',
    onChange: (e) => update({ assetId: e.target.value === '' ? '' : Number(e.target.value) }),
  })

  const probeTone =
    probe === 'ion.tileReady'
      ? 'is-ok'
      : probe === 'ion.checking' || probe === 'ion.checkingTile'
        ? 'is-busy'
        : 'is-error'
  const listTone = ['ion.noKey', 'ion.invalidKey', 'ion.hostUnavailable'].includes(listErrorKey) ? 'is-error' : 'is-warn'
  const testBusy = probe === 'ion.checking' || probe === 'ion.checkingTile'
  const canTest = Number.isSafeInteger(source.assetId) && source.assetId > 0 && !testBusy

  const manageBtn =
    onManageConnections && !hideManage
      ? h('button', { type: 'button', className: 'mv-cta', onClick: onManageConnections }, t('ion.manage'))
      : null
  const testBtn = ion
    ? h('button', { type: 'button', className: 'mv-cta', disabled: !canTest, onClick: testAsset }, t('ion.testAsset'))
    : null

  return h(
    'div',
    { className: 'mv-ion-fields' },
    ion
      ? h(
          'div',
          { className: 'mv-ion-grid' },
          field(t('ion.connection'), connectionSelect),
          field(t('ion.asset'), assetInput),
        )
      : field(t('ion.connection'), connectionSelect),
    ion &&
      (kind === 'tiles3d' || kind === 'terrain') &&
      h(
        'div',
        { className: 'mv-ion-presets' },
        h('span', { className: 'mv-ion-presets-label' }, t('ion.presets')),
        h(
          'div',
          { className: 'mv-ion-chip-row' },
          (kind === 'terrain' ? [ION_WORLD_TERRAIN] : [...ION_TILESETS, ION_WORLD_TERRAIN]).map((preset) =>
            h(
              'button',
              {
                key: preset.id,
                type: 'button',
                className: `mv-ion-chip${source.assetId === preset.id ? ' is-active' : ''}`,
                onClick: () => update({ assetId: preset.id, name: t(preset.key) }),
              },
              h('span', null, t(preset.key)),
              h('code', null, String(preset.id)),
            ),
          ),
        ),
      ),
    ion &&
      assets.length > 0 &&
      field(
        t('ion.assets'),
        h(
          'select',
          {
            value: assets.some((a) => a.id === source.assetId) ? source.assetId : '',
            onChange: (e) => {
              const asset = assets.find((a) => a.id === Number(e.target.value))
              if (asset) update({ connectionId, assetId: asset.id, name: asset.name || source.name })
            },
          },
          h('option', { value: '' }, t('ion.assets')),
          ...assets.map((a) => h('option', { key: a.id, value: a.id }, `${a.name} · ${a.id}`)),
        ),
      ),
    ion && loadingAssets && !assets.length && h('p', { className: 'mv-note' }, t('ion.loadingAssets')),
    !ion && connectionId && h('p', { className: 'mv-note' }, t('ion.keyHint')),
    ion && probe && h('p', { className: `mv-ion-banner ${probeTone}`, role: 'status' }, t(probe)),
    ion && listErrorKey && !hideDuplicateHostError && h('p', { className: `mv-ion-banner ${listTone}`, role: 'status' }, t(listErrorKey)),
    (testBtn || manageBtn || primaryAction) &&
      h(
        'div',
        { className: 'mv-ion-actions' },
        h('div', { className: 'mv-ion-actions-left' }, testBtn, manageBtn),
        primaryAction ? h('div', { className: 'mv-ion-actions-right' }, primaryAction) : null,
      ),
  )
}
