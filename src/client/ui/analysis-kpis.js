/**
 * ui/analysis-kpis.js — concise 2–3 KPI summary tiles for each spatial analysis
 * result card (profile, earthwork, flood, sunlight, skyline, clip).
 */
import React from 'react'

const h = React.createElement

export function renderAnalysisKpis({ operation, result, profile, showProfile, t, formatDistance, formatHeight, analysisMetric }) {
  if (!operation || !result) return null
  const items = []
  if (operation === 'profile') {
    const stats = result.stats ?? {}
    items.push({ label: t('analysis.length'), value: formatDistance(result.length_m ?? 0), accent: true })
    items.push({ label: t('analysis.relief'), value: formatHeight(stats.relief_m ?? 0) })
    if (showProfile) items.push({ label: t('profile.slopeMax'), value: `${analysisMetric(profile.slope.max_abs_pct)}%` })
  } else if (operation === 'earthwork') {
    if (Number.isFinite(result.design_height)) {
      items.push({ label: t('earthwork.cut'), value: `${analysisMetric(result.cut_m3, 1)} m³`, accent: true })
      items.push({ label: t('earthwork.fill'), value: `${analysisMetric(result.fill_m3, 1)} m³` })
      items.push({ label: t('earthwork.net_cut'), value: `${analysisMetric(result.net_cut_m3, 1)} m³` })
    } else {
      items.push({ label: t('earthwork.surface'), value: `${analysisMetric(result.terrain_surface_m2, 1)} m²`, accent: true })
      items.push({ label: t('earthwork.footprint'), value: `${analysisMetric(result.footprint_m2, 1)} m²` })
      items.push({ label: t('earthwork.coverage'), value: `${analysisMetric((result.coverage_ratio ?? 0) * 100, 1)}%` })
    }
  } else if (operation === 'flood') {
    items.push({ label: t('analysis.waterHeight'), value: formatHeight(result.water_height ?? 0), accent: true })
    items.push({ label: t('analysis.inundatedRatio'), value: `${analysisMetric((result.inundated_ratio ?? 0) * 100, 1)}%` })
    items.push({ label: t('analysis.depthMax'), value: formatHeight(result.depth_max_m ?? 0) })
  } else if (operation === 'sunlight') {
    items.push({ label: t('analysis.altitude'), value: `${analysisMetric(result.sun?.altitude_deg, 1)}°`, accent: true })
    items.push({ label: t('analysis.azimuth'), value: `${analysisMetric(result.sun?.azimuth_deg, 1)}°` })
  } else if (operation === 'skyline') {
    items.push({ label: t('analysis.skylineAngle'), value: `${analysisMetric(result.max_angle_deg, 2)}°`, accent: true })
    items.push({ label: t('analysis.skylineDistance'), value: formatDistance(result.max_distance_m ?? 0) })
  } else if (operation === 'clip') {
    items.push({ label: t('analysis.clipHeight'), value: formatHeight(result.height ?? 0), accent: true })
    items.push({
      label: t('analysis.clipKeep'),
      value: result.keep === 'above' ? t('analysis.clipKeepAbove') : t('analysis.clipKeepBelow'),
    })
  }
  if (items.length === 0) return null
  return h(
    'div',
    { key: 'kpis', className: `mv-analysis-kpis${items.length === 3 ? ' cols-3' : ''}` },
    ...items.map((item, idx) =>
      h(
        'div',
        { key: idx, className: `mv-analysis-kpi${item.accent ? ' is-accent' : ''}` },
        h('span', { title: item.label }, item.label),
        h('b', { title: item.value }, item.value),
      ),
    ),
  )
}
