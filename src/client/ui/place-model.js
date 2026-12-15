import React from 'react'
import { PlaceQuickModelAdd } from './place-external-models.js'
import { placeRequest } from './place-providers.js'

const h = React.createElement
const optionKey = (provider, model) => JSON.stringify([provider, model])
const followDSH = optionKey('dsh-default', 'auto')

export function usePlaceModel(url, enabled) {
  const [data, setData] = React.useState(null)
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState('')
  const [revision, setRevision] = React.useState(0)

  React.useEffect(() => {
    if (!enabled || !url) return
    const controller = new AbortController()
    const directoryUrl = `${url}${url.includes('?') ? '&' : '?'}models=1`
    placeRequest(directoryUrl, 'GET', null, controller.signal).then(result => {
      if (!controller.signal.aborted) { setData(result); setError(current => current === 'save' ? current : '') }
    }).catch(() => { if (!controller.signal.aborted) setError('load') })
    return () => controller.abort()
  }, [url, enabled, revision])

  async function persistSelection(selection) {
    const result = await placeRequest(url, 'POST', { mode: 'setAiModel', selection })
    setData(current => ({ groups: [], ...current, selected: result.selected }))
  }

  async function choose(selection) {
    if (saving) return
    setSaving(true)
    setError('')
    try { await persistSelection(selection) }
    catch { setError('save') }
    finally { setSaving(false) }
  }

  async function add(draft) {
    setSaving(true)
    setError('')
    try {
      const { selection } = await placeRequest(url, 'POST', { mode: 'saveExternalPlaceModel', model: draft })
      if (selection) await persistSelection(selection).catch(() => setError('save'))
      setRevision(n => n + 1)
    } finally { setSaving(false) }
  }

  return { data, saving, error, choose, add }
}

function PlaceModelPicker({ t, model, busy }) {
  const { data, saving, error, choose } = model
  const groups = data?.groups ?? []
  const selected = data?.selected
  const value = selected ? optionKey(selected.provider, selected.model) : ''
  const available = selected && groups.some(group => group.id === selected.provider && group.models.some(item => item.id === selected.model))
  const empty = error === 'load' ? t('places.aiModelsFailed') : data ? t('places.aiModelsEmpty') : t('places.aiModelsLoading')

  return h(React.Fragment, null,
    h('label', { className: 'mv-place-control' }, t('places.aiModel'), h('select', {
      value, disabled: busy || saving || !data, onChange: event => {
        const [provider, model] = JSON.parse(event.target.value)
        void choose({ provider, model })
      },
    }, !value && h('option', { value: '', disabled: true }, empty),
    h('option', { value: followDSH }, t('places.followDshModel')),
    value && value !== followDSH && !available && h('option', { value, disabled: true }, selected.model),
    groups.map(group => h('optgroup', { key: group.id, label: group.name }, group.models.map(item => {
      const key = optionKey(group.id, item.id)
      return h('option', { key, value: key }, item.name)
    }))))),
    error === 'save' && h('span', { role: 'status', className: 'mv-places-status' }, t('places.aiModelSaveFailed')))
}

export function PlaceModelControls({ t, enabled, onChange, model, busy }) {
  const disabled = busy || model.saving
  return h('div', { className: 'mv-place-ai' },
    h('label', { className: 'mv-place-actions', title: t('places.aiHelp') },
      h('input', { className: 'mv-switch', type: 'checkbox', role: 'switch', checked: enabled, disabled, onChange }),
      t('places.aiToggle')),
    enabled && h(React.Fragment, null, h(PlaceModelPicker, { t, model, busy }),
      h(PlaceQuickModelAdd, { t, disabled, onSave: model.add })))
}

export function PlaceAiDetails({ t, ai, source }) {
  const model = ai.modelName || t('places.aiModel')
  if (ai.status === 'fallback') {
    const messages = { reasoning: t('places.aiFallback.reasoning', { model }), timeout: t('places.aiFallback.timeout', { model }), unavailable: t('places.aiFallback.unavailable'),
      format: t('places.aiFallback.format', { model }), failed: t('places.aiFallback.failed', { model }) }
    return h('details', { className: 'mv-place-details' }, h('summary', null, t('places.aiTrace')),
      h('div', null, messages[ai.reason] || messages.failed))
  }
  const impact = ai.added ? t('places.aiAdded', { n: ai.added }) : t('places.aiNoAddition')
  return h('details', { className: 'mv-place-details' },
    h('summary', null, `${t('places.aiTrace')} · ${model} · ${impact}${ai.topChanged ? ` · ${t('places.aiChangedFirst')}` : ''}`),
    h('div', null, ai.status === 'cached' ? t('places.aiCached') : t('places.aiElapsed', { ms: ai.elapsedMs ?? 0 })),
    ai.suggestions?.length > 0 && h('div', null, t('places.aiTerms', { terms: ai.suggestions.join('、') })),
    ai.regionHint && h('div', null, t('places.aiRegion', { region: [ai.regionHint.city, ai.regionHint.region, ai.regionHint.countryCode].filter(Boolean).join(' · ') })),
    ai.queried?.length ? h('div', null, t('places.aiVerifiedBy', { source }),
      h('ul', null, ai.queried.map(({ query, returned }) => h('li', { key: query },
        `${query} · ${returned === null ? t('places.aiMapFailed') : t('places.aiMapReturned', { n: returned })}`)))) :
      h('div', null, t('places.aiNoExtraQuery')))
}
