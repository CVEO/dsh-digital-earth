import React from 'react'
import { isChinese } from '../i18n.js'
import { placeQuery } from '../../shared/place-text.js'
import { placeErrorMessage, placeProvider, placeRequest, placeTypeMeta, providerLabel } from './place-providers.js'
import { canLocate, placePage, placePageRows, placeDetail, placeKey, placeScope } from './place-results.js'
import { PlaceChildren, PlaceRelatedResults, placeDetails } from './place-children.js'
import { PlaceAiDetails, PlaceModelControls, usePlaceModel } from './place-model.js'
import { NearbyPlaces } from './place-nearby.js'

const h = React.createElement
const pref = 'dsh-digital-earth.place-provider'
const enhancedPref = 'dsh-digital-earth.place-enhanced'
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

function preferredAi() {
  try {
    const stored = localStorage.getItem(enhancedPref)
    return stored === 'ai' || stored === 'on'
  } catch { return false }
}

function renderPlaceRow(t, row, keyword, source) {
  const tag = row.saved_alias ? 'saved' : row.match_kind
  const terms = [keyword, row.match_term]
  const title = highlightPlace(row.related_label ?? row.name, terms)
  const alias = row.saved_alias || row.match_text
  const match = row.locality_match === 'historical' ? t('places.historicalSeat')
    : row.locality_match === 'correction' ? t('places.localityCorrection')
    : row.matched_rewrite ? t('places.matchedRewrite', { name: row.matched_rewrite })
    : row.searchOnly ? t('places.searchSuggestion') : row.alternateNameMatch ? t('places.alternateNameMatch') : typeof title === 'string' && alias && alias !== row.name
    ? highlightPlace(t('places.matchText', { name: alias }), terms)
    : ['fragment', 'possible', 'alias', 'saved', 'semantic'].includes(tag) && t(`places.match.${tag}`)
  return [h('strong', { key: 'name' }, title), h('span', { key: 'detail', className: 'mv-place-summary' },
    [placeDetail(row), row.placeType === 'city' && t('places.city'), source, match].filter(Boolean).flatMap((value, i) => i ? [' · ', value] : [value]))]
}

function PendingLocations({ t, page, keyword }) {
  if (!page?.pending?.length) return null
  const reasons = {
    amap_invalid_key: t('places.amapOverseasInvalidKey'), amap_key_daily_limit: t('places.amapKeyDailyLimit'),
    amap_account_daily_limit: t('places.amapAccountDailyLimit'), amap_overseas_daily_limit: t('places.amapOverseasDailyLimit'),
    amap_overseas_balance: t('places.amapOverseasBalance'), amap_overseas_denied: t('places.amapOverseasDenied'),
    rate: t('places.pendingRate'), timeout: t('places.pendingTimeout'), provider: t('places.pendingProvider'),
    denied: t('places.denied'), empty: t('places.pendingEmpty'), unverified: t('places.pendingUnverified'),
  }
  const first = page.pending[0].reason
  const shared = page.pending.every(item => item.reason === first) && reasons[first]
  return h('div', { className: 'mv-place-details' }, h('div', null, t('places.pendingLocations')), shared && h('div', null, shared),
    h('ul', null, page.pending.map(({ name, where, country, reason, sourceUrl }) => h('li', { key: `${name}:${where}:${country}` },
      highlightPlace(name, [keyword]), where && ` · ${where}`, !shared && reasons[reason] && ` · ${reasons[reason]}`,
      sourceUrl && [' · ', h('a', { key: 'source', className: 'mv-place-link', href: sourceUrl, target: '_blank', rel: 'noreferrer' }, t('places.placeReference'))]))))
}

const placeModeLabels = t => ({
  text: t('places.mode.text'), address: t('places.mode.address'),
  around: t('places.pickPoint'), polygon: t('places.pickArea'), district: t('places.mode.district'),
})

const searchFeedback = (t, page) => t(page?.searchStage === 'ai' ? 'places.aiSearching' : page?.rows.length ? 'places.refining' : 'places.busy')

function usePlaceSelection(onSelectionChange, selectedMode, selectionChanged, reset) {
  React.useEffect(() => onSelectionChange?.(event => {
    if (selectedMode !== 'around' && selectedMode !== 'polygon') return
    selectionChanged(n => n + 1)
    if (event?.type === 'commit' || event?.type === 'clear') reset()
  }), [onSelectionChange, selectedMode])
}

function PlacePagination({ t, page, resultPage, rows, busy, pageTo }) {
  if (!page || !(page.rows.length > 0 || page.nextPage)) return null
  return h('div', { className: 'mv-place-pagination' },
    h('span', null, resultPage.total !== null ? t('places.resultTotal', { n: rows.length, total: resultPage.total })
      : page.limited ? t('places.resultLimited', { n: rows.length }) : t('places.resultCount', { n: rows.length }),
      page.maxResults && page.total > page.maxResults ? ' · ' + t('places.resultCap', { n: page.maxResults }) : ''),
    (resultPage.prev || resultPage.next) && h('div', { className: 'mv-place-actions', role: 'group', 'aria-label': t('places.pages') },
      h('button', { type: 'button', className: 'mv-place-chip', disabled: busy || !resultPage.prev,
        onClick: () => pageTo(resultPage.prev) }, t('places.previousPage')),
      h('span', null, resultPage.pages ? t('places.pageProgress', { page: resultPage.number, pages: resultPage.pages })
        : t('places.pageNumber', { page: resultPage.number })),
      h('button', { type: 'button', className: 'mv-place-chip', disabled: busy || !resultPage.next,
        onClick: () => pageTo(resultPage.next) }, t('places.nextPage'))))
}

function startNearbyPrefetch(ref, url, area, provider, language) {
  const key = JSON.stringify([area, provider, language])
  if (!provider || ref.current.key === key) return
  ref.current.ctrl?.abort()
  const ctrl = new AbortController()
  ref.current = { key, ctrl }
  void placeRequest(url, 'POST', { mode: 'nearbyAnalysis', ...area, provider, language }, ctrl.signal).catch(() => {})
}

function PlaceNearbyTrigger({ t, area, onWarm, onOpen }) {
  return h('div', { className: 'mv-place-actions' },
    h('button', { type: 'button', className: 'mv-places-submit', onPointerEnter: () => onWarm(area), onClick: onOpen },
      `${t('places.nearbyOpen')} →`))
}

function PlaceAliasControl({ t, row, alias, aliasBusy, setAlias, saveAlias }) {
  if (!row.coordinates) return null
  if (alias === null) {
    return h('div', { className: 'mv-place-related' },
      h('button', { type: 'button', className: 'mv-place-link', onClick: () => setAlias('') }, t('places.addAlias')),
      row.saved_alias && h('button', { type: 'button', className: 'mv-place-link', disabled: aliasBusy, onClick: () => void saveAlias(row, true) }, t('places.removeAlias')))
  }
  return h('form', { className: 'mv-places-query', onSubmit: event => { event.preventDefault(); void saveAlias(row) } },
    h('input', { type: 'text', 'aria-label': t('places.aliasInput'), placeholder: t('places.aliasInput'), value: alias, maxLength: 80, onChange: event => setAlias(event.target.value) }),
    h('button', { type: 'submit', className: 'mv-places-submit', disabled: aliasBusy || !alias.trim() }, t('places.saveAlias')),
    h('button', { type: 'button', className: 'mv-place-link', onClick: () => setAlias(null) }, t('btn.cancel')))
}

export function PlaceSearchPanel({ t, url, onFly, onClearMarker, onConfigure, getSelection, onPickScope, onSelectionChange, placeFocus, getViewport, sessionId, settingsOpen, basemap, onTianditu, onNearbyMarkers, onLocateNearby, onSubscribeNearbyPick, onSampleElevations, onAskNearby, visible = true }) {
  const [config, setConfig] = React.useState(null)
  const [provider, setProvider] = React.useState(preferred)
  const [aiEnabled, setAiEnabled] = React.useState(preferredAi)
  const [query, setQuery] = React.useState('')
  const [mode, setMode] = React.useState('text')
  const [region, setRegion] = React.useState(null)
  const [page, setPage] = React.useState(null)
  const [localPage, setLocalPage] = React.useState(1)
  const [sourceFilter, setSourceFilter] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [access, setAccess] = React.useState('')
  const [editing, setEditing] = React.useState(false)
  const [composing, setComposing] = React.useState(false)
  const [tips, setTips] = React.useState([])
  const [focused, setFocused] = React.useState(-1)
  const [selected, setSelected] = React.useState(null)
  const [nearbyTarget, setNearbyTarget] = React.useState(null)
  const [related, setRelated] = React.useState([])
  const [childLocated, setChildLocated] = React.useState(false)
  const [alias, setAlias] = React.useState(null)
  const [aliasBusy, setAliasBusy] = React.useState(false)
  const [notice, setNotice] = React.useState('')
  const [, selectionChanged] = React.useState(0)
  const listId = React.useId()
  const input = React.useRef(null)
  const active = React.useRef(null)
  const pendingTips = React.useRef(null)
  const relatedLookup = React.useRef(null)
  const lastLocation = React.useRef(null)
  const choiceSequence = React.useRef(0)
  const pickCleanup = React.useRef(null)
  const prefetch = React.useRef({ key: '', ctrl: null })
  const warmNearby = area => startNearbyPrefetch(prefetch, url, area, usable, language)
  React.useEffect(()=>{
    if (!placeFocus) return
    reset()
    setRegion(null)
    setMode('around')
    setQuery('')
    input.current?.focus()
  },[placeFocus])
  const enabled = (config?.providers ?? []).filter(entry => entry.enabled && entry.type !== 'wikidata' && placeTypeMeta(entry.type).kinds.includes('geocode'))
  const usable = enabled.some(entry => entry.id === provider) ? provider : enabled[0]?.id
  const entry = placeProvider(config, usable)
  const meta = placeTypeMeta(entry?.type)
  const needsSetup = Boolean(entry && (!permits(entry) || access))
  const other = enabled.find(item => item.id !== usable && permits(item))
  const scopes = entry?.scopes ?? []
  const modes = ['text', ...['address', 'around', 'polygon', 'district'].filter(id => scopes.includes(id))]
  const selectedMode = modes.includes(mode) ? mode : 'text'
  const model = usePlaceModel(url, Boolean(usable) && visible && aiEnabled && selectedMode === 'text' && !settingsOpen)
  const scope = placeScope(selectedMode, getSelection?.(selectedMode))
  const visibleTips = editing && !composing && tips.length > 0
  const hasTips = Boolean(usable) && selectedMode === 'text' && (scopes.includes('tips') || !region)
  const ready = Boolean(usable && !model.saving && (selectedMode === 'text' || !needsSetup) && scope !== null && query.trim())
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
    setLocalPage(1)
    setSourceFilter('')
    setBusy(false)
    setError('')
    setSelected(null)
    setNearbyTarget(null)
    setRelated([])
    setAlias(null)
    setNotice('')
  }

  React.useEffect(() => () => { active.current?.abort(); relatedLookup.current?.abort() }, [])

  const selectedKey = selected && placeKey(selected)
  usePlaceSelection(onSelectionChange, selectedMode, selectionChanged, reset)
  React.useEffect(() => () => {
    pickCleanup.current?.()
    pickCleanup.current = null
  }, [usable, settingsOpen, visible])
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
        const options = region ? { region: region.code, scope: { mode: 'tips' } } : { suggest: true, nearby: lastLocation.current, viewport: getViewport?.() ?? null }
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

  function changeAi(event) {
    const checked = event.target.checked
    reset()
    setAccess('')
    setAiEnabled(checked)
    try { localStorage.setItem(enhancedPref, checked ? 'ai' : 'rules') } catch { /* private mode */ }
  }

  function chooseMode(next) {
    pickCleanup.current?.()
    pickCleanup.current = null
    reset()
    setMode(next)
    setRegion(null)
    if (access === 'denied') setAccess('')
    if ((next === 'around' || next === 'polygon') && onPickScope && !needsSetup) {
      const cancel = onPickScope(next)
      if (!cancel) setError('camera')
      pickCleanup.current = typeof cancel === 'function' ? cancel : null
    } else input.current?.focus()
  }

  function moveTo(row, child = false) {
    if (!onFly?.(row)) return false
    if (Number.isFinite(row.lon) && Number.isFinite(row.lat)) lastLocation.current = [row.lon, row.lat]
    setChildLocated(child)
    return true
  }

  function locate(row) {
    if (!canLocate(row)) { setError('coordinates'); return }
    if (!moveTo(row)) { setError('camera'); return }
    relatedLookup.current?.abort()
    setSelected({ ...row })
    setAlias(null)
    setNotice('')
    setError('')
    setRelated(row.related ?? [])
    if (placeProvider(config, 'wikidata')?.enabled && !row.related?.length && row.relatedIds?.length) {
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
      if (remove) setPage(current => current && { ...current, rows: current.rows.filter(item => item !== row),
        candidates: current.candidates?.filter(item => item !== row) })
    } catch { setNotice(t('places.aliasError')) }
    finally { setAliasBusy(false) }
  }

  async function run(request, { exact = false, paging = false } = {}) {
    active.current?.abort()
    hideTips()
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError('')
    setSelected(null)
    setAlias(null)
    setRelated([])
    setNotice('')
    if (!paging && !exact) { setPage(null); onClearMarker?.() }
    if (!paging) { setSourceFilter(''); setLocalPage(1) }
    try {
      const preview = !paging && !exact && !request.scope
      const data = await placeRequest(url, 'POST', { ...request, enhanced: true, candidatePool: true, preview, deferChildren: preview,
        ai: aiEnabled && preview,
        ...(preview && { viewport: getViewport?.() ?? null, ...(aiEnabled && sessionId && { sessionId }) }) }, controller.signal,
        preview ? value => setPage({ ...placePage(value, request), provisional: true }) : undefined)
      if (controller.signal.aborted) return
      if (exact) {
        const match = data.results?.find(row => row.poiId === request.poiId)
        if (!match) { setError('exact'); return }
        setPage(placePage({ results: [match] }, request))
        locate(match)
      } else {
        setPage(placePage(data, request))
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
    void run({ provider: usable, query: text.trim(), language, scope, region: code, page: 1,
      ...(!scope && !code && lastLocation.current && { nearby: lastLocation.current }) })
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
      if (suggestion) setPage(placePage({ results: [row] }, { query, provider: usable }))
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

  function pageTo(number) {
    if (page.candidates) {
      setSelected(null)
      setLocalPage(number)
    } else void run({ ...page.request, page: number }, { paging: true })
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
    : error ? placeErrorMessage(t, error, entry) : busy ? searchFeedback(t, page)
    : !config ? '' : !usable ? t('places.noneEnabled')
    : needsSetup ? (entry.type === 'amap' && access !== 'denied' ? t('places.amapKeyRequired') : placeErrorMessage(t, access || 'key', entry))
    : scope === null ? t(selectedMode === 'around' ? 'places.needPoint' : 'places.needArea')
    : page?.clarification || (page && !page.rows.length && !page.pending?.length ? t(page.nextPage ? 'places.pageEmpty'
      : page.targetType === 'city' ? 'places.noVerifiedCity' : page.unresolved ? 'places.unresolved' : 'places.empty')
    : fallbackNotice))
  const resultPage = placePageRows(page, sourceFilter, localPage)
  const wikiRetry = page?.request.provider === 'wikidata' && usable !== 'wikidata'
  const rows = visibleTips ? tips : resultPage.rows
  const sourceOf = row => row.source || entry
  const sourceLabel = source => source.id === 'wikidata' ? t('places.provider.wikidata') : providerLabel(t, source)
  const sources = [...new Map((page?.candidates ?? page?.rows ?? []).map(sourceOf).filter(Boolean)
    .map(source => [source.id, sourceLabel(source)])).entries()]
  const keyword = placeQuery(visibleTips ? query : page?.request.query ?? query)
  const rowContent = row => renderPlaceRow(t, row, keyword, sourceOf(row) && sourceLabel(sourceOf(row)))
  const modeLabels = placeModeLabels(t)
  if (nearbyTarget) {
    return h('div', { className: 'mv-places is-nearby', 'aria-label': t('places.title') },
      h(NearbyPlaces, {
        ...nearbyTarget, t, url, provider: usable, language, basemap, onTianditu, onNearbyMarkers, onSubscribeNearbyPick, onSampleElevations, onAskNearby,
        onBack: () => setNearbyTarget(null),
        onLocate: onLocateNearby ?? (item => moveTo(item, true)),
      }))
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
      usable ? h('label', { className: 'mv-place-control' }, t('places.source'),
        h('select', { value: usable, onChange: e => chooseProvider(e.target.value) }, enabled.map(item =>
          h('option', { key: item.id, value: item.id }, providerLabel(t, item))))) : null,
      modes.length > 1 && h('label', { className: 'mv-place-control' }, t('places.scope'),
        h('select', { value: selectedMode, onChange: event => chooseMode(event.target.value) },
          modes.map(id => h('option', { value: id, key: id }, modeLabels[id])))),
      region && h('div', { className: 'mv-region-filter' }, t('places.within', { name: region.name }),
        h('button', { type: 'button', className: 'mv-place-link', onClick: () => { reset(); setRegion(null) } }, t('places.clearRegion')))),
    usable && selectedMode === 'text' && h(PlaceModelControls, { t, enabled: aiEnabled, onChange: changeAi, model, busy }),
    h('div', { role: 'status', 'aria-live': 'polite', className: 'mv-places-status' }, feedback),
    !visibleTips && wikiRetry && h('p', { className: 'mv-note' }, t('places.wikidataResults')),
    !visibleTips && page?.ai && h(PlaceAiDetails, { t, ai: page.ai, query: page.request.query, source: providerLabel(t, wikiRetry ? 'wikidata' : entry), onQuery: term => { setQuery(term); void run({ ...page.request, query: term, page: 1 }) } }),
    !visibleTips && h(PendingLocations, { t, page, keyword }),
    !selected && ['around', 'polygon'].includes(selectedMode) && scope && h(PlaceNearbyTrigger, {
      t, area: scope.mode === 'polygon' ? { ring: scope.ring } : { center: scope.center, radius: 3000 },
      onWarm: warmNearby, onOpen: () => setNearbyTarget({ scope }),
    }),
    needsSetup ? h('div', { className: 'mv-place-recovery' },
      h('button', { type: 'button', className: 'mv-place-link', onClick: () => onConfigure?.(usable) }, t('places.configure', { name: providerLabel(t, entry) })),
      other && h('button', { type: 'button', className: 'mv-place-link', onClick: () => chooseProvider(other.id) },
        t('places.switchSource', { name: providerLabel(t, other) }))) : null,
    !usable && config && h('button', { type: 'button', className: 'mv-place-link', onClick: () => onConfigure?.('') }, t('settings.tab.places')),
    page && !visibleTips && sources.length > 1 && h('div', { className: 'mv-place-actions', role: 'group', 'aria-label': t('places.filterSource') },
      [['', t('places.allSources')], ...sources].map(([id, name]) => h('button', { key: id, type: 'button',
        className: 'mv-place-chip', 'aria-pressed': sourceFilter === id, onClick: () => {
          setSourceFilter(id)
          setLocalPage(1)
          setSelected(null)
        } }, name))),
    rows?.length > 0 && h('ul', { role: visibleTips ? 'listbox' : 'list', id: listId,
      'aria-label': t(visibleTips ? 'places.suggestions' : 'places.results') }, rows.map((row, i) =>
      visibleTips ? h('li', { key: placeKey(row), id: listId + '-' + i, role: 'option', 'aria-selected': focused === i,
        className: 'mv-places-row', onPointerDown: e => e.preventDefault(), onClick: () => choose(row, true) }, rowContent(row))
        : h('li', { key: placeKey(row) },
          h('button', { type: 'button', className: 'mv-places-row', disabled: busy && !page?.provisional || !(canLocate(row) || row.region || (row.poiId && entry?.resolvePoi)),
            'aria-current': placeKey(row) === selectedKey && !childLocated ? 'location' : undefined, 'aria-expanded': canLocate(row) ? placeKey(row) === selectedKey : undefined,
            title: row.region ? t('places.refine') : undefined, onClick: () => choose(row) }, rowContent(row)),
          h(PlaceRelatedResults, { t, page, parent: row, selectedKey, onChoose: choose, onSearch: term => { setQuery(term); search(term) } }),
          placeKey(row) === selectedKey && h('div', { className: 'mv-place-related' },
            placeDetails(t, row),
            row.coordinates && h(PlaceNearbyTrigger, {
              t, area: { center: row.coordinates, radius: 3000 },
              onWarm: warmNearby, onOpen: () => setNearbyTarget({ row }),
            }),
            related.map(item => h('button', { key: item.query, type: 'button', className: 'mv-place-link', onClick: () => {
              reset(); setMode('text'); setRegion(null); setQuery(item.query)
              void run({ provider: usable, query: item.query, language, page: 1 })
            } }, `${t(`places.relation.${item.relation}`)} · ${item.name}`)),
            (!page?.sourceOnly || row.children?.length > 0) && h(PlaceChildren, { t, url, provider: usable, language, row, selected, enhanced: !page?.sourceOnly, onLocate: child => moveTo(child, true) }),
            h(PlaceAliasControl, { t, row, alias, aliasBusy, setAlias, saveAlias })),
          selectedMode === 'district' && row.adcode && h('button', { type: 'button', className: 'mv-place-link', onClick: () => within(row) },
            t('places.searchDistrict'))))),
    !visibleTips && h(PlacePagination, { t, page, resultPage, rows, busy, pageTo }),
    (meta.osm && usable || rows?.some(row => ['photon', 'nominatim', 'osm'].includes(row.source?.type))) ? h('footer', null,
      h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noreferrer' }, t('places.attribution')),
      meta.policy && h('a', { href: meta.policy, target: '_blank', rel: 'noreferrer' }, t('places.policy'))) : null,
    !busy && page && !page.request.scope && !page.request.region && !region && !visibleTips && !wikiRetry && entry?.type !== 'wikidata' && enabled.some(item => item.id === 'wikidata') &&
      h('button', { type: 'button', className: 'mv-place-link', onClick: () => void run({ provider: 'wikidata', query: page.request.query, language, page: 1 }) }, t('places.wikidataRetry')))
}
