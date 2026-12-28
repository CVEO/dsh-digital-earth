import React from 'react'
import { placeRequest, providerLabel } from './place-providers.js'
import { nearbyAppearance, nearbyCompass, nearbyDistanceText } from '../nearby-appearance.js'
import { buildEntityLookupBrief, formatElevationDiff } from '../nearby-water-audit.js'

const h = React.createElement
const poiDetailCache = new Map()

const OSM_KEY_LABELS = {
  operator: ['运营方', 'Operator'],
  brand: ['品牌', 'Brand'],
  website: ['官网', 'Website'],
  'contact:website': ['官网', 'Website'],
  phone: ['电话', 'Phone'],
  'contact:phone': ['电话', 'Phone'],
  'addr:full': ['地址', 'Address'],
  'addr:street': ['道路', 'Street'],
  industrial: ['工业类型', 'Industrial'],
  man_made: ['设施类型', 'Facility'],
  waterway: ['水系类型', 'Waterway'],
  landuse: ['用地类型', 'Landuse'],
  building: ['建筑用途', 'Building'],
  office: ['办公类型', 'Office'],
  amenity: ['公共设施', 'Amenity'],
  description: ['描述', 'Description'],
  note: ['备注', 'Note'],
  wikidata: ['Wikidata', 'Wikidata'],
}

function formatAmapType(typeLabel) {
  if (!typeLabel) return ''
  return [...new Set(typeLabel.split(';').map(part => part.trim()).filter(Boolean))].join(' · ')
}

function safeHttpUrl(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return /^https?:\/\/\S+$/i.test(trimmed) ? trimmed : null
}

function detailRow(label, content) {
  if (!content) return null
  return h('div', { className: 'mv-nearby-detail-row' },
    h('dt', null, label),
    h('dd', null, content))
}

export function NearbyEntityDetail({
  t, url, item, riverMeters, deltaH, refTitle, presetId, amapProvider,
  language, starred, onToggleStar, onLocate, onAskNearby, onClose,
}) {
  const [live, setLive] = React.useState(null)
  const [loading, setLoading] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  const en = language === 'en'

  React.useEffect(() => {
    setCopied(false)
    if (!item?.poiId || !amapProvider || !url) {
      setLive(null)
      setLoading(false)
      return
    }
    const cacheKey = `${amapProvider}:${item.poiId}`
    if (poiDetailCache.has(cacheKey)) {
      setLive(poiDetailCache.get(cacheKey))
      setLoading(false)
      return
    }
    const controller = new AbortController()
    setLive(null)
    setLoading(true)
    placeRequest(url, 'POST', {
      poiId: item.poiId, provider: amapProvider, singleProvider: true, enhanced: true, language,
    }, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return
        const found = data?.results?.[0] ?? null
        poiDetailCache.set(cacheKey, found)
        if (poiDetailCache.size > 128) poiDetailCache.delete(poiDetailCache.keys().next().value)
        setLive(found)
      })
      .catch(() => {})
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [item?.id, item?.poiId, amapProvider, url, language])

  if (!item) return null

  const { color, label, short } = nearbyAppearance(item.group, presetId)
  const name = item.name || `${t('places.nearbyFeature')} · ${item.category || label(t)}`
  const merged = live ? { ...item, ...live, name: live.name || name } : { ...item, name }
  const compass = nearbyCompass(t, item.bearing)
  const distText = [nearbyDistanceText(item.meters), compass].filter(Boolean).join(' · ')
  const elevBadge = formatElevationDiff(t, deltaH)
  const typeText = formatAmapType(merged.typeLabel) || item.category || label(t)
  const addrText = merged.detail || merged.address || ''
  const telText = merged.tel || merged.osmTags?.phone || merged.osmTags?.['contact:phone'] || ''
  const tagText = [merged.tags, merged.aliases?.length ? merged.aliases.join(' / ') : ''].filter(Boolean).join(' · ')
  const coordText = [item.lon, item.lat].every(Number.isFinite) ? `${item.lon.toFixed(5)}, ${item.lat.toFixed(5)}` : ''
  const sourceName = item.mergedSources?.length === 2
    ? `${providerLabel(t, 'amap')} + OSM`
    : item.source === 'osm' ? 'OSM' : providerLabel(t, 'amap')

  const osmEntries = merged.osmTags
    ? Object.entries(merged.osmTags).filter(([k]) => !['phone', 'contact:phone'].includes(k))
    : []

  async function copyCoord() {
    if (!coordText || !navigator?.clipboard?.writeText) return
    try {
      await navigator.clipboard.writeText(coordText)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {}
  }

  return h('section', {
    className: 'mv-nearby-detail',
    style: { '--mv-swatch': color },
    'aria-label': t('places.nearbyDetailTitle'),
  },
    h('div', { className: 'mv-nearby-detail-head' },
      h('span', { className: 'mv-nearby-detail-dot', 'aria-hidden': true }),
      h('strong', { title: name }, name),
      onToggleStar && h('button', {
        type: 'button', className: 'mv-nearby-star', 'aria-pressed': starred,
        title: t(starred ? 'places.nearbyUnstar' : 'places.nearbyStar'),
        'aria-label': `${t(starred ? 'places.nearbyUnstar' : 'places.nearbyStar')} · ${name}`,
        onClick: () => onToggleStar(item.id),
      }, starred ? '★' : '☆'),
      h('button', {
        type: 'button', className: 'mv-nearby-tool is-icon',
        title: t('places.nearbyDetailClose'), 'aria-label': t('places.nearbyDetailClose'),
        onClick: onClose,
      }, '×')),
    h('div', { className: 'mv-nearby-audit-row' },
      h('span', { className: 'mv-nearby-tag' }, short(t)),
      distText && h('span', { className: 'mv-nearby-badge is-up' }, distText),
      Number.isFinite(riverMeters) && h('span', { className: 'mv-nearby-badge is-river' },
        t('places.nearbyRiverDist', { dist: nearbyDistanceText(riverMeters) })),
      elevBadge && h('span', { className: `mv-nearby-badge is-${elevBadge.kind === 'up' ? 'up' : 'down'}` }, elevBadge.text),
      h('span', { className: 'mv-nearby-badge is-down' }, sourceName)),
    loading && h('div', { className: 'mv-nearby-detail-loading', role: 'status' }, t('places.nearbyDetailLoading')),
    h('dl', { className: 'mv-nearby-detail-grid' },
      detailRow(t('places.nearbyDetailType'), typeText),
      detailRow(t('places.nearbyDetailAddr'), addrText),
      detailRow(t('places.nearbyDetailArea'), merged.businessArea),
      detailRow(t('places.nearbyDetailTel'), telText),
      detailRow(t('places.nearbyDetailHours'), merged.openHours),
      detailRow(t('places.nearbyDetailTags'), tagText),
      osmEntries.length > 0 && detailRow(t('places.nearbyDetailOsm'),
        h('span', { className: 'mv-nearby-detail-osm' },
          osmEntries.map(([key, value]) => {
            const kLabel = (OSM_KEY_LABELS[key] ?? [key, key])[en ? 1 : 0]
            const href = safeHttpUrl(value)
            return h('span', { key, className: 'mv-nearby-detail-kv' },
              `${kLabel}: `,
              href ? h('a', { href, target: '_blank', rel: 'noreferrer' }, value) : value)
          }))),
      coordText && detailRow(t('places.nearbyDetailCoord'),
        h('span', { className: 'mv-nearby-detail-coord' },
          h('code', null, coordText),
          h('button', { type: 'button', className: 'mv-place-link', onClick: copyCoord },
            copied ? t('places.nearbyDetailCopied') : t('places.nearbyDetailCopy'))))),
    h('div', { className: 'mv-nearby-detail-actions' },
      onAskNearby && h('button', {
        type: 'button', className: 'mv-nearby-tool is-accent',
        onClick: () => onAskNearby(buildEntityLookupBrief({
          item, detail: live, refTitle, riverMeters, deltaH, compass,
          groupLabel: label(t), en,
        })),
      }, t('places.nearbyDetailAskAi')),
      onLocate && h('button', {
        type: 'button', className: 'mv-nearby-tool',
        onClick: () => onLocate({ ...item, name }),
      }, t('places.nearbyDetailFly')),
      item.sourceUrl && h('a', {
        className: 'mv-nearby-tool', href: item.sourceUrl, target: '_blank', rel: 'noreferrer',
      }, t('places.nearbyDetailSource')),
      item.osmUrl && item.osmUrl !== item.sourceUrl && h('a', {
        className: 'mv-nearby-tool', href: item.osmUrl, target: '_blank', rel: 'noreferrer',
      }, 'OSM ↗')))
}
