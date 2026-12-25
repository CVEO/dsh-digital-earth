import React from 'react'
import { placeRequest } from './place-providers.js'

const h = React.createElement
const newModel = { name: '', baseUrl: '', model: '', apiKey: '' }

function PlaceModelForm({ t, model, busy, onSave, onCancel }) {
  const [draft, setDraft] = React.useState(model ?? newModel)
  const change = (value, next) => setDraft(current => ({ ...current, [value]: next }))
  const field = (label, value, type, props) => h('label', { className: 'mv-field' }, label,
    h('input', { name: value, type, value: draft[value], disabled: busy,
      onChange: event => change(value, event.target.value), ...props }))

  return h('form', { className: 'mv-provider-form', onSubmit: event => { event.preventDefault(); if (!busy) void onSave(draft) } },
    field(t('places.externalName'), 'name', 'text', { required: true, maxLength: 100 }),
    field(t('places.externalUrl'), 'baseUrl', 'url', { required: true, maxLength: 512, placeholder: 'https://example.com/v1' }),
    field(t('places.externalId'), 'model', 'text', { required: true, maxLength: 200 }),
    field(t('places.externalKey'), 'apiKey', 'password', { autoComplete: 'new-password', maxLength: 1024,
      placeholder: draft.hasKey ? t('places.externalStoredKey') : undefined }),
    draft.hasKey && h('label', { className: 'mv-place-actions' }, h('input', { type: 'checkbox',
      checked: Boolean(draft.clearKey), disabled: busy, onChange: event => change('clearKey', event.target.checked) }), t('places.externalClearKey')),
    h('div', { className: 'mv-provider-actions' },
      h('button', { type: 'button', className: 'mv-cta', disabled: busy, onClick: onCancel }, t('btn.cancel')),
      h('button', { type: 'submit', className: 'mv-cta primary', disabled: busy }, t('places.externalSave'))))
}

export function PlaceQuickModelAdd({ t, disabled, onSave, children }) {
  const [open, setOpen] = React.useState(false)
  const [error, setError] = React.useState(false)

  async function save(model) {
    setError(false)
    try {
      await onSave(model)
      setOpen(false)
    } catch { setError(true) }
  }

  return h(React.Fragment, null,
    h('div', { className: 'mv-place-model-row' }, children,
      !open && h('button', { type: 'button', className: 'mv-place-link', disabled, onClick: () => setOpen(true) }, t('places.externalAdd'))),
    open && h(React.Fragment, null,
    h('p', { className: 'mv-note' }, t('places.externalInlineHelp')),
    h(PlaceModelForm, { t, busy: disabled, onSave: save, onCancel: () => { setError(false); setOpen(false) } }),
    error && h('p', { role: 'status' }, t('places.externalFailed'))))
}

function probeLabel(t, result) {
  const time = { ms: result.elapsedMs }
  return { ok: () => t('places.externalProbeOk', time), slow: () => t('places.externalProbeSlow', time),
    timeout: () => t('places.externalProbeTimeout'), credentials: () => t('places.externalProbeCredentials'),
    missing: () => t('places.externalProbeMissing'), rate: () => t('places.externalProbeRate'),
    format: () => t('places.externalProbeFormat') }[result.status]?.() ?? t('places.externalProbeFailed')
}

export function PlaceExternalModels({ t, url, askConfirm }) {
  const [models, setModels] = React.useState(null)
  const [draft, setDraft] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(false)
  const [probes, setProbes] = React.useState({})

  async function load() {
    if (models !== null || busy || !url) return
    setBusy(true)
    setError(false)
    try { setModels((await placeRequest(`${url}${url.includes('?') ? '&' : '?'}externalModels=1`, 'GET')).models) }
    catch { setError(true) }
    finally { setBusy(false) }
  }

  async function submit(body) {
    setBusy(true)
    setError(false)
    try {
      setModels((await placeRequest(url, 'POST', body)).models)
      setDraft(null)
      setProbes({})
    } catch { setError(true) }
    finally { setBusy(false) }
  }

  async function probe(model) {
    setBusy(true)
    const result = await placeRequest(url, 'POST', { mode: 'probeExternalPlaceModel', id: model.id }).catch(() => ({ status: 'failed' }))
    setProbes(current => ({ ...current, [model.id]: result }))
    setBusy(false)
  }

  async function remove(model) {
    if (await askConfirm?.({ title: t('settings.confirmDeleteTitle'),
      message: t('places.externalRemoveConfirm', { name: model.name }), confirmLabel: t('btn.delete') })) {
      await submit({ mode: 'removeExternalPlaceModel', id: model.id })
    }
  }

  return h('details', { onToggle: event => { if (event.currentTarget.open) void load() } },
    h('summary', null, t('places.externalModels')),
    h('p', null, t('places.externalModelsHelp')),
    models?.map(model => h('div', { className: 'mv-place-actions', key: model.id }, h('strong', null, model.name), h('span', null, model.model),
      h('button', { type: 'button', className: 'mv-place-link', disabled: busy, onClick: () => void probe(model) }, t('places.externalProbe')),
      h('button', { type: 'button', className: 'mv-place-link', disabled: busy, onClick: () => setDraft({ ...model, apiKey: '' }) }, t('places.externalEdit')),
      h('button', { type: 'button', className: 'mv-place-link', disabled: busy, onClick: () => void remove(model) }, t('btn.delete')),
      probes[model.id] && h('span', { role: 'status', className: 'mv-place-details' }, probeLabel(t, probes[model.id])))),
    !draft && h('button', { type: 'button', className: 'mv-cta', disabled: busy || models === null,
      onClick: () => setDraft({ ...newModel }) }, t('places.externalAdd')),
    draft && h(PlaceModelForm, { key: draft.id ?? 'new', t, model: draft, busy, onCancel: () => setDraft(null),
      onSave: model => submit({ mode: 'saveExternalPlaceModel', model }) }),
    error && h('p', { role: 'status' }, t('places.externalFailed')),
    error && models === null && h('button', { type: 'button', className: 'mv-cta', onClick: () => void load() }, t('places.externalRetry')))
}
