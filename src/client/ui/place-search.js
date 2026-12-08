import React from 'react'
import { isChinese } from '../i18n.js'
import { placeQuery } from '../../shared/place-text.js'
import { placeErrorMessage, placeProvider, placeRequest, placeTypeMeta, providerLabel } from './place-providers.js'
import { canLocate, mergePlacePage, placeDetail, placeKey, placeScope } from './place-results.js'

const h = React.createElement
const pref = 'dsh-digital-earth.place-provider'
const permits = entry => !(entry.needsKey ?? placeTypeMeta(entry.type).needsKey) || entry.configured

function highlightPlace(text, terms) {
  for (const term of terms) {
    if (!term) continue
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const parts = text.split(new RegExp(`(${escaped})`, 'iu'))
    if (parts.length > 1) return parts.map((part, i) => i % 2 ? h('mark', { key: i }, part) : part)
  }
  return text
}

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
  const [focused, setFocused] = React.useState(-1)
  const [selected, setSelected] = React.useState(null)
  const [related, setRelated] = React.useState([])
  const [alias, setAlias] = React.useState(null)
  const [aliasBusy, setAliasBusy] = React.useState(false)
  const [notice, setNotice] = React.useState('')
  const [, selectionChanged] = React.useState(0)
  const listId = React.useId()
  const input = React.useRef(null)
  const active = React.useRef(null)
  const pendingTips = React.useRef(null)
  const relatedLookup = React.useRef(null)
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
  const hasTips = Boolean(usable) && selectedMode === 'text' && (!region || scopes.includes('tips'))
  const ready = Boolean(usable && (selectedMode === 'text' || !needsSetup) && scope !== null && query.trim())
  const language = isChinese() ? 'zh' : 'en'

  function hideTips() {
    pendingTips.current?.abort()
    setTips([])
    setFocused(-1)
    setEditing(false)
  }
  function reset() {
    active.current?.abort()
    relatedLookup.current?.abort()
    hideTips()
    setPage(null)
    setBusy(false)
    setError('')
    setSelected(null)
    setRelated([])
    setAlias(null)
    setNotice('')
  }

  React.useEffect(() => () => { active.current?.abort(); relatedLookup.current?.abort() }, [])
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
      setError('')
    }).catch(() => { if (!controller.signal.aborted) setError('provider') })
    return () => controller.abort()
  }, [url, settingsOpen])

  React.useEffect(() => {
    const text = query.trim()
    const minLength = /\p{Script=Han}/u.test(text) ? 2 : 3
    if (!visible || !editing || composing || !hasTips || settingsOpen || text.length < minLength || region && needsSetup) return
    const controller = new AbortController()
    pendingTips.current = controller
    const timer = setTimeout(async () => {
      try {
        const options = region ? { region: region.code, scope: { mode: 'tips' } } : { suggest: true }
        const data = await placeRequest(url, 'POST', { provider: usable, query: text, language, enhanced: true, ...options }, controller.signal)
        if (!controller.signal.aborted) setTips(data.results)
      } catch { if (!controller.signal.aborted) setTips([]) }
    }, 550)
    return () => { clearTimeout(timer); controller.abort() }
  }, [url, visible, editing, composing, hasTips, needsSetup, settingsOpen, query, usable, region, language])

  React.useEffect(() => {
    if (visibleTips && focused >= 0) document.getElementById(listId + '-' + focused)?.scrollIntoView({ block: 'nearest' })
  }, [focused, visibleTips, listId])

  function chooseProvider(id) {
    reset()
    setProvider(id)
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
    if (!onFly?.(row)) { setError('camera'); return }
    relatedLookup.current?.abort()
    setSelected(row)
    setAlias(null)
    setNotice('')
    setError('')
    setRelated(row.related ?? [])
    if (!row.related?.length && row.relatedIds?.length) {
      const controller = new AbortController()
      relatedLookup.current = controller
      placeRequest(url, 'POST', { mode: 'related', ids: row.relatedIds, language }, controller.signal)
        .then(data => { if (!controller.signal.aborted) setRelated(data.results) }).catch(() => {})
    }
  }

  async function saveAlias(row, remove = false) {
    const value = remove ? row.saved_alias : alias.trim()
    if (!value || aliasBusy) return
    setAliasBusy(true)
    try {
      const { name, lon, lat, detail, coordinate_system, bounds, source } = row
      await placeRequest(url, 'POST', { mode: remove ? 'removeAlias' : 'saveAlias', alias: value,
        place: { name, lon, lat, detail, coordinate_system, bounds, source } })
      setAlias(null)
      setNotice(remove ? t('places.aliasRemoved') : t('places.aliasSaved'))
      if (remove) setPage(current => current && { ...current, rows: current.rows.filter(item => item !== row) })
    } catch { setNotice(t('places.aliasError')) }
    finally { setAliasBusy(false) }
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
      const data = await placeRequest(url, 'POST', { ...request, enhanced: true }, controller.signal)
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
    if (!usable || needsSetup && selectedMode !== 'text' || scope === null || !text.trim()) return
    void run({ provider: usable, query: text.trim(), language, scope, region: code, page: 1 })
  }

  function choose(row, suggestion = false) {
    hideTips()
    if (suggestion) setQuery(row.name)
    if (row.region) {
      setRegion({ code: row.region, name: row.name })
      search(query, row.region)
    } else if (row.poiId && entry?.resolvePoi && (!row.source || row.source.id === usable) && !canLocate(row)) {
      void run({ provider: usable, query: row.name, poiId: row.poiId, language }, { exact: true })
    } else if (canLocate(row)) {
      if (suggestion) setPage(mergePlacePage(null, { results: [row] }, { query }, false))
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

  const fallbackSource = page?.fallback && providerLabel(t, page.fallback)
  const fallbackNotice = !fallbackSource ? '' : page.fallbackReason === 'tiandituBlocked'
    ? t('places.tiandituBlockedFallback', { source: fallbackSource })
    : t('places.fallbackSource', { preferred: providerLabel(t, entry), source: fallbackSource })
  const feedback = notice || (error === 'coordinates' ? t('places.noCoordinates') : error === 'exact' ? t('places.exactMissing')
    : error ? placeErrorMessage(t, error, entry) : busy ? t('places.busy')
    : !config ? '' : !usable ? t('places.noneEnabled')
    : needsSetup ? (entry.type === 'amap' && access !== 'denied' ? t('places.amapKeyRequired') : placeErrorMessage(t, access || 'key', entry))
    : scope === null ? t(selectedMode === 'around' ? 'places.needPoint' : 'places.needArea')
    : page && !page.rows.length ? t(page.nextPage ? 'places.pageEmpty' : 'places.empty')
    : fallbackNotice)
  const rows = visibleTips ? tips : page?.rows
  const keyword = placeQuery(visibleTips ? query : page?.request.query ?? query)
  const rowContent = row => {
    const tag = row.saved_alias ? 'saved' : row.match_kind
    const source = row.source?.id === 'wikidata' ? 'Wikidata' : row.source && providerLabel(t, row.source)
    const terms = [keyword, row.match_term]
    const title = highlightPlace(row.name, terms)
    const alias = row.saved_alias || row.match_text
    const boundsLabel = row.bbox_kind === 'point_extent' ? t('places.pointBounds') : t('places.bounds')
    return [h('strong', { key: 'name' }, title), h('span', { key: 'detail' }, [placeDetail(row), source,
      ['fragment', 'possible', 'alias', 'saved'].includes(tag) && t(`places.match.${tag}`)].filter(Boolean).join(' · ')),
      typeof title === 'string' && alias && alias !== row.name && h('span', { key: 'match' },
        highlightPlace(t('places.matchText', { name: alias }), terms)),
      row.coordinates && h('span', { key: 'position' }, `${row.coordinate_system} · ${row.coordinates.map(n => n.toFixed(6)).join(', ')}`),
      row.bounds && h('span', { key: 'bounds' }, `${boundsLabel} ${row.bounds.map(n => n.toFixed(6)).join(', ')}`)]
  }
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
      usable ? h('label', { className: 'mv-place-control' }, selectedMode === 'text' && !region ? t('places.primarySource') : t('places.source'),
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
            'aria-current': row === selected ? 'location' : undefined, onClick: () => choose(row) }, rowContent(row), row.region && h('small', null, t('places.refine'))),
          row === selected && h('div', { className: 'mv-place-related' },
            related.map(item => h('button', { key: item.query, type: 'button', className: 'mv-place-link', onClick: () => {
              reset(); setMode('text'); setRegion(null); setQuery(item.query)
              void run({ provider: usable, query: item.query, language, page: 1 })
            } }, `${t(`places.relation.${item.relation}`)} · ${item.name}`)),
            row.coordinates && (alias === null ? h('div', { className: 'mv-place-related' },
              h('button', { type: 'button', className: 'mv-place-link', onClick: () => setAlias('') }, t('places.addAlias')),
              row.saved_alias && h('button', { type: 'button', className: 'mv-place-link', disabled: aliasBusy, onClick: () => void saveAlias(row, true) }, t('places.removeAlias')))
              : h('form', { className: 'mv-places-query', onSubmit: event => { event.preventDefault(); void saveAlias(row) } },
                h('input', { type: 'text', 'aria-label': t('places.aliasInput'), placeholder: t('places.aliasInput'), value: alias, maxLength: 80, onChange: event => setAlias(event.target.value) }),
                h('button', { type: 'submit', className: 'mv-places-submit', disabled: aliasBusy || !alias.trim() }, t('places.saveAlias')),
                h('button', { type: 'button', className: 'mv-place-link', onClick: () => setAlias(null) }, t('btn.cancel'))))),
          selectedMode === 'district' && row.adcode && h('button', { type: 'button', className: 'mv-place-link', onClick: () => within(row) },
            t('places.searchDistrict'))))),
    page && (page.rows.length > 0 || page.nextPage) && !visibleTips && h('div', { className: 'mv-place-pagination' },
      h('span', null, page.totalPages ? t('places.pageProgress', { page: page.pageNumber, pages: page.totalPages }) + ' · ' : '',
        page.total !== null ? t('places.resultTotal', { n: page.rows.length, total: page.total }) :
        page.limited ? t('places.resultLimited', { n: page.rows.length }) : t('places.resultCount', { n: page.rows.length }),
        page.maxResults && page.total > page.maxResults ? ' · ' + t('places.resultCap', { n: page.maxResults }) : ''),
      page.nextPage && h('button', { type: 'button', className: 'mv-place-link', disabled: busy,
        onClick: () => void run({ ...page.request, page: page.nextPage }, { append: true }) }, t('places.more'))),
    (meta.osm && usable || rows?.some(row => ['photon', 'nominatim', 'osm'].includes(row.source?.type))) ? h('footer', null,
      h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noreferrer' }, t('places.attribution')),
      meta.policy && h('a', { href: meta.policy, target: '_blank', rel: 'noreferrer' }, t('places.policy'))) : null)
}
