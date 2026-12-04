import React from 'react'
import { isChinese } from '../i18n.js'
import { placeErrorMessage, placeProvider, placeRequest, placeTypeMeta, providerLabel } from './place-providers.js'
import { canLocate, mergePlacePage, placeDetail, placeKey, placeScope } from './place-results.js'

const h = React.createElement
const pref = 'dsh-digital-earth.place-provider'
const permits = entry => !(entry.needsKey ?? placeTypeMeta(entry.type).needsKey) || entry.configured

function preferred() {
  try { return localStorage.getItem(pref) || '' } catch { return '' }
}

export function PlaceSearchPanel({ t, url, onFly, onConfigure, getSelection, onPickScope, onSelectionChange, placeFocus, settingsOpen, visible = true }) {
  const [config, setConfig] = React.useState(null)
  const [provider, setProvider] = React.useState(preferred)
  const [query, setQuery] = React.useState('')
  const [mode, setMode] = React.useState('text')
  const [region, setRegion] = React.useState(null)
  const [page, setPage] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [access, setAccess] = React.useState('')
  const [editing, setEditing] = React.useState(false)
  const [composing, setComposing] = React.useState(false)
  const [tips, setTips] = React.useState([])
  const [tipsDenied, setTipsDenied] = React.useState(false)
  const [focused, setFocused] = React.useState(-1)
  const [, selectionChanged] = React.useState(0)
  const listId = React.useId()
  const input = React.useRef(null)
  const active = React.useRef(null)
  const pendingTips = React.useRef(null)
  const choiceSequence = React.useRef(0)
  const pickCleanup = React.useRef(null)
  React.useEffect(()=>{
    if (!placeFocus) return
    reset()
    setRegion(null)
    setMode('around')
    setQuery('')
    input.current?.focus()
  },[placeFocus])
  const enabled = (config?.providers ?? []).filter(entry => entry.enabled && placeTypeMeta(entry.type).kinds.includes('geocode'))
  const usable = enabled.some(entry => entry.id === provider) ? provider : enabled[0]?.id
  const entry = placeProvider(config, usable)
  const meta = placeTypeMeta(entry?.type)
  const needsSetup = Boolean(entry && (!permits(entry) || access))
  const other = enabled.find(item => item.id !== usable && permits(item))
  const scopes = entry?.scopes ?? []
  const modes = ['text', ...['address', 'around', 'polygon', 'district'].filter(id => scopes.includes(id))]
  const selectedMode = modes.includes(mode) ? mode : 'text'
  const scope = placeScope(selectedMode, getSelection?.(selectedMode))
  const visibleTips = editing && !composing && tips.length > 0
  const hasTips = scopes.includes('tips') && selectedMode === 'text' && !tipsDenied
  const ready = Boolean(usable && !needsSetup && scope !== null && query.trim())
  const language = isChinese() ? 'zh' : 'en'

  function hideTips() {
    pendingTips.current?.abort()
    setTips([])
    setFocused(-1)
    setEditing(false)
  }
  function reset() {
    active.current?.abort()
    hideTips()
    setPage(null)
    setBusy(false)
    setError('')
  }

  React.useEffect(() => () => active.current?.abort(), [])
  React.useEffect(() => onSelectionChange?.(event => {
    if (selectedMode !== 'around' && selectedMode !== 'polygon') return
    selectionChanged(n => n + 1)
    if (event?.type === 'commit' || event?.type === 'clear') reset()
  }), [onSelectionChange, selectedMode])
  React.useEffect(() => () => {
    pickCleanup.current?.()
    pickCleanup.current = null
  }, [usable, selectedMode, settingsOpen, visible])
  React.useEffect(() => {
    if (settingsOpen) { reset(); return }
    const controller = new AbortController()
    const revision = choiceSequence.current
    placeRequest(url, 'GET', null, controller.signal).then(data => {
      if (controller.signal.aborted || revision !== choiceSequence.current) return
      setConfig(data)
      setProvider(data.selected || data.provider || '')
      setAccess('')
      setTipsDenied(false)
      setError('')
    }).catch(() => { if (!controller.signal.aborted) setError('provider') })
    return () => controller.abort()
  }, [url, settingsOpen])

  React.useEffect(() => {
    if (!visible || !editing || composing || !hasTips || needsSetup || settingsOpen || query.trim().length < 2) return
    const controller = new AbortController()
    pendingTips.current = controller
    const timer = setTimeout(async () => {
      try {
        const data = await placeRequest(url, 'POST', { provider: usable, query: query.trim(), region: region?.code, scope: { mode: 'tips' } }, controller.signal)
        if (!controller.signal.aborted) setTips(Array.isArray(data.results) ? data.results : [])
      } catch (err) {
        if (!controller.signal.aborted) {
          if (err.message === 'key') setAccess('key')
          if (err.message === 'denied') setTipsDenied(true)
        }
      }
    }, 350)
    return () => { clearTimeout(timer); controller.abort() }
  }, [url, visible, editing, composing, hasTips, needsSetup, settingsOpen, query, usable, region])

  React.useEffect(() => {
    if (visibleTips && focused >= 0) document.getElementById(listId + '-' + focused)?.scrollIntoView({ block: 'nearest' })
  }, [focused, visibleTips, listId])

  function chooseProvider(id) {
    reset()
    setProvider(id)
    setTipsDenied(false)
    setMode('text')
    setRegion(null)
    setAccess('')
    try { localStorage.setItem(pref, id) } catch { /* private mode */ }
    const revision = ++choiceSequence.current
    void placeRequest(url, 'PUT', { selected: id }).then(data => {
      if (revision === choiceSequence.current) setConfig(data)
    }).catch(() => {})
  }

  function type(value) {
    reset()
    setQuery(value)
    setEditing(true)
  }

  function locate(row) {
    if (!canLocate(row)) { setError('coordinates'); return }
    setError(onFly?.(row) ? '' : 'camera')
  }

  async function run(request, { append = false, exact = false } = {}) {
    active.current?.abort()
    hideTips()
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError('')
    if (!append && !exact) setPage(null)
    try {
      const data = await placeRequest(url, 'POST', request, controller.signal)
      if (controller.signal.aborted) return
      if (exact) {
        const match = data.results?.find(row => row.poiId === request.poiId)
        if (!match) { setError('exact'); return }
        setPage(mergePlacePage(null, { results: [match] }, request, false))
        locate(match)
      } else {
        setPage(previous => mergePlacePage(previous, data, request, append))
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        if (['key', 'denied'].includes(err.message)) setAccess(err.message)
        else setError(err.message)
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  function search(text = query, code = region?.code) {
    if (!usable || needsSetup || scope === null || !text.trim()) return
    void run({ provider: usable, query: text.trim(), language, scope, region: code, page: 1 })
  }

  function choose(row, suggestion = false) {
    hideTips()
    if (suggestion) setQuery(row.name)
    if (row.region) {
      setRegion({ code: row.region, name: row.name })
      search(query, row.region)
    } else if (row.poiId && entry?.resolvePoi) {
      void run({ provider: usable, query: row.name, poiId: row.poiId, language }, { exact: true })
    } else if (canLocate(row)) {
      if (suggestion) setPage(mergePlacePage(null, { results: [row] }, {}, false))
      locate(row)
    } else if (suggestion) {
      if (row.adcode) setRegion({ code: row.adcode, name: row.district || row.adcode })
      search(row.name, row.adcode || region?.code)
    }
  }

  function within(row) {
    reset()
    setMode('text')
    setQuery('')
    setRegion({ code: row.adcode, name: row.name })
    input.current?.focus()
  }

  function inputKey(event) {
    if (event.nativeEvent?.isComposing || composing || event.keyCode === 229) {
      if (event.key === 'Enter') event.stopPropagation()
      return
    }
    if (!visibleTips && !(editing && event.key === 'Escape')) return
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); hideTips()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setFocused(previous => event.key === 'ArrowDown' ? Math.min(previous + 1, tips.length - 1)
        : previous <= 0 ? tips.length - 1 : previous - 1)
    } else if (event.key === 'Enter' && focused >= 0) {
      event.preventDefault()
      choose(tips[focused], true)
    }
  }

  const feedback = error === 'coordinates' ? t('places.noCoordinates') : error === 'exact' ? t('places.exactMissing')
    : error ? placeErrorMessage(t, error, entry) : busy ? t('places.busy')
    : !config ? '' : !usable ? t('places.noneEnabled')
    : needsSetup ? (entry.type === 'amap' && access !== 'denied' ? t('places.amapKeyRequired') : placeErrorMessage(t, access || 'key', entry))
    : scope === null ? t(selectedMode === 'around' ? 'places.needPoint' : 'places.needArea')
    : page && !page.rows.length ? t(page.nextPage ? 'places.pageEmpty' : 'places.empty')
    : tipsDenied && editing && selectedMode === 'text' ? t('places.noSuggestions') : ''
  const rows = visibleTips ? tips : page?.rows
  const rowContent = row => [h('strong', { key: 'name' }, row.name), h('span', { key: 'detail' }, placeDetail(row))]
  return h('div', { className: 'mv-places', 'aria-label': t('places.title') },
    h('form', { onSubmit: event => { event.preventDefault(); if (ready && !busy && !composing) search() } },
      h('div', { className: 'mv-places-query' },
        h('input', { type: 'search', ref: input, maxLength: 160, value: query, autoComplete: 'off',
          role: hasTips ? 'combobox' : undefined, 'aria-autocomplete': hasTips ? 'list' : undefined,
          'aria-expanded': hasTips ? Boolean(visibleTips) : undefined, 'aria-controls': visibleTips ? listId : undefined,
          'aria-activedescendant': visibleTips && focused >= 0 ? listId + '-' + focused : undefined,
          placeholder: t('places.placeholder'), 'aria-label': t('places.title'), disabled: !usable,
          onCompositionStart: () => { setComposing(true); hideTips() },
          onCompositionEnd: event => { setComposing(false); type(event.currentTarget.value) },
          onKeyDown: inputKey, onBlur: hideTips, onChange: event => type(event.target.value) }),
        h('button', { type: 'submit', className: 'mv-places-submit', disabled: busy || !ready || composing }, t('places.search'))),
      usable ? h('label', { className: 'mv-place-control' }, t('places.source'),
        h('select', { value: usable, onChange: e => chooseProvider(e.target.value) }, enabled.map(item =>
          h('option', { key: item.id, value: item.id }, providerLabel(t, item))))) : null,
      modes.length > 1 ? h('label', { className: 'mv-place-control' }, t('places.scope'),
        h('select', { value: selectedMode, onChange: e => { reset(); setMode(e.target.value); setRegion(null); if (access === 'denied') setAccess('') } },
          modes.map(id => h('option', { key: id, value: id }, t(`places.mode.${id}`))))) : null,
      region && h('div', { className: 'mv-region-filter' }, t('places.within', { name: region.name }),
        h('button', { type: 'button', className: 'mv-place-link', onClick: () => { reset(); setRegion(null) } }, t('places.clearRegion')))),
    h('div', { role: 'status', 'aria-live': 'polite', className: 'mv-places-status' }, feedback),
    needsSetup ? h('div', { className: 'mv-place-recovery' },
      h('button', { type: 'button', className: 'mv-place-link', onClick: () => onConfigure?.(usable) }, t('places.configure', { name: providerLabel(t, entry) })),
      other && h('button', { type: 'button', className: 'mv-place-link', onClick: () => chooseProvider(other.id) },
        t('places.switchSource', { name: providerLabel(t, other) }))) : null,
    !usable && config && h('button', { type: 'button', className: 'mv-place-link', onClick: () => onConfigure?.('') }, t('settings.tab.places')),
    !needsSetup && scope === null && onPickScope && h('button', { type: 'button', className: 'mv-cta', onClick: () => {
      const cancel = onPickScope(selectedMode)
      if (!cancel) setError('camera')
      pickCleanup.current = typeof cancel === 'function' ? cancel : null
    } }, t(selectedMode === 'around' ? 'places.pickPoint' : 'places.pickArea')),
    rows?.length > 0 && h('ul', { role: visibleTips ? 'listbox' : 'list', id: listId,
      'aria-label': t(visibleTips ? 'places.suggestions' : 'places.results') }, rows.map((row, i) =>
      visibleTips ? h('li', { key: placeKey(row), id: listId + '-' + i, role: 'option', 'aria-selected': focused === i,
        className: 'mv-places-row', onPointerDown: e => e.preventDefault(), onClick: () => choose(row, true) }, rowContent(row))
        : h('li', { key: placeKey(row) },
          h('button', { type: 'button', className: 'mv-places-row', disabled: busy || !(canLocate(row) || row.region || (row.poiId && entry?.resolvePoi)),
            onClick: () => choose(row) }, rowContent(row), row.region && h('small', null, t('places.refine'))),
          selectedMode === 'district' && row.adcode && h('button', { type: 'button', className: 'mv-place-link', onClick: () => within(row) },
            t('places.searchDistrict'))))),
    page && (page.rows.length > 0 || page.nextPage) && !visibleTips && h('div', { className: 'mv-place-pagination' },
      h('span', null, page.totalPages ? t('places.pageProgress', { page: page.pageNumber, pages: page.totalPages }) + ' · ' : '',
        page.total !== null ? t('places.resultTotal', { n: page.rows.length, total: page.total }) :
        page.limited ? t('places.resultLimited', { n: page.rows.length }) : t('places.resultCount', { n: page.rows.length }),
        page.maxResults && page.total > page.maxResults ? ' · ' + t('places.resultCap', { n: page.maxResults }) : ''),
      page.nextPage && h('button', { type: 'button', className: 'mv-place-link', disabled: busy,
        onClick: () => void run({ ...page.request, page: page.nextPage }, { append: true }) }, t('places.more'))),
    meta.osm && usable ? h('footer', null,
      h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noreferrer' }, t('places.attribution')),
      meta.policy && h('a', { href: meta.policy, target: '_blank', rel: 'noreferrer' }, t('places.policy'))) : null)
}
