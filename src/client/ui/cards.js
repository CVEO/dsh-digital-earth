import { FeatureHighlight } from './feature-highlight.js'
import { shaderThumbnail as thumb } from './shader-thumbnail.js'
import { EARTHWORK_COLORS } from '../analysis/earthwork-preview.js'
import { TerrainEffectControls } from './terrain-effect-controls.js'
/**
 * ui/cards.js — authored module of the Digital Earth client half.
 *
 * Motion-move target of the v1.x client.js monolith: the artifact is rebuilt with
 * `npm run build:client` and client.js is never edited by hand.
 */
import React from 'react'
import { formatDistance, formatHeight } from '../format.js'
import { profileCsv, profileMetrics, profileSvg } from '../analysis/profile-metrics.js'
import { SHADER_PRIMARY_PRESETS } from '../shader/presets.js'
import { eligibleShaderLayers } from './workbench-wiring.js'
import { ElevationLegend, elevationSliderBounds, useShaderElevation } from './shader-elevation.js'
import { AnalysisProfileChart, ProfileChartDialog, profileChartLabels } from './profile-chart.js'
import { downloadText } from '../scene/download.js'
import { ResizeHandle, usePanelResize } from './resizable.js'
import { mergeRefs, useFloatingWindow } from './floating.js'
import { renderAnalysisKpis } from './analysis-kpis.js'

const h = React.createElement

    //#region analysis card ----------------------------------------------------

    const analysisMetric = (value, digits = 1) =>
      typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—'

    /** Floating result card for the single active analysis. */
    function AnalysisCard({ state, t, onClose, hoverIndex = null, onHover, onStartProfile, embedded = false, forceFloat = false, onFloatingChange }) {
      const [open, setOpen] = React.useState(true)
      const [chartOpen, setChartOpen] = React.useState(false)
      const resize = usePanelResize({
        storageKey: 'analysis',
        widthDirection: 'right',
        initialWidth: null,
        minWidth: 240,
        maxWidth: 680,
        initialHeight: null,
        minHeight: 180,
        maxHeight: 680,
      })
      const operation = state?.operation
      const titleText = operation ? t(`analysis.title.${operation}`) : ''
      const floating = useFloatingWindow({
        storageKey: 'analysis',
        title: titleText,
        t,
        forceFloat,
        restoreSaved: false,
        hasExplicitWidth: Boolean(resize.size.width),
      })
      React.useEffect(() => {
        onFloatingChange?.(floating.moved)
      }, [floating.moved, onFloatingChange])
      if (!state || !state.result) return null
      const result = state.result
      const cardStyle = embedded
        ? undefined
        : floating.moved
          ? { ...floating.style, ...resize.style }
          : { ...floating.style, height: resize.style?.height, maxHeight: resize.style?.maxHeight }
      const profile = operation === 'profile' ? profileMetrics(result.points, { includeDesign: false }) : null
      const showProfile = Boolean(profile && profile.valid_count >= 2)
      // v1.5.2: the chart is the first thing in the body (the stats below used to
      // push it out of the card), the source row pins the single height source of
      // this run, and at most two warnings explain any approximation.
      const heightSource =
        typeof result.height_source === 'string' && result.height_source !== '' ? result.height_source : null
      const warningCodes = (Array.isArray(result.warnings) ? result.warnings : [])
        .filter((code) => typeof code === 'string' && code.trim() !== '')
        .slice(0, 2)
      const warningKeyByCode = {
        surface_height_from_tiles: 'profile.warning.tilesSurface',
        tiles_height_unavailable: 'profile.warning.tilesUnavailable',
        rendered_terrain_resolution: 'earthwork.loadedResolution',
        terrain_height_unavailable: 'profile.warning.terrainUnavailable',
        sample_budget_truncated: 'profile.warning.budgetTruncated',
      }
      const warningLabels = warningCodes.map((code) => (warningKeyByCode[code] ? t(warningKeyByCode[code]) : code))
      const chartBlock =
        operation === 'profile'
          ? showProfile
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'profile-chart-thumb',
                  title: t('profile.expandChart'),
                  'aria-label': t('profile.expandChart'),
                  onClick: () => setChartOpen(true),
                },
                h(AnalysisProfileChart, { points: result.points, t, hoverIndex, onHover }),
                h('span', { className: 'profile-chart-hint' }, t('profile.expandChart')),
              )
            : h(AnalysisProfileChart, { points: result.points, t, hoverIndex, onHover })
          : null
      const rows = []
      const row = (key, label, value) =>
        rows.push(h('div', { key, className: 'stat' }, h('span', null, label), h('b', null, value)))
      if (operation === 'profile') {
        const stats = result.stats ?? {}
        row('length', t('analysis.length'), formatDistance(result.length_m ?? 0))
        if (showProfile) {
          row('surfaceLength', t('profile.surfaceLength'), formatDistance(profile.length_3d_m))
          row('startEnd', t('profile.startEndHeight'), `${formatHeight(profile.start_height_m)} → ${formatHeight(profile.end_height_m)}`)
          const net = profile.net_elevation_m ?? 0
          row('netChange', t('profile.netChange'), `${net >= 0 ? '+' : ''}${formatHeight(net)}`)
        }
        row('min', t('analysis.minHeight'), formatHeight(stats.min_height ?? 0))
        row('max', t('analysis.maxHeight'), formatHeight(stats.max_height ?? 0))
        row('relief', t('analysis.relief'), formatHeight(stats.relief_m ?? 0))
        row('gain', t('analysis.gain'), formatHeight(stats.gain_m ?? 0))
        row('loss', t('analysis.loss'), formatHeight(stats.loss_m ?? 0))
        if (showProfile) {
          row('slopeMean', t('profile.slopeMean'), `${analysisMetric(profile.slope.mean_abs_pct)}%`)
          row(
            'slopeMax',
            t('profile.slopeMax'),
            `${analysisMetric(profile.slope.max_abs_pct)}% · ${formatDistance(profile.slope.max_at_m ?? 0)}`,
          )
        }
        row('samples', t('analysis.samples'), `${result.samples ?? 0}`)
        if (Array.isArray(result.from) && Array.isArray(result.to) && result.from.length >= 2 && result.to.length >= 2) {
          row(
            'endpoints',
            t('profile.endpoints'),
            `${Number(result.from[0]).toFixed(4)}, ${Number(result.from[1]).toFixed(4)} → ${Number(result.to[0]).toFixed(4)}, ${Number(result.to[1]).toFixed(4)}`,
          )
        }
      } else if (operation === 'earthwork') {
        const zones = Number.isFinite(result.design_height) ? ['cut', 'fill', 'level', 'missing'] : ['level', 'missing']
        row('legend', t('earthwork.legend'), zones.map(zone => h('span', { key: zone, style: { whiteSpace: 'nowrap', marginInlineEnd: '0.4em' } },
          h('span', { 'aria-hidden': true, style: { color: EARTHWORK_COLORS[zone] } }, '■ '),
          t(`earthwork.zone.${zone === 'level' && Number.isFinite(result.design_height) ? 'equal' : zone}`))))
        row('datum', t('earthwork.datum'), t('earthwork.ellipsoid'))
        row('footprint', t('earthwork.footprint'), `${analysisMetric(result.footprint_m2, 2)} m²`)
        row('surface', t('earthwork.surface'), `${analysisMetric(result.terrain_surface_m2, 2)} m²`)
        row('coverage', t('earthwork.coverage'), `${analysisMetric(result.coverage_ratio * 100, 1)}%`)
        row('missing', t('flood.unknownArea'), `${analysisMetric(result.missing_m2, 2)} m²`)
        row('samples', t('analysis.samples'), `${result.samples_with_data} / ${result.samples_total}`)
        row('edge', t('earthwork.spacing'), formatDistance(result.max_edge_m))
        if (Number.isFinite(result.design_height)) {
          row('design', t('earthwork.design'), formatHeight(result.design_height))
          for (const key of ['cut', 'fill', 'net_cut']) row(key, t(`earthwork.${key}`), `${analysisMetric(result[`${key}_m3`], 2)} m³`)
        }
      } else if (operation === 'flood') {
        row('water', t('analysis.waterHeight'), formatHeight(result.water_height ?? 0))
        row('area', t('analysis.area'), `${analysisMetric(result.area_km2, 3)} km²`)
        row('inundated', t('analysis.inundated'), `${analysisMetric(result.inundated_km2, 3)} km²`)
        row('ratio', t('analysis.inundatedRatio'), `${analysisMetric((result.inundated_ratio ?? 0) * 100, 1)}%`)
        row('depthMax', t('analysis.depthMax'), formatHeight(result.depth_max_m ?? 0))
        row('depthMean', t('analysis.depthMean'), formatHeight(result.depth_mean_m ?? 0))
        row(
          'samples',
          t('analysis.inundatedSamples'),
          `${result.samples_inundated ?? 0} / ${result.samples_with_data ?? 0}`,
        )
        if (typeof result.coverage_ratio === 'number') {
          row(
            'coverage',
            t('flood.coverage'),
            `${analysisMetric(result.coverage_ratio * 100, 1)}% (${result.samples_with_data ?? 0}/${result.samples_total ?? result.samples_with_data ?? 0})`,
          )
        }
        if (typeof result.unknown_km2 === 'number' && result.unknown_km2 > 0) {
          row('unknownArea', t('flood.unknownArea'), `${analysisMetric(result.unknown_km2, 3)} km²`)
        }
        const region = result.region ?? {}
        row(
          'region',
          t('analysis.region'),
          `${analysisMetric(region.west, 2)}, ${analysisMetric(region.south, 2)} – ${analysisMetric(region.east, 2)}, ${analysisMetric(region.north, 2)}`,
        )
      } else if (operation === 'sunlight') {
        let dateText = String(result.datetime ?? '')
        try {
          dateText = new Date(result.datetime).toLocaleString()
        } catch {
          /* keep the raw ISO text */
        }
        row('datetime', t('analysis.datetime'), dateText)
        row('altitude', t('analysis.altitude'), `${analysisMetric(result.sun?.altitude_deg, 2)}°`)
        row('azimuth', t('analysis.azimuth'), `${analysisMetric(result.sun?.azimuth_deg, 2)}°`)
        row('shadows', t('analysis.shadows'), result.shadows_enabled ? t('analysis.shadowsOn') : t('analysis.shadowsOff'))
        row('daylight', t('analysis.daylight'), result.night ? t('analysis.night') : t('analysis.day'))
      } else if (operation === 'skyline') {
        row('angle', t('analysis.skylineAngle'), `${analysisMetric(result.max_angle_deg, 2)}°`)
        row('distance', t('analysis.skylineDistance'), formatDistance(result.max_distance_m ?? 0))
        row('eye', t('analysis.skylineEye'), formatHeight(result.eye_height_m ?? 0))
        row('samples', t('analysis.samples'), `${result.samples ?? 0}`)
      } else if (operation === 'clip') {
        row('height', t('analysis.clipHeight'), formatHeight(result.height ?? 0))
        row(
          'keep',
          t('analysis.clipKeep'),
          result.keep === 'above' ? t('analysis.clipKeepAbove') : t('analysis.clipKeepBelow'),
        )
        row('planes', t('analysis.clipPlanes'), `${result.planes ?? 1}`)
      }
      const kpiStrip = renderAnalysisKpis({ operation, result, profile, showProfile, t, formatDistance, formatHeight, analysisMetric })
      if (kpiStrip) rows.unshift(kpiStrip)
      return h(
        'div',
        {
          className: `mv-card mv-analysis ${floating.className}${embedded ? ' in-dock' : ''}`,
          ref: mergeRefs(floating.ref, resize.ref),
          style: cardStyle,
          role: 'region',
          'aria-label': t(`analysis.title.${operation}`),
          ...floating.panelProps,
        },
        h(
          'header',
          floating.headerProps,
          floating.dragHandle,
          h('span', { className: 'title' }, t(`analysis.title.${operation}`)),
          floating.resetButton,
          h(
            'button',
            {
              type: 'button',
              className: 'mv-icon-btn',
              title: open ? t('analysis.collapse') : t('analysis.expand'),
              'aria-label': open ? t('analysis.collapse') : t('analysis.expand'),
              'aria-expanded': open,
              onClick: () => setOpen(!open),
            },
            open ? '▾' : '▸',
          ),
          h(
            'button',
            { type: 'button', className: 'mv-icon-btn', title: t('analysis.close'), 'aria-label': t('analysis.close'), onClick: onClose },
            '✕',
          ),
        ),
        floating.liveRegion,
        open || embedded
          ? h(
              'div',
              { className: 'body' },
              chartBlock,
              heightSource
                ? h(
                    'div',
                    { key: 'source', className: 'stat' },
                    h('span', null, t('analysis.source')),
                    h('b', null, t(`analysis.source.${heightSource}`)),
                  )
                : null,
              warningCodes.length > 0
                ? h(
                    'p',
                    { key: 'warnings', className: 'warnings', title: warningCodes.join(' · ') },
                    `${t('analysis.warnings')}: ${warningLabels.join(' · ')}`,
                  )
                : null,
              state.layerName
                ? h('div', { className: 'layer', title: state.layerName }, `${t('analysis.layer')}: ${state.layerName}`)
                : null,
              ...rows,
              showProfile
                ? h(
                    'div',
                    { key: 'profile-tools', className: 'profile-tools' },
                    h(
                      'div',
                      { className: 'profile-row' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'mv-cta',
                          onClick: () =>
                            downloadText(`elevation-profile-${Date.now()}.csv`, profileCsv(profile), 'text/csv;charset=utf-8'),
                        },
                        t('profile.exportCsv'),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'mv-cta',
                          onClick: () =>
                            downloadText(
                              `elevation-profile-${Date.now()}.svg`,
                              profileSvg(profile, profileChartLabels(t)),
                              'image/svg+xml',
                            ),
                        },
                        t('profile.exportSvg'),
                      ),
                      typeof onStartProfile === 'function'
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'mv-cta primary',
                              title: t('analysis.redrawProfileHint'),
                              onClick: () => onStartProfile(),
                            },
                            t('analysis.redrawProfile'),
                          )
                        : null,
                      typeof onClose === 'function'
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'mv-cta danger',
                              title: t('profile.clear'),
                              onClick: onClose,
                            },
                            t('profile.clear'),
                          )
                        : null,
                    ),
                    h('p', { className: 'profile-note' }, t('profile.hoverChartHint')),
                  )
                : embedded && typeof onClose === 'function'
                  ? h(
                      'div',
                      { key: 'analysis-actions', className: 'mv-analysis-actions' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'mv-cta danger',
                          title: t('layers.analysisClear'),
                          onClick: onClose,
                        },
                        t('layers.analysisClear'),
                      ),
                    )
                  : null,
              h('p', { className: 'hint' }, t('analysis.hint')),
            )
          : null,
        chartOpen && showProfile
          ? h(ProfileChartDialog, { key: 'chart-dialog', metrics: profile, t, onClose: () => setChartOpen(false) })
          : null,
        h(ResizeHandle, {
          axis: 'height',
          edge: 'bottom',
          label: t('resize.height'),
          value: resize.size.height,
          onPointerDown: resize.beginHeight,
          onKeyDown: resize.keyHeight,
          min: resize.minHeight,
          max: resize.maxHeight,
        }),
        floating.moved
          ? h(ResizeHandle, {
              axis: 'corner',
              edge: 'corner',
              label: t('resize.size'),
              value: resize.size.width,
              onPointerDown: resize.beginCorner,
              onKeyDown: resize.keyWidth,
              min: resize.minWidth,
              max: resize.maxWidth,
            })
          : null,
      )
    }
    //#endregion analysis card

    //#region shader workbench ------------------------------------------------
    /**
     * B3 workbench: a compact floating card. It can pick a visible layer, one or up
     * to three of the five presets (D-17 stacking) and their bounded parameters; it
     * never edits GLSL. v1.6 second pass: readable solid card, at-a-glance preset
     * thumbnails, explicit target layer, ordered stack controls, sliders with an
     * optional live preview and a press-to-compare original view.
     */
    function ShaderWorkbench({
      t,
      layers,
      form,
      active,
      target,
      getScene,
      onClose,
      onLayer,
      onPreset,
      terrainEffect, terrainRange, terrainCommand, terrainSupported, initialSurface, floodLevel, imageryLayer, imageryTone, onTone,
      onPresetMove,
      onField,
      onPreview,
      onCompare,
      onApply,
      onApplyAll,
      onLoadEntry,
      onSyncEntry,
      onResetEntry,
      onResetLayer,
      onResetAll,
    }) {
      const resize = usePanelResize({
        storageKey: 'shader',
        widthDirection: 'right',
        initialWidth: 340,
        minWidth: 260,
        maxWidth: 720,
        minHeight: 220,
        maxHeight: 760,
      })
      const floating = useFloatingWindow({
        storageKey: 'shader',
        title: t('shader.title'),
        t,
        restoreSaved: false,
        hasExplicitWidth: Boolean(resize.size.width),
      })
      const visibleLayers = layers.filter((layer) => layer.visible)
      const { eligible: eligibleLayers, skippedGaussian: skippedGaussianCount } = eligibleShaderLayers(layers)
      const eligibleCount = eligibleLayers.length
      // form.preset is a string for one preset or an ordered array for a stack;
      // the helper keeps the rest of the card stack-agnostic.
      const selectedPresets = Array.isArray(form.preset) ? form.preset : [form.preset]
      const presetLabel = (value) =>
        (Array.isArray(value) ? value : [value]).map((item) => t(`shader.preset.${item}`)).join(' + ')
      const [surface, setSurface] = React.useState(() => initialSurface ?? (layers.length ? 'model' : 'terrain'))
      const [live, setLive] = React.useState(true)
      const [comparing, setComparing] = React.useState(false)
      const comparingRef = React.useRef(false)
      // Leaving the card must never leave the layer in "original look" mode.
      React.useEffect(
        () => () => {
          if (comparingRef.current) onCompare(false)
        },
        [],
      )
      const targetName = target?.layer?.name ?? ''
      const elevation = useShaderElevation(surface === 'model' ? target : null, getScene)
      const automaticRange = form.minHeight === '' && form.maxHeight === ''
      // An early Apply may precede the first depth samples. Refresh only the
      // matching automatic effect when that target's samples become available.
      React.useEffect(() => {
        const entry = active.find((item) => item.layerId === target?.layer?.id)
        if (elevation.range?.source === 'visible_surface' && automaticRange &&
            entry && entry.params?.min_height == null && entry.params?.max_height == null &&
            JSON.stringify(entry.preset) === JSON.stringify(form.preset)) onPreview()
      }, [elevation.range])
      const currentDepth = Math.min(500, Math.max(0.5, ((elevation.range?.maximum ?? 200) - (elevation.range?.minimum ?? 0)) / 2))
      const bounds = elevationSliderBounds(elevation.range, form)
      const rangeMinimum = form.minHeight === '' ? elevation.range?.minimum ?? 0 : Number(form.minHeight)
      const rangeMaximum = form.maxHeight === '' ? elevation.range?.maximum ?? 200 : Number(form.maxHeight)
      const fitRange = async () => {
        const range = await elevation.refresh(true)
        if (!range) return
        onField('minHeight', '')
        onField('maxHeight', '')
        if (live) onPreview()
      }
      const changeField = (key, value) => {
        onField(key, value)
        if (live) onPreview()
      }
      const toggleCompare = () => {
        const next = !comparing
        setComparing(next)
        comparingRef.current = next
        onCompare(next)
      }
      // Applying/resetting while the original is shown would leave the button in the
      // wrong state (the engine ends the comparison by itself), so close it first.
      const stopCompare = () => {
        if (!comparingRef.current) return
        comparingRef.current = false
        setComparing(false)
        onCompare(false)
      }
      const runApply = () => {
        stopCompare()
        onApply()
      }
      const runApplyAll = () => {
        stopCompare()
        onApplyAll?.()
      }
      const runSyncEntry = (entry) => {
        stopCompare()
        onSyncEntry?.(entry)
      }
      const runResetEntry = (token) => {
        stopCompare()
        onResetEntry?.(token)
      }
      const runResetLayer = () => {
        stopCompare()
        onResetLayer()
      }
      const runResetAll = () => {
        stopCompare()
        onResetAll()
      }

      const sliderField = (key, labelKey, min, max, step, fallback = '') =>
        h(
          'div',
          { className: 'param', key },
          h('div', { className: 'param-head' }, h('label', { htmlFor: `mv-shader-${key}` }, t(labelKey))),
          h(
            'div',
            { className: 'param-controls' },
            h('input', {
              className: 'slider',
              type: 'range',
              min,
              max,
              step,
              value: form[key] === '' ? fallback : form[key],
              'aria-label': t(labelKey),
              onChange: (event) => changeField(key, event.target.value),
            }),
            h('input', {
              className: 'number',
              id: `mv-shader-${key}`,
              type: 'number',
              inputMode: 'decimal',
              step: 'any',
              value: form[key],
              placeholder: t('shader.param.auto'),
              onChange: (event) => changeField(key, event.target.value),
            }),
          ),
        )

      // Parameters are the union of the selected presets (each preset contributes
      // its own bounded fields, shown in selection order).
      const paramRows = []
      if (selectedPresets.includes('height-false-color')) {
        paramRows.push(
          h('label', { key: 'range-mode' }, t('shader.rangeMode'), h('select', { value: automaticRange ? 'auto' : 'custom', onChange: (event) => {
            const automatic = event.target.value === 'auto'
            onField('minHeight', automatic ? '' : String(rangeMinimum))
            onField('maxHeight', automatic ? '' : String(rangeMaximum))
            if (live) onPreview()
          } }, h('option', { value: 'auto' }, t('shader.param.auto')), h('option', { value: 'custom' }, t('shader.rangeCustom')))),
          !automaticRange && sliderField('minHeight', 'shader.param.minHeight', bounds.min, bounds.max, bounds.step, String(rangeMinimum)),
          !automaticRange && sliderField('maxHeight', 'shader.param.maxHeight', bounds.min, bounds.max, bounds.step, String(rangeMaximum)),
        )
      }
      if (selectedPresets.includes('scan') || selectedPresets.includes('water')) {
        paramRows.push(sliderField('speed', 'shader.param.speed', 0.1, 10, 0.1, '1'))
      }
      if (selectedPresets.includes('water')) {
        paramRows.push(sliderField('amplitude', 'shader.param.amplitude', 0.1, 5, 0.1, '1'), sliderField('opacity', 'shader.param.opacity', 0.05, 1, 0.05, '0.75'))
      }
      if (selectedPresets.includes('water') || selectedPresets.includes('water-depth')) {
        if (Number.isFinite(floodLevel)) paramRows.push(h('button', { key: 'use-flood', type: 'button', onClick: () => changeField('waterHeight', String(floodLevel)) }, t('shader.useFlood', { level: floodLevel })))
        paramRows.push(h('p', { key: 'water-help', className: 'hint' }, t('shader.waterGuide')))
        paramRows.push(sliderField('waterHeight', 'shader.param.waterHeight', bounds.min, bounds.max, bounds.step, String((rangeMinimum + rangeMaximum) / 2)))
      }
      if (selectedPresets.includes('water-depth')) {
        const depth = form.depthMax === '' ? currentDepth : Number(form.depthMax)
        paramRows.push(h('p', { key: 'depth-legend', className: 'hint' }, t('shader.depthScale', { mid: (depth / 2).toFixed(1), max: depth.toFixed(1) })))
        paramRows.push(sliderField('depthMax', 'shader.param.depthMax', 0.5, 500, 0.5, String(currentDepth)))
      }
      const params = paramRows.length > 0 ? h('div', { className: 'params' }, ...paramRows) : null

      // One chip per preset; primary and advanced sections share the same behaviour
      // (toggle inside the ordered stack, order badge).
      const presetChip = (preset) => {
        const selected = selectedPresets.includes(preset)
        const order = selected ? selectedPresets.indexOf(preset) + 1 : 0
        return h(
          'button',
          {
            key: preset,
            type: 'button',
            className: `preset${selected ? ' on' : ''}`,
            disabled: !target?.layer || target?.gaussianOnly,
            title: t(`shader.preset.${preset}`),
            'aria-pressed': selected,
            onClick: () => { onPreset(preset); if (live) onPreview() },
          },
          h('span', { className: 'thumb' }, thumb(preset)),
          h('span', { className: 'preset-name' }, t(`shader.preset.${preset}`)),
          order > 0 ? h('span', { className: 'order-badge', 'aria-hidden': true }, `${order}`) : null,
        )
      }

      const orderList =
        selectedPresets.length > 1
          ? h(
              'div',
              { className: 'order', role: 'list', 'aria-label': t('shader.orderLabel') },
              ...selectedPresets.map((preset, index) =>
                h(
                  'div',
                  { key: preset, className: 'order-item', role: 'listitem' },
                  h('span', { className: 'index' }, `${index + 1}`),
                  h('span', { className: 'order-name', title: t(`shader.preset.${preset}`) }, t(`shader.preset.${preset}`)),
                  h(
                    'button',
                    { type: 'button', className: 'mv-icon-btn', title: t('shader.moveUp'), disabled: index === 0, onClick: () => onPresetMove(preset, -1) },
                    '↑',
                  ),
                  h(
                    'button',
                    { type: 'button', className: 'mv-icon-btn', title: t('shader.moveDown'), disabled: index === selectedPresets.length - 1, onClick: () => onPresetMove(preset, 1) },
                    '↓',
                  ),
                  h('button', { type: 'button', className: 'mv-icon-btn', title: t('shader.removePreset'), onClick: () => onPreset(preset) }, '✕'),
                ),
              ),
            )
          : null

      return h(
        'div',
        {
          className: `mv-card mv-shader ${floating.className}`,
          ref: mergeRefs(floating.ref, resize.ref),
          style: { ...floating.style, ...resize.style },
          role: 'region',
          'aria-label': t('shader.title'),
          ...floating.panelProps,
        },
        h(
          'header',
          floating.headerProps,
          floating.dragHandle,
          h('span', { className: 'title' }, t('shader.title')),
          h('span', { className: 'subtitle' }, surface === 'terrain' ? t('shader.globe') : targetName !== '' ? t('shader.targetChip', { name: targetName }) : t('shader.targetNone')),
          floating.resetButton,
          h(
            'button',
            { type: 'button', className: 'mv-icon-btn', title: t('shader.close'), 'aria-label': t('shader.close'), onClick: onClose },
            '✕',
          ),
        ),
        floating.liveRegion,
        h('label', { className: 'field' }, t('shader.surface'), h('select', { 'aria-label': t('shader.surface'), value: surface, onChange: e => {
          stopCompare(); setSurface(e.target.value)
        } }, h('option', { value: 'model' }, '3D Tiles'), h('option', { value: 'terrain' }, t('shader.globe')))),
        surface === 'terrain' ? h(TerrainEffectControls, { t, applied: terrainEffect, range: terrainRange, command: terrainCommand, supported: terrainSupported, imageryLayer, imageryTone, onTone }) : h(
          'div',
          { className: 'body' },
          h(
            'div',
            { className: 'field' },
            h('label', { htmlFor: 'mv-shader-layer' }, t('shader.layerLabel')),
            h(
              'select',
              {
                id: 'mv-shader-layer',
                value: form.layerId,
                disabled: eligibleCount === 0,
                onChange: (event) => onLayer(event.target.value),
              },
              h('option', { value: '' }, targetName !== '' ? t('shader.layerAutoNamed', { name: targetName }) : t('shader.layerAuto')),
              ...eligibleLayers.map((layer) => h('option', { key: layer.id, value: layer.id }, layer.name)),
            ),
            h(
              'p',
              { className: 'target-line' },
              targetName === ''
                ? t('shader.targetNone')
                : target?.auto
                  ? t('shader.targetAuto', { name: targetName })
                  : t('shader.targetFixed', { name: targetName }),
            ),
            h('p', { className: 'hint target-hint' }, t('shader.targetHint')),
          ),
          h(
            'div',
            { className: 'field' },
            h('label', null, t('shader.presetLabel')),
            h(
              'div',
              { className: 'presets primary' },
              ...SHADER_PRIMARY_PRESETS.map((preset) => presetChip(preset)),
            ),
            h('details', null, h('summary', null, t('shader.waterGroup')), h('div', { className: 'presets primary' }, presetChip('water'), presetChip('water-depth'))),
            h('details', null, h('summary', null, t('shader.demoGroup')), h('div', { className: 'presets primary' }, presetChip('scan'))),
            h('p', { className: 'hint' }, t('shader.stackHint')),
            h('p', { className: 'hint single-hint' }, t('shader.singleHint')),
          ),
          target?.layer && !target.gaussianOnly && h(FeatureHighlight, { key: target.layer.id, target: target.layer.tileset, t, getScene }),
          orderList,
          selectedPresets.includes('height-false-color') ? h(ElevationLegend, { range: elevation.range, minimum: rangeMinimum, maximum: rangeMaximum, t, busy: elevation.busy, onFit: fitRange }) : null,
          selectedPresets.includes('water') ? h('p', { className: 'hint' }, t(selectedPresets.includes('water-depth') ? 'shader.waterMasked' : 'shader.waterPurpose')) : null,
          // A5: water-depth used to share the "淹没分析" name with earth_analyze
          // flood; state explicitly that this preset is not an analysis result.
          selectedPresets.includes('water-depth') ? h('p', { className: 'hint depth-note' }, t('shader.waterDepthNote')) : null,
          params,
          h(
            'label',
            { className: 'live-row' },
            h('input', {
              type: 'checkbox',
              checked: live,
              onChange: (event) => {
                setLive(event.target.checked)
                if (event.target.checked) onPreview()
              },
            }),
            h('span', null, t('shader.livePreview')),
          ),
          h(
            'div',
            { className: 'row' },
            h('button', { type: 'button', className: 'mv-cta primary', disabled: visibleLayers.length === 0 || elevation.busy, onClick: runApply }, t('shader.apply')),
            h(
              'button',
              {
                type: 'button',
                className: `mv-cta${comparing ? ' on' : ''}`,
                disabled: eligibleCount === 0,
                'aria-pressed': comparing,
                title: t('shader.compareHint'),
                onClick: toggleCompare,
              },
              comparing ? t('shader.compareOn') : t('shader.compare'),
            ),
          ),
          onApplyAll
            ? h(
                'div',
                { className: 'row' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'mv-cta',
                    disabled: eligibleCount === 0 || elevation.busy,
                    title: t('shaderSync.applyAllHint'),
                    onClick: runApplyAll,
                  },
                  eligibleCount > 1 ? t('shaderSync.applyAllCount', { n: eligibleCount }) : t('shaderSync.applyAll'),
                ),
              )
            : null,
          skippedGaussianCount > 0 ? h('p', { className: 'hint' }, t('shaderSync.skip3dgsHint', { n: skippedGaussianCount })) : null,
          h(
            'div',
            { className: 'row' },
            h('button', { type: 'button', className: 'mv-cta', onClick: runResetLayer }, t('shader.resetLayer')),
            h('button', { type: 'button', className: 'mv-cta', disabled: active.length === 0, onClick: runResetAll }, t('shader.resetAll')),
          ),
          h(
            'div',
            { className: 'active' },
            h('b', null, t('shader.active')),
            active.length === 0
              ? h('span', { className: 'empty' }, t('shader.activeEmpty'))
              : active.map((entry) =>
                  h(
                    'div',
                    { key: entry.layer, className: 'item' },
                    onLoadEntry
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'mv-shader-load',
                            title: t('shaderSync.loadRow', { name: entry.layer }),
                            onClick: () => onLoadEntry(entry),
                          },
                          h('span', null, entry.layer),
                        )
                      : h('span', { title: entry.layer }, entry.layer),
                    h('span', { className: 'applied-tag' }, t('shader.appliedTag')),
                    h('em', { title: presetLabel(entry.preset) }, presetLabel(entry.preset)),
                    onSyncEntry && eligibleCount > 1
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'mv-icon-btn',
                            title: t('shaderSync.syncRow'),
                            'aria-label': t('shaderSync.syncRow'),
                            onClick: () => runSyncEntry(entry),
                          },
                          '⇄',
                        )
                      : null,
                    onResetEntry
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'mv-icon-btn',
                            title: t('shader.resetLayer'),
                            'aria-label': t('shader.resetLayer'),
                            onClick: () => runResetEntry(entry.layerId ?? entry.layer),
                          },
                          '✕',
                        )
                      : null,
                  ),
                ),
          ),
          visibleLayers.length === 0 ? h('p', { className: 'hint' }, t('shader.noLayers')) : null,
        ),
        h(ResizeHandle, {
          axis: 'corner',
          edge: 'corner',
          label: t('resize.size'),
          value: resize.size.width,
          onPointerDown: resize.beginCorner,
          onKeyDown: resize.keyWidth,
          min: resize.minWidth,
          max: resize.maxWidth,
        }),
      )
    }
    //#endregion shader workbench

export { analysisMetric, AnalysisProfileChart, AnalysisCard, ShaderWorkbench }
