const WATER_NAME_RE = /河|江|湖|溪|渠|水库|排污|水源/u

export const NEARBY_PRESETS = {
  general: {
    id: 'general',
    label: t => t('places.nearbyPresetGeneral'),
    order: ['industrial', 'water', 'waste', 'outfall', 'farm', 'company', 'built', 'transport', 'context'],
    defaultVisible: new Set(['industrial', 'water', 'waste', 'outfall', 'farm', 'company', 'built', 'transport']),
    badgeGroups: new Set(['industrial', 'water', 'waste', 'outfall', 'farm', 'built', 'transport']),
    buckets: [
      { id: 'facilities', label: t => t('places.nearbyBucketFacilities'), groups: ['industrial', 'waste', 'outfall', 'farm'], defaultOpen: true },
      { id: 'water', label: t => t('places.nearbyBucketWater'), groups: ['water'], defaultOpen: true },
      { id: 'company', label: t => t('places.nearbyBucketCompany'), groups: ['company'], defaultOpen: true },
      { id: 'public', label: t => t('places.nearbyBucketPublic'), groups: ['built', 'transport', 'context'], defaultOpen: true },
    ],
  },
  water: {
    id: 'water',
    label: t => t('places.nearbyPresetWater'),
    order: ['outfall', 'waste', 'industrial', 'farm', 'water', 'company', 'built', 'transport', 'context'],
    defaultVisible: new Set(['outfall', 'waste', 'industrial', 'farm', 'water', 'company']),
    badgeGroups: new Set(['outfall', 'waste', 'industrial', 'farm', 'water']),
    buckets: [
      { id: 'facilities', label: t => t('places.nearbyBucketFacilities'), groups: ['outfall', 'waste', 'industrial', 'farm'], defaultOpen: true },
      { id: 'water', label: t => t('places.nearbyBucketWater'), groups: ['water'], defaultOpen: true },
      { id: 'company', label: t => t('places.nearbyBucketCompany'), groups: ['company'], defaultOpen: false },
      { id: 'context', label: t => t('places.nearbyBucketContext'), groups: ['built', 'transport', 'context'], defaultOpen: false },
    ],
  },
}

const nearbyGroups = {
  outfall: { label: t => t('places.nearbyOutfall'), short: t => t('places.nearbyOutfallShort'), color: '#dc2626', size: 28 },
  waste: { label: t => t('places.nearbyWaste'), short: t => t('places.nearbyWasteShort'), color: '#9333ea', size: 28 },
  industrial: { label: t => t('places.nearbyIndustrial'), short: t => t('places.nearbyIndustrialShort'), color: '#2563eb', size: 26 },
  farm: { label: t => t('places.nearbyFarm'), short: t => t('places.nearbyFarmShort'), color: '#059669', size: 26 },
  water: { label: t => t('places.nearbyWater'), short: t => t('places.nearbyWaterShort'), color: '#0891b2', size: 26 },
  company: { label: t => t('places.nearbyCompany'), short: t => t('places.nearbyCompanyShort'), color: '#d97706', size: 13 },
  built: { label: t => t('places.nearbyBuilt'), short: t => t('places.nearbyBuiltShort'), color: '#78716c', size: 24 },
  transport: { label: t => t('places.nearbyTransport'), short: t => t('places.nearbyTransportShort'), color: '#db2777', size: 24 },
  context: { label: t => t('places.nearbyContext'), short: t => t('places.nearbyContextShort'), color: '#64748b', size: 11 },
}

const COMPASS_LABELS = [
  t => t('places.nearbyDirN'), t => t('places.nearbyDirNE'), t => t('places.nearbyDirE'), t => t('places.nearbyDirSE'),
  t => t('places.nearbyDirS'), t => t('places.nearbyDirSW'), t => t('places.nearbyDirW'), t => t('places.nearbyDirNW'),
]

export function nearbyPresetConfig(presetId) {
  return NEARBY_PRESETS[presetId] ?? NEARBY_PRESETS.general
}

export function defaultNearbyPreset(row) {
  if (row?.reference_point === 'mapped_crossing' || WATER_NAME_RE.test(row?.name ?? '')) return 'water'
  return 'general'
}

export function nearbyAppearance(group, presetId = 'water') {
  const base = nearbyGroups[group] ?? nearbyGroups.context
  const preset = nearbyPresetConfig(presetId)
  const isBadge = preset.badgeGroups.has(group)
  const tier = isBadge ? (group === 'water' ? 'water' : 'high') : 'low'
  return { ...base, tier, size: isBadge ? base.size : Math.min(base.size, 13) }
}

export function nearbyCompass(t, bearing) {
  if (!Number.isFinite(bearing)) return ''
  const index = Math.round(((bearing % 360) + 360) % 360 / 45) % 8
  return COMPASS_LABELS[index](t)
}

export function nearbyDistanceText(meters) {
  if (!Number.isFinite(meters)) return ''
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${meters} m`
}

export function shortNearbyAddress(detail, regionLabel) {
  if (!detail) return ''
  let text = detail.trim()
  if (regionLabel) {
    const prefix = regionLabel.trim()
    if (text.startsWith(prefix)) text = text.slice(prefix.length).replace(/^\s*·\s*/u, '')
  }
  const parts = text.split(/\s*·\s*/u).filter(Boolean)
  return parts.length > 2 ? parts.slice(-2).join(' · ') : text
}
