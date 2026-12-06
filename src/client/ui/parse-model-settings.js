import React from 'react'

const h = React.createElement
const modeLabels = { 'dsh-default': 'parse.mode.dsh-default', 'dsh-model': 'parse.mode.dsh-model', 'openai-compat': 'parse.mode.openai-compat' }
const PRESETS = {
  ollama: { baseUrl: 'http://127.0.0.1:11434/v1', coordSpace: 'thousand', concurrency: 2 },
  llamacpp: { baseUrl: 'http://127.0.0.1:8080/v1', coordSpace: 'thousand', concurrency: 2 },
  vllm: { baseUrl: 'http://127.0.0.1:8000/v1', coordSpace: 'thousand', concurrency: 2 },
}

async function requestConfig(url, session, signal, config) {
  const headers = { 'x-dsh-panel': 'vision-config' }
  if (session) headers['x-dsh-session'] = session
  if (config) headers['content-type'] = 'application/json'
  const response = await fetch(url, {
    method: config ? 'PUT' : 'GET',
    headers,
    credentials: 'same-origin',
    signal,
    ...(config ? { body: JSON.stringify(config) } : {}),
  })
  if (!response.ok) throw Error('vision_config')
  const result = await response.json()
  if (!result.ok || !result.config) throw Error('vision_config')
  return result
}

async function requestOnnx(modelsUrl, method = 'GET', body = null, signal = null) {
  const headers = { 'x-dsh-panel': 'vision-config' }
  if (body) headers['content-type'] = 'application/json'
  const response = await fetch(modelsUrl, {
    method,
    headers,
    credentials: 'same-origin',
    signal,
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok && !result?.model) throw Error(result?.error || 'vision_models')
  return result
}

function detectPreset(baseUrl) {
  const clean = String(baseUrl || '').replace(/\/+$/, '')
  for (const [id, spec] of Object.entries(PRESETS)) {
    if (clean === spec.baseUrl) return id
  }
  return 'custom'
}

export function ParseModelSettings({ t, url, modelsUrl, sessionId, busy, actions }) {
  const [saved, setSaved] = React.useState(null)
  const [draft, setDraft] = React.useState(null)
  const [directory, setDirectory] = React.useState(null)
  const [onnx, setOnnx] = React.useState(null)
  const [onnxBusy, setOnnxBusy] = React.useState(false)
  const [onnxError, setOnnxError] = React.useState('')
  const [localDirOpen, setLocalDirOpen] = React.useState(false)
  const [localDir, setLocalDir] = React.useState('')
  const [error, setError] = React.useState(false)
  const [writing, setWriting] = React.useState(false)
  const [reload, setReload] = React.useState(0)
  const controller = React.useRef(null)

  React.useEffect(() => {
    const gate = new AbortController()
    controller.current = gate
    setSaved(null); setDraft(null); setDirectory(null); setError(false)
    const reqs = [requestConfig(url, sessionId, gate.signal)]
    if (modelsUrl) reqs.push(requestOnnx(modelsUrl, 'GET', null, gate.signal).catch(() => null))
    Promise.all(reqs).then(([result, modelRes]) => {
      if (gate.signal.aborted) return
      setSaved(result)
      setDraft(result.config)
      const nextOnnx = modelRes?.model ?? null
      if (nextOnnx) setOnnx(nextOnnx)
      actions?.onVisionConfigSync?.({ config: result.config, probe: result.probe, model: nextOnnx })
    }).catch(() => { if (!gate.signal.aborted) setError(true) })
    return () => gate.abort()
  }, [url, modelsUrl, sessionId, reload])

  const mode = draft?.mode
  React.useEffect(() => {
    if (mode !== 'dsh-model' || directory !== null) return
    const gate = new AbortController()
    fetch(url, { credentials: 'same-origin', headers: { 'x-dsh-panel': 'vision-model-directory' }, signal: gate.signal })
      .then(async response => {
        if (!response.ok) throw Error('model_directory')
        const result = await response.json()
        if (!gate.signal.aborted) setDirectory(result.directory ?? [])
      }).catch(() => { if (!gate.signal.aborted) setDirectory([]) })
    return () => gate.abort()
  }, [mode, directory, url])

  const status = error ? h('div', { role: 'alert', className: 'mv-parse-invalid' }, [
    t('parse.modelConfigError'), ' ',
    h('button', {
      key: 'retry', type: 'button', className: 'mv-parse-mini-btn',
      onClick: () => setReload(n => n + 1), disabled: busy || writing,
    }, t('parse.retry')),
  ]) : null
  if (!draft) return status || h('span', { role: 'status', className: 'mv-parse-note' }, t('parse.loadingModels'))

  const dsh = draft.dshModel
  const api = draft.openaiCompat
  const refiner = draft.refiner ?? { mode: 'off', modelId: 'tinysam-v1', provider: 'auto' }
  const update = (key, value) => setDraft(old => ({ ...old, [key]: value }))
  const field = (label, inputEl) => h('label', { key: label, className: 'mv-parse-model-field' }, [
    h('span', { key: 'label' }, t(label)),
    React.cloneElement(inputEl, { 'aria-label': t(label) }),
  ])
  const select = (value, onChange, opts) => h('select', {
    key: 'input', className: 'mv-parse-select', value, onChange: e => onChange(e.target.value),
  }, opts)
  const option = (id, label) => h('option', { key: id, value: id }, label)
  const input = (value, onChange, type = 'text', placeholder) => h('input', {
    key: 'input', className: 'mv-parse-inline-input', value: value ?? '', type, placeholder,
    autoComplete: 'off', spellCheck: false, onChange: e => onChange(e.target.value),
  })

  const ds = draft.mode === 'dsh-model'
  const external = draft.mode === 'openai-compat'
  const active = saved.probe?.model || saved.config[saved.config.mode === 'openai-compat' ? 'openaiCompat' : 'dshModel']?.model
  const activeLabel = saved.config.mode === 'openai-compat' && active
    ? `${t('parse.mode.openai-compat')} · ${active}`
    : (active || t('parse.mode.dsh-default'))

  const fields = [
    h('legend', { key: 'legend' }, t('parse.modelTitle')),
    h('label', { key: 'sharing', className: 'mv-parse-scale' },
      h('input', { type: 'checkbox', checked: draft.allowImageSharing !== false, onChange: e => update('allowImageSharing', e.target.checked) }),
      t('parse.allowImageSharing')),
    field('parse.modelSource', select(draft.mode, v => update('mode', v), Object.entries(modeLabels).map(([id, key]) => option(id, t(key))))),
  ]

  if (ds) {
    const groupsAvailable = directory ?? []
    const models = groupsAvailable.find(group => group.id === dsh.provider)?.models ?? []
    const setProvider = provider => update('dshModel', { provider, model: groupsAvailable.find(g => g.id === provider)?.models[0]?.id || '' })
    if (directory === null) {
      fields.push(h('span', { key: 'catalog-loading', role: 'status', className: 'mv-parse-note' }, t('parse.loadingModels')))
    } else if (directory.length) {
      const groups = directory.map(g => option(g.id, g.name || g.id))
      if (!directory.some(g => g.id === dsh.provider)) groups.unshift(option(dsh.provider, dsh.provider || t('parse.chooseProvider')))
      fields.push(field('parse.modelProvider', select(dsh.provider, setProvider, groups)))
    } else fields.push(field('parse.modelProvider', input(dsh.provider, setProvider)))
    const setModel = model => update('dshModel', { ...dsh, model })
    if (directory !== null && models.length) {
      const options = models.map(m => option(m.id, m.name || m.id))
      if (!models.some(m => m.id === dsh.model)) options.unshift(option(dsh.model, dsh.model || t('parse.chooseModel')))
      fields.push(field('parse.modelId', select(dsh.model, setModel, options)))
    } else if (directory !== null) fields.push(field('parse.modelId', input(dsh.model, setModel)))
  }

  if (external) {
    const setApi = (key, value) => update('openaiCompat', { ...api, [key]: value })
    const presetId = detectPreset(api.baseUrl)
    const applyPreset = (id) => {
      const spec = PRESETS[id]
      if (!spec) return
      update('openaiCompat', { ...api, ...spec })
    }
    fields.push(
      field('parse.localPreset', select(presetId, applyPreset, [
        option('custom', t('parse.presetCustom')),
        option('ollama', t('parse.presetOllama')),
        option('llamacpp', t('parse.presetLlamaCpp')),
        option('vllm', t('parse.presetVllm')),
      ])),
      field('parse.apiUrl', input(api.baseUrl, v => setApi('baseUrl', v), 'url', 'http://127.0.0.1:11434/v1')),
      field('parse.modelId', input(api.model, v => setApi('model', v), 'text', 'qwen3.5:4b / qwen3-vl:8b')),
      field('parse.apiKey', input(api.apiKey, v => setApi('apiKey', v), 'password',
        api.hasApiKey && api.baseUrl === saved.config.openaiCompat.baseUrl ? t('parse.keyKept') : t('parse.keyOptional'))),
    )
    const detected = Array.isArray(saved.probe?.availableModels) ? saved.probe.availableModels : []
    if (detected.length > 0) {
      fields.push(h('div', { key: 'detected', className: 'mv-parse-model-chips' }, [
        h('span', { key: 'lbl', className: 'mv-parse-note' }, t('parse.detectedModels')),
        ...detected.slice(0, 8).map((id) => h('button', {
          key: id, type: 'button',
          className: `mv-parse-chip${api.model === id ? ' on' : ''}`,
          onClick: () => setApi('model', id),
        }, id)),
      ]))
    }
    fields.push(h('details', { key: 'adv', className: 'mv-parse-advanced' }, [
      h('summary', { key: 'sum' }, t('parse.modelAdvanced')),
      h('div', { key: 'body', className: 'mv-parse-advanced-body' }, [
        field('parse.coordSpace', select(api.coordSpace || 'auto', v => setApi('coordSpace', v), [
          option('auto', 'auto'), option('thousand', '0..1000'), option('unit', '0..1'), option('percent', '0..100'), option('pixel', 'pixel'),
        ])),
        field('parse.maxTokens', input(String(api.maxTokens ?? 4096), v => setApi('maxTokens', Number(v) || 4096), 'number')),
        field('parse.concurrency', select(String(api.concurrency ?? 2), v => setApi('concurrency', Number(v)), [
          option('1', '1'), option('2', '2'), option('3', '3'), option('4', '4'), option('6', '6'),
        ])),
      ]),
    ]))
  }

  async function save(nextDraft = draft) {
    const gate = controller.current
    if (!gate || gate.signal.aborted || busy || writing) return
    setWriting(true); setError(false); actions?.setModelSaving?.(true)
    try {
      const result = await requestConfig(url, sessionId, gate.signal, nextDraft)
      if (!gate.signal.aborted) {
        setSaved(result)
        setDraft(result.config)
        actions?.onVisionConfigSync?.({ config: result.config, probe: result.probe, model: onnx })
      }
    } catch { if (!gate.signal.aborted) setError(true) }
    finally { if (!gate.signal.aborted) setWriting(false); actions?.setModelSaving?.(false) }
  }

  async function installOnnx(body) {
    if (!modelsUrl || onnxBusy || busy || writing) return
    setOnnxBusy(true); setOnnxError('')
    try {
      const res = await requestOnnx(modelsUrl, 'POST', body)
      if (!res?.ok || !res?.model) throw Error(res?.error || 'install_failed')
      setOnnx(res.model)
      setLocalDirOpen(false)
      if (res.model.ready) {
        const nextDraft = { ...draft, refiner: { ...refiner, mode: 'onnx-sam' } }
        setDraft(nextDraft)
        const cfgRes = await requestConfig(url, sessionId, controller.current?.signal, nextDraft)
        setSaved(cfgRes); setDraft(cfgRes.config)
        actions?.onVisionConfigSync?.({ config: cfgRes.config, probe: cfgRes.probe, model: res.model })
      }
    } catch (err) {
      setOnnxError(err?.message || 'ONNX install failed')
    } finally {
      setOnnxBusy(false)
    }
  }

  async function removeOnnx() {
    if (!modelsUrl || onnxBusy || busy || writing) return
    setOnnxBusy(true); setOnnxError('')
    try {
      const res = await requestOnnx(modelsUrl, 'DELETE')
      const nextModel = res?.model ?? null
      setOnnx(nextModel)
      const nextDraft = { ...draft, refiner: { ...refiner, mode: 'off' } }
      setDraft(nextDraft)
      const cfgRes = await requestConfig(url, sessionId, controller.current?.signal, nextDraft)
      setSaved(cfgRes); setDraft(cfgRes.config)
      actions?.onVisionConfigSync?.({ config: cfgRes.config, probe: cfgRes.probe, model: nextModel })
    } catch (err) {
      setOnnxError(err?.message || 'ONNX remove failed')
    } finally {
      setOnnxBusy(false)
    }
  }

  const valid = ds ? dsh.provider.trim() && dsh.model.trim() : !external || (/^https?:\/\//i.test(api.baseUrl) && api.model.trim())
  const probeMsg = saved.probe?.code === 'model_not_visual'
    ? t('parse.err.model_not_visual')
    : saved.probe?.ok === false
      ? (saved.probe?.code === 'image_sharing_disabled' ? t('parse.sharingDisabled') : saved.probe?.diagnostic?.detail || t('parse.modelUnavailable'))
      : saved.probe?.modelListed === false
        ? `${t('parse.modelNotListed')} (${activeLabel})`
        : t('parse.activeModel', { name: activeLabel })

  fields.push(h('div', { key: 'save', className: 'mv-parse-model-apply' }, [
    h('button', {
      key: 'apply', type: 'button', className: 'mv-parse-mini-btn', 'data-model-apply': '1',
      disabled: !valid || JSON.stringify(saved.config) === JSON.stringify(draft), onClick: () => save(),
    }, t('parse.applyModel')),
    h('span', { key: 'current', className: 'mv-parse-note', role: 'status' }, probeMsg),
  ]), status)

  if (modelsUrl) {
    const ready = onnx?.ready === true
    const mb = ready ? (Number(onnx.totalBytes || 0) / (1024 * 1024)).toFixed(1) : '0'
    fields.push(h('div', { key: 'onnx', className: 'mv-parse-onnx' }, [
      h('span', { key: 'title', className: 'mv-parse-sec-label' }, t('parse.onnxTitle')),
      h('span', { key: 'status', className: 'mv-parse-note', role: 'status' },
        onnxBusy ? t('parse.onnxInstalling') : ready ? t('parse.onnxReady', { mb }) : t('parse.onnxMissing')),
      ready ? h('label', { key: 'enable', className: 'mv-parse-scale' }, [
        h('input', {
          key: 'chk', type: 'checkbox', checked: refiner.mode === 'onnx-sam', disabled: busy || writing || onnxBusy,
          onChange: (e) => {
            const nextDraft = { ...draft, refiner: { ...refiner, mode: e.target.checked ? 'onnx-sam' : 'off' } }
            setDraft(nextDraft)
            void save(nextDraft)
          },
        }),
        t('parse.onnxEnable'),
      ]) : null,
      ready ? field('parse.onnxProvider', select(refiner.provider || 'auto',
        (v) => {
          const nextDraft = { ...draft, refiner: { ...refiner, provider: v } }
          setDraft(nextDraft)
          void save(nextDraft)
        },
        [option('auto', 'Auto (WebGPU / WASM)'), option('webgpu', 'WebGPU'), option('wasm', 'WASM CPU')])) : null,
      h('div', { key: 'btns', className: 'mv-parse-model-apply' }, [
        !ready ? h('button', {
          key: 'dl', type: 'button', className: 'mv-parse-mini-btn accent', 'data-onnx-action': 'download',
          disabled: busy || writing || onnxBusy, onClick: () => installOnnx({}),
        }, t('parse.onnxDownload')) : null,
        h('button', {
          key: 'imp', type: 'button', className: 'mv-parse-mini-btn', 'data-onnx-action': 'toggle-import',
          disabled: busy || writing || onnxBusy, onClick: () => setLocalDirOpen(v => !v),
        }, t('parse.onnxImportLocal')),
        ready ? h('button', {
          key: 'rm', type: 'button', className: 'mv-parse-mini-btn danger', 'data-onnx-action': 'remove',
          disabled: busy || writing || onnxBusy, onClick: removeOnnx,
        }, t('parse.onnxRemove')) : null,
      ]),
      localDirOpen ? h('div', { key: 'imp-box', className: 'mv-parse-model-apply' }, [
        h('input', {
          key: 'dir', type: 'text', className: 'mv-parse-inline-input', value: localDir,
          placeholder: t('parse.onnxImportPlaceholder'), 'aria-label': t('parse.onnxImportPlaceholder'),
          onChange: (e) => setLocalDir(e.target.value),
        }),
        h('button', {
          key: 'go', type: 'button', className: 'mv-parse-mini-btn accent', 'data-onnx-action': 'import-go',
          disabled: !localDir.trim() || onnxBusy, onClick: () => installOnnx({ localDir: localDir.trim() }),
        }, t('parse.onnxImportGo')),
      ]) : null,
      onnxError ? h('span', { key: 'oerr', role: 'alert', className: 'mv-parse-invalid' }, onnxError) : null,
    ]))
  }

  return h('fieldset', { className: 'mv-parse-model', disabled: busy || writing }, fields)
}
