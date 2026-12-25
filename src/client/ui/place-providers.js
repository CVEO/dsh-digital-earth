import { PROVIDER_PRESETS, HTTP_TEMPLATE } from '../../shared/provider-presets.js'
import React from 'react'
import { connectionChanged } from '../scene/connection-changes.js'
import { isChinese } from '../i18n.js'
import { probeTiandituConnection } from '../scene/map-probe.js'
import { createNetwork } from '../scene/network.js'

const h = React.createElement

export const PLACE_TYPES = Object.keys(PROVIDER_PRESETS)
export const PLACE_TYPE_META = PROVIDER_PRESETS

export const placeTypeMeta = (type) => PLACE_TYPE_META[type] ?? PLACE_TYPE_META.photon

/** Entry of the current host config, by provider id. */
export const placeProvider = (config, id) => config?.providers?.find((entry) => entry.id === id) ?? null

/** Label for a provider entry (object) or a bare provider id. */
export function providerLabel(t, entry) {
  const item = typeof entry === 'string' ? { id: entry, type: entry, name: '' } : (entry ?? {})
  const name = typeof item.name === 'string' ? item.name.trim() : ''
  const type = item.type ?? item.id ?? 'photon'
  return name || (PLACE_TYPES.includes(type) ? t(`places.provider.${type}`) : type)
}

const isHttpUrl = (value) => /^https?:\/\/\S+$/i.test(String(value ?? '').trim())

/** One request against the host place route; throws the host's error code. */
export async function placeRequest(url, method, body, signal, onPreview) {
  if (!url) throw new Error('provider')
  const response = await fetch(url, {
    method,
    signal,
    credentials: 'same-origin',
    headers: { 'x-dsh-panel': '1', 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (onPreview && response.headers.get('content-type')?.startsWith('application/x-ndjson')) {
    let pending = ''
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (pending + chunk).split('\n')
      pending = lines.pop()
      for (const line of lines) {
        const data = JSON.parse(line)
        if (data.error) throw new Error(data.error)
        if (!data.preview) return data
        onPreview(data.preview)
      }
    }
    throw new Error('provider')
  }
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || 'provider')
  return data
}

/** Turn a host error code into one sentence that names the provider. */
export function placeErrorMessage(t, code, entry) {
  const name = providerLabel(t, entry)
  if (code === 'denied' && entry?.type === 'tianditu') return t('places.tiandituDenied')
  if (code === 'tiandituBlocked') return t('places.tiandituBlocked')
  const key = {
    key: 'places.keyNeeded',
    denied: 'places.denied',
    rate: 'places.rate',
    rejected: 'places.rejected',
    input: 'places.rejected',
    disabled: 'places.disabled',
    camera: 'places.camera',
    wikidataTimeout: 'places.wikidataTimeout',
    wikidataNetwork: 'places.wikidataNetwork',
    provider: 'places.failed',
  }[code] ?? 'places.failed'
  return t(key, { name })
}

export function PlaceProvidersPanel({ t, url, askConfirm, initialProvider }) {
  const [config, setConfig] = React.useState(null)
  const [loadError, setLoadError] = React.useState('')
  // `editing` is { mode: 'edit' | 'add', builtin }; `form` holds the draft fields.
  const [editing, setEditing] = React.useState(null)
  const [form, setForm] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [status, setStatus] = React.useState(null)
  const language = isChinese() ? 'zh' : 'en'
  const list = config?.providers ?? []
  const [kind, setKind] = React.useState('all')
  const visible = list.filter(entry => kind === 'all' || placeTypeMeta(entry.type).kinds.includes(kind))

  React.useEffect(() => {
    const controller = new AbortController()
    placeRequest(url, 'GET', null, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setConfig(data)
        const selected = placeProvider(data, initialProvider)
        if (selected) startEdit(selected)
      })
      .catch((err) => { if (!controller.signal.aborted) setLoadError(err.message) })
    return () => controller.abort()
  }, [url, initialProvider])

  /** Send the whole list; the host keeps stored keys for entries without a key field. */
  async function commit(nextList, id) {
    setBusy(id ?? 'list')
    setStatus(null)
    try {
      setConfig(await placeRequest(url, 'PUT', { providers: nextList }))
      const changed = list.find(p => p.id === id) || nextList.find(p => p.id === id)
      if (changed && placeTypeMeta(changed.type).kinds.some(k => k !== 'geocode')) connectionChanged(id)
      if (id) setStatus({ kind: 'ok', text: t('settings.places.saved') })
      return true
    } catch (err) {
      setStatus({ kind: 'fail', text: placeErrorMessage(t, err.message, id) })
      return false
    } finally { setBusy('') }
  }

  const toggle = (entry, on) =>
    commit(list.map((item) => (item.id === entry.id ? { ...item, enabled: on } : item)), entry.id)

  function startEdit(entry) {
    setStatus(null)
    setEditing({ mode: 'edit', builtin: entry.builtin === true })
    setForm({ id: entry.id, name: entry.name, type: entry.type, url: entry.url, proxy: entry.proxy || placeTypeMeta(entry.type).proxy || 'direct', template: JSON.stringify(entry.template ?? HTTP_TEMPLATE, null, 2), key: '', clearKey: false })
  }

  function startAdd() {
    const type = ({ terrain: 'map', imagery: 'map', tiles3d: 'ion' })[kind] || 'photon'
    setStatus(null)
    setEditing({ mode: 'add', builtin: false })
    setForm({ id: `place-${Date.now().toString(36)}`, name: '', type, url: placeTypeMeta(type).url, proxy: placeTypeMeta(type).proxy || 'direct', template: JSON.stringify(HTTP_TEMPLATE, null, 2), key: '', clearKey: false })
  }

  function cancelForm() {
    setEditing(null)
    setForm(null)
  }

  async function saveForm() {
    const name = form.name.trim()
    const meta = placeTypeMeta(form.type)
    if (!editing.builtin && !name) { setStatus({ kind: 'fail', text: t('settings.places.customNeedsName') }); return }
    if (!isHttpUrl(form.url)) { setStatus({ kind: 'fail', text: t('settings.places.badUrl') }); return }
    const previous = placeProvider(config, form.id)
    const entry = {
      id: form.id,
      name,
      type: form.type,
      url: form.url.trim(),
      proxy: form.proxy,
      enabled: previous?.enabled ?? true,
    }
    if (form.type === 'http') {
      try { entry.template = JSON.parse(form.template) }
      catch { setStatus({ kind: 'fail', text: t('connections.badTemplate') }); return }
    }
    if ((meta.needsKey || meta.optionalKey) && form.key.trim()) entry.key = form.key.trim()
    else if ((meta.needsKey || meta.optionalKey) && form.clearKey) entry.key = ''
    const exists = list.some((item) => item.id === form.id)
    const nextList = exists
      ? list.map((item) => (item.id === form.id ? { ...item, ...entry } : item))
      : [...list, entry]
    if (await commit(nextList, form.id)) cancelForm()
  }

  async function remove(entry) {
    const accepted = await askConfirm?.({
      title: t('settings.confirmDeleteTitle'),
      message: t('settings.deleteConfirm', { name: providerLabel(t, entry) }),
      confirmLabel: t('btn.delete'),
      cancelLabel: t('btn.cancel'),
      danger: true,
    })
    if (accepted) await commit(list.filter((item) => item.id !== entry.id), entry.id)
  }

  async function runTest(entry) {
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now()
    setBusy(entry.id)
    setStatus({ kind: 'busy', text: t('settings.places.testing') })
    try {
      if (entry.type === 'tianditu' && kind !== 'geocode') {
        await createNetwork({ t }).withNetworkTimeout(probeTiandituConnection(entry, kind), 20000)
        const testKind = kind === 'terrain' ? 'terrain' : 'imagery'
        setStatus({ kind: 'ok', text: t('connections.tileVerified', { kind: t('connections.kind.' + testKind) }) })
        return
      }
      const data = await placeRequest(url, 'POST', { probe: entry.type === 'wikidata' || !placeTypeMeta(entry.type).kinds.includes('geocode'), provider: entry.id, query: isChinese() ? '武汉' : 'Paris', language, singleProvider: true })
      const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started)
      setStatus({ kind: 'ok', text: data.catalogUnavailable ? t('ion.listError') : data.connected ? t('connections.connected', { ms }) : t('settings.places.testOk', { n: data?.results?.length ?? 0, ms }) })
    } catch (err) {
      const code = ({ 401: 'denied', 403: 'denied', 429: 'rate' })[err.statusCode] || err.message
      setStatus({ kind: 'fail', text: t('settings.places.testFail', { reason: placeErrorMessage(t, code, entry) }) })
    } finally { setBusy('') }
  }

  const link = (href, text) => h('a', { className: 'mv-place-link', href, target: '_blank', rel: 'noreferrer' }, text)
  const field = (label, input, hint) =>
    h('div', { className: 'mv-field' },
      h('label', null, label, input),
      hint ? h('small', { className: 'mv-field-hint' }, hint) : null)
  const change = (patch) => setForm((current) => ({ ...current, ...patch }))

  function formView() {
    const meta = placeTypeMeta(form.type)
    const previous = placeProvider(config, form.id)
    const managed = previous?.managed === true
    const keyState = managed
      ? t('settings.places.managed')
      : previous?.configured ? t('settings.places.configured') : t('settings.places.notConfigured')
    return h('div', { className: 'mv-provider-form', key: form.id },
      field(t('settings.places.nameLabel'),
        h('input', {
          type: 'text',
          maxLength: 120,
          value: form.name,
          placeholder: t(`places.provider.${form.type}`),
          onChange: (event) => change({ name: event.target.value }),
        }),
        editing.builtin ? t('settings.places.builtinNameHint') : null),
      field(t('settings.places.typeLabel'),
        h('select', {
          value: form.type,
          disabled: editing.builtin,
          onChange: (event) => {
            const type = event.target.value
            // Switching the adapter resets the URL to that adapter's documented endpoint.
            change({ type, url: placeTypeMeta(type).url, proxy: placeTypeMeta(type).proxy || 'direct', template: JSON.stringify(HTTP_TEMPLATE, null, 2), key: '', clearKey: false })
          },
        }, PLACE_TYPES.filter(type => editing.builtin || type !== 'wikidata').map((type) => h('option', { key: type, value: type }, t(`places.provider.${type}`)))),
        t(`settings.places.note.${form.type}`)),
      field(t('settings.places.urlLabel'),
        h('input', {
          type: 'text',
          maxLength: 400,
          readOnly: editing.builtin,
          spellCheck: false,
          value: form.url,
          placeholder: meta.url,
          onChange: (event) => change({ url: event.target.value }),
        }),
        editing.builtin ? null : t('settings.places.urlHint')),
      field(t('connections.proxy'),
        h('select', { value: ['system', 'direct'].includes(form.proxy) ? form.proxy : 'custom',
          onChange: event => change({ proxy: event.target.value === 'custom' ? '' : event.target.value }) },
          ['direct', 'system', 'custom'].map(value => h('option', { key: value, value }, t(`connections.proxy.${value}`))))),
      !['direct', 'system'].includes(form.proxy) && field(t('connections.proxyUrl'),
        h('input', { type: 'url', value: form.proxy, placeholder: 'http://proxy.example:8080', onChange: event => change({ proxy: event.target.value }) })),
      form.type === 'http' && field(t('connections.template'),
        h('textarea', { rows: 10, value: form.template, spellCheck: false, onChange: event => change({ template: event.target.value }) }),
        t('connections.templateHint')),
      (meta.needsKey || meta.optionalKey) && !managed
        ? h('div', { className: 'mv-field' },
            h('label', { htmlFor: 'mv-connection-secret' }, `${t('settings.places.keyLabel')} · ${keyState}`),
            h('input', {
              id: 'mv-connection-secret', type: 'password',
              autoComplete: 'off',
              maxLength: form.type === 'ion' || meta.optionalKey ? 4096 : 128,
              value: form.key,
              placeholder: previous?.configured ? '••••••••' : t('settings.places.keyLabel'),
              onChange: (event) => change({ key: event.target.value, clearKey: false }),
            }),
            h('div', { className: 'mv-provider-foot' },
              h('small', { className: 'mv-field-hint' }, t('settings.places.keyOptional')),
              form.clearKey ? h('small', { className: 'mv-provider-state danger' }, t('settings.places.keyWillClear')) : null,
              previous?.configured
                ? h('button', { type: 'button', className: 'mv-place-link', onClick: () => change({ key: '', clearKey: true }) }, t('settings.places.clearKey'))
                : null))
        : null,
      h('div', { className: 'mv-provider-foot' },
        meta.help ? link(meta.help, `${t('settings.places.getKey')} ↗`) : null,
        meta.policy ? link(meta.policy, t('places.policy')) : null,
        !editing.builtin && meta.url && form.url.trim() !== meta.url
          ? h('button', { type: 'button', className: 'mv-place-link', onClick: () => change({ url: meta.url }) }, t('settings.places.restoreUrl'))
          : null),
      h('div', { className: 'mv-provider-actions' },
        h('button', { type: 'button', className: 'mv-cta', onClick: cancelForm }, t('btn.cancel')),
        h('button', { type: 'button', className: 'mv-cta primary', disabled: busy === form.id, onClick: () => void saveForm() }, t('btn.save'))))
  }

  function row(entry) {
    const meta = placeTypeMeta(entry.type)
    const on = entry.enabled === true
    const keyState = entry.managed
      ? t('settings.places.managed')
      : entry.configured ? t('settings.places.configured') : entry.needsKey ? t('settings.places.notConfigured') : t('settings.places.noKey')
    const testable = on && (!entry.needsKey || entry.configured)
    const testLabel = entry.type === 'tianditu'
      ? t('settings.places.test') + ' · ' + t('connections.kind.' + (kind === 'all' ? 'imagery' : kind))
      : t('settings.places.test')
    return h('div', { key: entry.id, className: `mv-src mv-provider${on ? ' on' : ''}` },
      h('input', {
        type: 'checkbox',
        role: 'switch',
        className: 'mv-switch',
        checked: on,
        disabled: busy === entry.id,
        'aria-label': t('settings.places.enableLabel', { name: providerLabel(t, entry) }),
        onChange: (event) => void toggle(entry, event.target.checked),
      }),
      h('div', { className: 'meta' },
        h('b', null, providerLabel(t, entry)),
        h('span', { title: entry.url }, entry.url),
        h('span', null, `${meta.kinds.map(kind => t(`connections.kind.${kind}`)).join(' / ')} · ${keyState}`)),
      entry.type === 'wikidata' && h('span', null, t('settings.places.note.wikidata')),
      h('span', { className: 'badge' }, entry.type === 'wikidata' ? t('settings.places.external') : entry.builtin ? t('settings.places.builtin') : t('settings.places.custom')),
      h('button', {
        type: 'button',
        className: 'mv-icon-btn',
        title: testLabel,
        'aria-label': `${testLabel} · ${providerLabel(t, entry)}`,
        disabled: !testable || busy === entry.id,
        onClick: () => void runTest(entry),
      }, '⟳'),
      h('button', {
        type: 'button',
        className: 'mv-icon-btn',
        title: t('settings.places.edit'),
        'aria-label': `${t('settings.places.edit')} · ${providerLabel(t, entry)}`,
        onClick: () => startEdit(entry),
      }, '✎'),
      entry.builtin
        ? null
        : h('button', {
            type: 'button',
            className: 'mv-icon-btn',
            title: t('settings.places.delete'),
            'aria-label': `${t('settings.places.delete')} · ${providerLabel(t, entry)}`,
            onClick: () => void remove(entry),
          }, '✕'))
  }

  if (!config) {
    return h('div', null, h('p', { className: 'mv-note' }, loadError ? placeErrorMessage(t, loadError, 'photon') : t('toast.loadingData')))
  }
  const statusLine = status
    ? h('p', { className: `mv-provider-state${status.kind === 'fail' ? ' danger' : ''}`, role: 'status' }, status.text)
    : null
  return h('div', { className: 'mv-providers' },
    h('p', { className: 'mv-note' }, t('settings.places.hint')),
    h('div', { className: 'mv-provider-actions', role: 'group', 'aria-label': t('connections.filter') },
      ['all', 'geocode', 'imagery', 'terrain', 'tiles3d'].map(value => h('button', {
        key: value, type: 'button', className: 'mv-cta' + (kind === value ? ' primary' : ''), 'aria-pressed': kind === value,
        onClick: () => { cancelForm(); setKind(value) },
      }, t(`connections.kind.${value}`)))),
    visible.length > 0 && kind === 'all'
      ? h(
          React.Fragment,
          null,
          visible.some((entry) => placeTypeMeta(entry.type).kinds.includes('geocode'))
            ? h('p', { className: 'mv-provider-group-title' }, t('settings.places.groupGeocode'))
            : null,
          ...visible
            .filter((entry) => placeTypeMeta(entry.type).kinds.includes('geocode'))
            .map((entry) => (editing?.mode === 'edit' && form && entry.id === form.id ? formView() : row(entry))),
          visible.some((entry) => !placeTypeMeta(entry.type).kinds.includes('geocode'))
            ? h('p', { className: 'mv-provider-group-title' }, t('settings.places.groupAssets'))
            : null,
          ...visible
            .filter((entry) => !placeTypeMeta(entry.type).kinds.includes('geocode'))
            .map((entry) => (editing?.mode === 'edit' && form && entry.id === form.id ? formView() : row(entry))),
        )
      : visible.map((entry) => (editing?.mode === 'edit' && form && entry.id === form.id ? formView() : row(entry))),
    editing?.mode === 'add' && form
      ? formView()
      : h('button', { type: 'button', className: 'mv-cta mv-providers-add', onClick: startAdd, disabled: busy !== '' }, `+ ${t('settings.places.add')}`),
    statusLine,

    h('p', { className: 'mv-note mv-disclaimer' }, t('settings.places.thirdParty')))
}
