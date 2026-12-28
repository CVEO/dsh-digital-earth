import React from 'react'
import { placeRequest, providerLabel } from './place-providers.js'
import { placeDetails } from './place-children.js'
import {
  NEARBY_PRESETS, defaultNearbyPreset, nearbyAppearance,
  nearbyCompass, nearbyDistanceText, nearbyPresetConfig, shortNearbyAddress,
} from '../nearby-appearance.js'
import {
  buildNearbySpatialBrief, buildRiverCorridorRing,
  distanceToRiverMeters, formatElevationDiff,
} from '../nearby-water-audit.js'
import { NearbyEntityDetail } from './place-nearby-detail.js'

const h = React.createElement

function sourceSummary(t, source, info) {
  const name = source === 'osm' ? 'OSM' : providerLabel(t, 'amap')
  const messages = {
    ok: 'places.nearbyCount', partial: 'places.nearbyPartial',
    unavailable: 'places.nearbyUnavailable', unconfigured: 'places.nearbyUnconfigured',
  }
  return t(messages[info.status], { source: name, n: info.count })
}

function presetEnabledGroups(rows, presetId) {
  const present = new Set(rows.map(row => row.group))
  const config = nearbyPresetConfig(presetId)
  const preferred = new Set([...present].filter(group => config.defaultVisible.has(group)))
  return preferred.size > 0 ? preferred : present
}

function presetOpenBuckets(presetId) {
  const config = nearbyPresetConfig(presetId)
  return Object.fromEntries(config.buckets.map(bucket => [bucket.id, bucket.defaultOpen]))
}

function itemDisplayName(t, item, presetId) {
  const { label } = nearbyAppearance(item.group, presetId)
  return item.name || `${t('places.nearbyFeature')} · ${item.category || label(t)}`
}

function itemSourceText(t, item) {
  const amap = providerLabel(t, 'amap')
  if (item.mergedSources?.length === 2) return `${amap} + OSM`
  return item.source === 'osm' ? 'OSM' : amap
}

function exportNearbyCsv(t, title, rows, presetId, { starredIds, elevations, riverLine }) {
  const esc = value => `"${String(value ?? '').replaceAll('"', '""')}"`
  const isRiver = presetId === 'water'
  const header = isRiver
    ? ['名称', '待核查标记', '类别', '行业/子类型', '直线距离(m)', '方位', '距河距离(m)', '高程差Δh(m)', 'WGS84经度', 'WGS84纬度', '地址', '来源', '链接']
    : ['名称', '类别', '行业/子类型', '直线距离(m)', '方位角(°)', '方位', 'WGS84经度', 'WGS84纬度', '地址', '来源', '链接']
  const lines = [header.map(esc).join(','), ...rows.map(item => {
    const name = itemDisplayName(t, item, presetId)
    const groupLabel = nearbyAppearance(item.group, presetId).label(t)
    const compass = nearbyCompass(t, item.bearing)
    if (isRiver) {
      const riverDist = distanceToRiverMeters([item.lon, item.lat], riverLine)
      const deltaH = elevations?.get(item.id)
      const marked = starredIds?.has(item.id) ? '★' : ''
      return [name, marked, groupLabel, item.category || '', item.meters ?? '', compass, riverDist ?? '', deltaH ?? '',
        item.lon, item.lat, item.detail || '', itemSourceText(t, item), item.sourceUrl || ''].map(esc).join(',')
    }
    return [name, groupLabel, item.category || '', item.meters ?? '', item.bearing ?? '', compass,
      item.lon, item.lat, item.detail || '', itemSourceText(t, item), item.sourceUrl || ''].map(esc).join(',')
  })]
  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = `${(title || 'nearby').replace(/[\\/:*?"<>|]+/g, '_')}_${isRiver ? '沿河地物' : '周边地物'}.csv`
  link.click()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}

function NearbySkeleton() {
  return h('div', { className: 'mv-nearby-skeleton', 'aria-hidden': true },
    [0, 1, 2, 3, 4].map(index => h('div', { key: index, className: 'mv-nearby-skel-card' },
      h('span', { className: 'mv-nearby-skel-line is-title' }),
      h('span', { className: 'mv-nearby-skel-line is-sub' }))))
}

function NearbyRow({ t, entry, presetId, selected, starred, regionLabel, onLocate, onToggleStar }) {
  const { item, riverMeters, deltaH } = entry
  const isRiver = presetId === 'water'
  const { color, short } = nearbyAppearance(item.group, presetId)
  const name = itemDisplayName(t, item, presetId)
  const compass = nearbyCompass(t, item.bearing)
  const dist = [nearbyDistanceText(item.meters), compass].filter(Boolean).join(' · ')
  const subType = item.category || short(t)
  const addr = shortNearbyAddress(item.detail, regionLabel)
  const sub = [addr, itemSourceText(t, item), item.centerPoint && t('places.nearbyApprox')].filter(Boolean).join(' · ')
  const bearingTitle = item.bearing != null ? t('places.nearbyBearing', { n: item.bearing }) : undefined
  const elevBadge = isRiver ? formatElevationDiff(t, deltaH) : null
  const showSpatialRow = isRiver && (Number.isFinite(riverMeters) || elevBadge)

  return h('li', {
    className: `mv-nearby-entry${selected ? ' is-selected' : ''}`,
    style: { '--mv-swatch': color },
    'data-nearby-id': item.id,
  },
    h('span', { className: 'mv-nearby-swatch', 'aria-hidden': true }),
    h('button', {
      type: 'button', className: 'mv-nearby-card',
      title: [item.detail, bearingTitle].filter(Boolean).join(' · ') || undefined,
      'aria-current': selected ? 'location' : undefined,
      onClick: () => onLocate({ ...item, name }),
    },
      h('div', { className: 'mv-nearby-card-top' },
        h('strong', null, name),
        h('span', { className: 'mv-nearby-dist', title: bearingTitle }, dist)),
      h('div', { className: 'mv-nearby-card-sub' },
        h('span', { className: 'mv-nearby-tag' }, subType),
        sub && h('span', null, sub)),
      showSpatialRow && h('div', { className: 'mv-nearby-audit-row' },
        Number.isFinite(riverMeters) && h('span', { className: 'mv-nearby-badge is-river' },
          t('places.nearbyRiverDist', { dist: nearbyDistanceText(riverMeters) })),
        elevBadge && h('span', { className: `mv-nearby-badge is-${elevBadge.kind === 'up' ? 'up' : 'down'}` }, elevBadge.text))),
    isRiver && h('button', {
      type: 'button', className: 'mv-nearby-star', 'aria-pressed': starred,
      title: t(starred ? 'places.nearbyUnstar' : 'places.nearbyStar'),
      'aria-label': `${t(starred ? 'places.nearbyUnstar' : 'places.nearbyStar')} · ${name}`,
      onClick: () => onToggleStar(item.id),
    }, starred ? '★' : '☆'),
    item.sourceUrl && h('a', {
      className: 'mv-nearby-ext', href: item.sourceUrl, target: '_blank', rel: 'noreferrer',
      title: t('places.nearbyFeatureSource'),
      'aria-label': `${t('places.nearbyFeatureSource')} · ${name}`,
    }, '↗'))
}

function NearbyList({ t, entries, totalCount, hiddenByGroup, presetId, sortMode, openBuckets, onToggleBucket, selected, starredIds, regionLabel, onLocate, onToggleStar, onShowAll }) {
  if (!totalCount) return h('div', { className: 'mv-nearby-empty', role: 'status' }, t('places.nearbyEmpty'))
  if (!entries.length) {
    return h('div', { className: 'mv-nearby-empty', role: 'status' },
      h('span', null, t('places.nearbyFilterEmpty')),
      hiddenByGroup > 0 && h('button', { type: 'button', className: 'mv-nearby-tool', onClick: onShowAll },
        t('places.nearbyShowAllGroups')))
  }
  const sortEntry = (a, b) => {
    if (sortMode === 'river' && Number.isFinite(a.riverMeters) && Number.isFinite(b.riverMeters)) {
      return a.riverMeters - b.riverMeters
    }
    return a.item.meters - b.item.meters
  }
  if (sortMode === 'distance' || sortMode === 'river') {
    const ordered = [...entries].sort(sortEntry)
    return h('ul', { className: 'mv-nearby-list', 'aria-label': t('places.nearby') },
      ordered.map(entry => h(NearbyRow, {
        key: entry.item.id, t, entry, presetId, selected: selected === entry.item.id,
        starred: starredIds.has(entry.item.id), regionLabel, onLocate, onToggleStar,
      })))
  }
  const buckets = nearbyPresetConfig(presetId).buckets
  return h(React.Fragment, null, buckets.map(bucket => {
    const bucketEntries = entries.filter(entry => bucket.groups.includes(entry.item.group))
    if (!bucketEntries.length) return null
    const expanded = openBuckets[bucket.id] ?? bucket.defaultOpen
    return h('div', { key: bucket.id, className: 'mv-nearby-bucket' },
      h('button', {
        type: 'button', className: 'mv-nearby-bucket-head', 'aria-expanded': expanded,
        onClick: () => onToggleBucket(bucket.id),
      }, bucket.label(t), h('span', null, `${bucketEntries.length} ${expanded ? '▾' : '▸'}`)),
      expanded && h('ul', { className: 'mv-nearby-list', 'aria-label': bucket.label(t) },
        bucketEntries.map(entry => h(NearbyRow, {
          key: entry.item.id, t, entry, presetId, selected: selected === entry.item.id,
          starred: starredIds.has(entry.item.id), regionLabel, onLocate, onToggleStar,
        }))))
  }))
}

export function NearbyPlaces({
  t, url, row, scope, provider, language, onBack, onLocate,
  onNearbyMarkers, onSubscribeNearbyPick, onSampleElevations, onAskNearby, onTianditu, basemap,
}) {
  const initialPreset = defaultNearbyPreset(row)
  const [preset, setPreset] = React.useState(initialPreset)
  const [radius, setRadius] = React.useState(3000)
  const [state, setState] = React.useState({ busy: true })
  const [selected, setSelected] = React.useState(null)
  const [sortMode, setSortMode] = React.useState('group')
  const [filterText, setFilterText] = React.useState('')
  const [starredIds, setStarredIds] = React.useState(() => new Set())
  const [starredOnly, setStarredOnly] = React.useState(false)
  const [enabledGroups, setEnabledGroups] = React.useState(() => new Set())
  const [openBuckets, setOpenBuckets] = React.useState(() => presetOpenBuckets(initialPreset))
  const [elevations, setElevations] = React.useState(() => new Map())
  const [infoOpen, setInfoOpen] = React.useState(false)
  const [imagery, setImagery] = React.useState(null)
  const active = React.useRef(null)
  const bodyRef = React.useRef(null)
  const markers = React.useRef(onNearbyMarkers)
  markers.current = onNearbyMarkers
  const presetRef = React.useRef(preset)
  presetRef.current = preset
  const fitPending = React.useRef(true)
  const userTouchedGroups = React.useRef(false)

  const en = language === 'en'
  const isRiver = preset === 'water'
  const riverLine = Array.isArray(row?.reference_line) && row.reference_line.length >= 2 ? row.reference_line : null
  const corridorRing = React.useMemo(() => (riverLine ? buildRiverCorridorRing(riverLine, 800, 1200) : null), [riverLine])
  const title = row?.name || t(scope?.mode === 'polygon' ? 'places.nearbyAreaTitle' : 'places.nearbyPointTitle')
  const centerPoint = scope?.center ?? row?.coordinates
  const area = React.useMemo(() => {
    if (scope?.mode === 'polygon') return { ring: scope.ring }
    if (radius === 'corridor' && corridorRing) return { ring: corridorRing }
    return { center: centerPoint, radius: typeof radius === 'number' ? radius : 3000 }
  }, [scope, centerPoint, radius, corridorRing])
  const areaKey = JSON.stringify(area)

  const runSearch = React.useCallback(async () => {
    if (!area.ring && !area.center) return
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    setSelected(null)
    setElevations(new Map())
    setState({ busy: true })
    fitPending.current = true
    userTouchedGroups.current = false
    try {
      const data = await placeRequest(
        url, 'POST',
        { mode: 'nearbyAnalysis', preview: true, ...area, provider, language },
        controller.signal,
        partial => {
          if (controller.signal.aborted) return
          if (!userTouchedGroups.current) setEnabledGroups(presetEnabledGroups(partial.rows, presetRef.current))
          setState({ data: partial, streaming: true })
        },
      )
      if (controller.signal.aborted) return
      if (!userTouchedGroups.current) setEnabledGroups(presetEnabledGroups(data.rows, presetRef.current))
      setState({ data, streaming: false })
    } catch {
      if (!controller.signal.aborted) {
        markers.current?.([], { area: null })
        setState({ failed: true })
      }
    }
  }, [url, areaKey, provider, language])

  React.useEffect(() => {
    void runSearch()
    return () => { active.current?.abort() }
  }, [runSearch])

  React.useEffect(() => () => {
    active.current?.abort()
    markers.current?.([], { area: null })
  }, [])

  const allRows = state.data?.rows ?? []
  React.useEffect(() => {
    if (!isRiver || state.streaming || !allRows.length || !centerPoint || !onSampleElevations) return
    let cancelled = false
    const targets = allRows.filter(item => ['outfall', 'waste', 'industrial', 'farm', 'water'].includes(item.group))
    if (!targets.length) return
    void onSampleElevations(centerPoint, targets).then(map => {
      if (!cancelled && map?.size) setElevations(map)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [isRiver, state.streaming, allRows, centerPoint, onSampleElevations])

  const presetConfig = nearbyPresetConfig(preset)
  const groupCounts = React.useMemo(() => {
    const map = new Map()
    for (const item of allRows) map.set(item.group, 1 + (map.get(item.group) ?? 0))
    return presetConfig.order.filter(g => map.has(g)).map(g => [g, map.get(g)])
  }, [allRows, presetConfig])

  const enrichedAll = React.useMemo(() => allRows.map(item => ({
    item,
    riverMeters: isRiver ? distanceToRiverMeters([item.lon, item.lat], riverLine) : null,
    deltaH: isRiver ? elevations.get(item.id) : undefined,
  })), [allRows, isRiver, riverLine, elevations])

  const filteredEntries = React.useMemo(() => {
    const needle = filterText.trim().toLowerCase()
    return enrichedAll.filter(({ item }) => {
      if (!enabledGroups.has(item.group)) return false
      if (starredOnly && !starredIds.has(item.id)) return false
      if (!needle) return true
      const hay = `${item.name ?? ''} ${item.category ?? ''} ${item.detail ?? ''} ${nearbyAppearance(item.group, preset).label(t)}`.toLowerCase()
      return hay.includes(needle)
    })
  }, [enrichedAll, enabledGroups, starredOnly, starredIds, filterText, preset, t])

  const filteredRows = React.useMemo(() => filteredEntries.map(e => e.item), [filteredEntries])

  React.useEffect(() => {
    if (!state.data) return
    const fit = fitPending.current && (filteredRows.length > 0 || !state.streaming)
    if (fit) fitPending.current = false
    markers.current?.(filteredRows, { area, fit, preset })
  }, [state.data, state.streaming, filteredRows, areaKey, preset])

  React.useEffect(() => onSubscribeNearbyPick?.(id => {
    const match = allRows.find(item => item.id === id)
    if (!match) return
    setSelected(id)
    setStarredOnly(false)
    setEnabledGroups(prev => (prev.has(match.group) ? prev : new Set([...prev, match.group])))
    const bucket = nearbyPresetConfig(presetRef.current).buckets.find(b => b.groups.includes(match.group))
    if (bucket) setOpenBuckets(prev => ({ ...prev, [bucket.id]: true }))
    requestAnimationFrame(() => {
      bodyRef.current?.querySelector(`[data-nearby-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
  }), [onSubscribeNearbyPick, allRows])

  function changePreset(nextId) {
    if (nextId === preset) return
    setPreset(nextId)
    setStarredOnly(false)
    if (nextId !== 'water' && radius === 'corridor') setRadius(3000)
    if (nextId !== 'water' && sortMode === 'river') setSortMode('group')
    setOpenBuckets(presetOpenBuckets(nextId))
    if (allRows.length) setEnabledGroups(presetEnabledGroups(allRows, nextId))
  }

  async function showImagery() {
    setImagery('busy')
    const center = scope?.ring ? [0, 1].map(index => {
      const axis = scope.ring.map(point => point[index])
      return (Math.min(...axis) + Math.max(...axis)) / 2
    }) : centerPoint
    setImagery(await onTianditu(center))
  }

  const toggleGroup = group => {
    userTouchedGroups.current = true
    setEnabledGroups(prev => {
      const next = new Set(prev)
      if (next.has(group)) next.delete(group)
      else next.add(group)
      return next
    })
  }

  const toggleStar = id => setStarredIds(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    if (next.size === 0) setStarredOnly(false)
    return next
  })

  const showAllGroups = () => { setStarredOnly(false); setEnabledGroups(new Set(groupCounts.map(([group]) => group))) }
  const hiddenByGroup = allRows.filter(item => !enabledGroups.has(item.group)).length
  const isTianditu = Boolean(basemap && /天地图|tianditu/iu.test(basemap))
  const osmUsable = state.data?.sources?.osm?.status === 'ok'
  const anySourceWarn = state.data && Object.values(state.data.sources).some(info => info.status !== 'ok')
  const areaLabel = scope?.mode === 'polygon' ? t('places.nearbyAreaTitle')
    : radius === 'corridor' ? t('places.nearbyCorridorTitle') : `${radius / 1000} km`
  const selectedEntry = selected ? enrichedAll.find(entry => entry.item.id === selected) : null
  const amapProvider = state.data?.amapProvider || (provider === 'amap' ? provider : 'amap')

  return h('section', { className: 'mv-nearby-view', 'aria-label': t('places.nearby') },
    h('div', { className: 'mv-nearby-head' },
      h('div', { className: 'mv-nearby-top' },
        onBack && h('button', { type: 'button', className: 'mv-nearby-tool', onClick: onBack }, `← ${t('places.nearbyBack')}`),
        h('span', { className: 'mv-nearby-title', title }, title),
        h('div', { className: 'mv-nearby-top-actions' },
          filteredRows.length > 0 && onNearbyMarkers && h('button', {
            type: 'button', className: 'mv-nearby-tool',
            onClick: () => { setSelected(null); onNearbyMarkers(filteredRows, { area, fit: true, preset }) },
          }, t('places.nearbyOverview')),
          h('button', {
            type: 'button', className: 'mv-nearby-tool is-icon', 'aria-expanded': infoOpen,
            title: t('places.nearbyInfo'), 'aria-label': t('places.nearbyInfo'),
            onClick: () => setInfoOpen(open => !open),
          }, 'ⓘ'))),
      infoOpen && h('div', { className: 'mv-nearby-info' },
        row && placeDetails(t, row),
        h('span', null, t('places.nearbyCaution')),
        state.data?.limited && h('span', { className: 'mv-nearby-warn' }, t('places.nearbyLimitedHint')),
        osmUsable && h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noreferrer' },
          t('places.nearbyAttribution'))),
      h('div', { className: 'mv-nearby-row' },
        scope?.mode !== 'polygon' && h('div', { className: 'mv-nearby-seg', role: 'group', 'aria-label': t('places.nearbyRadius') },
          [1000, 3000, 5000].map(value => h('button', {
            key: value, type: 'button', 'aria-pressed': radius === value, disabled: state.busy,
            onClick: () => setRadius(value),
          }, `${value / 1000}km`)),
          isRiver && corridorRing && h('button', {
            key: 'corridor', type: 'button', 'aria-pressed': radius === 'corridor', disabled: state.busy,
            title: t('places.nearbyCorridorTitle'), onClick: () => setRadius('corridor'),
          }, t('places.nearbyCorridor'))),
        h('div', { className: 'mv-nearby-seg is-primary', role: 'group', 'aria-label': t('places.nearbyPresetLabel') },
          Object.values(NEARBY_PRESETS).map(item => h('button', {
            key: item.id, type: 'button', 'aria-pressed': preset === item.id,
            onClick: () => changePreset(item.id),
          }, item.label(t))))),
      h('div', { className: 'mv-nearby-row' },
        h('input', {
          type: 'search', className: 'mv-nearby-filter', value: filterText,
          placeholder: t('places.nearbyFilterPlaceholder'), 'aria-label': t('places.nearbyFilterPlaceholder'),
          onChange: event => setFilterText(event.target.value),
        }),
        h('div', { className: 'mv-nearby-seg', role: 'group' },
          h('button', { type: 'button', 'aria-pressed': sortMode === 'group', onClick: () => setSortMode('group') }, t('places.nearbySortGroup')),
          isRiver && riverLine
            ? h('button', { type: 'button', 'aria-pressed': sortMode === 'river', onClick: () => setSortMode('river') }, t('places.nearbySortRiver'))
            : h('button', { type: 'button', 'aria-pressed': sortMode === 'distance', onClick: () => setSortMode('distance') }, t('places.nearbySortDistance')))),
      groupCounts.length > 0 && h('div', { className: 'mv-nearby-chips', role: 'group', 'aria-label': t('places.nearbyLegend') },
        groupCounts.map(([group, count]) => {
          const { color, short, label } = nearbyAppearance(group, preset)
          const activeGroup = enabledGroups.has(group)
          return h('button', {
            key: group, type: 'button', className: 'mv-nearby-chip',
            style: { '--mv-swatch': color }, 'aria-pressed': activeGroup, title: label(t),
            onClick: () => toggleGroup(group),
          }, h('i', { 'aria-hidden': true }), short(t), h('b', null, count))
        }),
        starredIds.size > 0 && h('button', {
          type: 'button', className: 'mv-nearby-chip',
          style: { '--mv-swatch': '#d97706' }, 'aria-pressed': starredOnly,
          onClick: () => setStarredOnly(flag => !flag),
        }, '★ ', t('places.nearbyStarredFilter', { n: starredIds.size }))),
      h('div', { className: 'mv-nearby-status', role: 'status' },
        h('div', { className: 'mv-nearby-status-meta' },
          state.busy && h('span', null, t('places.busy')),
          state.streaming && h('span', null, t('places.nearbyStreaming')),
          state.failed && h('span', { className: 'mv-nearby-warn' }, t('places.nearbyFailed')),
          state.data && Object.entries(state.data.sources).map(([source, info]) => h('span', {
            key: source, className: info.status !== 'ok' ? 'mv-nearby-warn' : undefined,
          }, sourceSummary(t, source, info))),
          state.data?.limited && h('span', { className: 'mv-nearby-warn', title: t('places.nearbyLimitedHint') }, `⚠ ${t('places.nearbyLimited')}`),
          (state.failed || anySourceWarn) && h('button', { type: 'button', className: 'mv-place-link', disabled: state.busy || state.streaming, onClick: () => void runSearch() },
            t('places.nearbySearch'))),
        onTianditu && h('button', {
          type: 'button', className: 'mv-place-link', disabled: imagery === 'busy' || isTianditu,
          title: [basemap && t('places.nearbyBasemap', { name: basemap }), t('places.nearbyImageryDate')].filter(Boolean).join(' · '),
          onClick: showImagery,
        }, imagery === 'busy' ? t('places.busy')
          : ['unavailable', 'missing'].includes(imagery) ? t('places.nearbyImageryUnavailable')
          : isTianditu ? t('places.nearbyImageryActive') : t('places.nearbyImagery')))),
    selectedEntry && h(NearbyEntityDetail, {
      t, url, item: selectedEntry.item, riverMeters: selectedEntry.riverMeters, deltaH: selectedEntry.deltaH,
      refTitle: title, presetId: preset, amapProvider, language,
      starred: starredIds.has(selectedEntry.item.id),
      onToggleStar: toggleStar,
      onLocate: item => onLocate(item),
      onAskNearby,
      onClose: () => setSelected(null),
    }),
    h('div', { className: 'mv-nearby-body', ref: bodyRef },
      state.busy && h(NearbySkeleton),
      !state.busy && state.data && h(NearbyList, {
        t, entries: filteredEntries, totalCount: allRows.length, hiddenByGroup, presetId: preset, sortMode, openBuckets,
        onToggleBucket: id => setOpenBuckets(prev => ({ ...prev, [id]: !(prev[id] ?? true) })),
        selected, starredIds, regionLabel: row?.regionLabel,
        onLocate: item => { setSelected(item.id); onLocate(item) },
        onToggleStar: toggleStar,
        onShowAll: showAllGroups,
      })),
    state.data && allRows.length > 0 && h('div', { className: 'mv-nearby-foot' },
      h('div', { className: 'mv-nearby-top-actions' },
        isRiver && onAskNearby && filteredRows.length > 0 && h('button', {
          type: 'button', className: 'mv-nearby-tool is-accent',
          onClick: () => onAskNearby(buildNearbySpatialBrief({
            title, center: centerPoint, areaLabel, rows: filteredRows, starredIds, elevations, riverLine,
            compassOf: bearing => nearbyCompass(t, bearing),
            groupLabelOf: g => nearbyAppearance(g, preset).label(t), en,
          })),
        }, t('places.nearbyAskAi')),
        filteredRows.length > 0 && h('button', {
          type: 'button', className: 'mv-nearby-tool',
          onClick: () => exportNearbyCsv(t, title, filteredRows, preset, { starredIds, elevations, riverLine }),
        }, t('places.nearbyExportCsv')),
        (hiddenByGroup > 0 || starredOnly) && h('button', { type: 'button', className: 'mv-place-link', onClick: showAllGroups }, t('places.nearbyShowAllGroups'))),
      h('span', null, hiddenByGroup > 0
        ? t('places.nearbyHiddenNote', { n: hiddenByGroup })
        : `${filteredRows.length} / ${allRows.length}`)))
}
