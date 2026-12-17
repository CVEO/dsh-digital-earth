import { useSettingsTab } from './tool-extensions.js'
import { MAP_SOURCE_TYPES as SOURCE_TYPES } from '../../shared/map-sources.js'
import { ResourceConnectionFields } from './ion-source.js'
/**
 * ui/dialogs.js — authored module of the Digital Earth client half.
 *
 * Motion-move target of the v1.x client.js monolith: the artifact is rebuilt with
 * `npm run build:client` and client.js is never edited by hand.
 */
import React from 'react'
import { clone } from '../format.js'
import { FALLBACK_ABOUT } from '../messages.js'
import { readAutoOpen, writeAutoOpen } from '../preferences.js'

import { useDialogA11y } from './use-dialog-a11y.js'
import { RegionField } from './map-setup.js'
import { regionalImagery, orderMapSources } from '../../shared/map-sources.js'
import { PlaceProvidersPanel } from './place-providers.js'
import { PlaceExternalModels } from './place-external-models.js'

const h = React.createElement

const sourceFrameCount = (source) =>
  Array.isArray(source?.frames) && source.frames.length > 0
    ? source.frames.length
    : Array.isArray(source?.times) && source.times.length > 0
      ? source.times.length
      : 0

    //#region sources dialog ---------------------------------------------------

    const SOURCE_TYPE_KEY = {
      offline: 'map.offline',
      tianditu: 'places.provider.tianditu',
      ion: 'ion.type',
      xyz: 'settings.type.xyz',
      arcgis: 'settings.type.arcgis',
      wms: 'settings.type.wms',
      cesium: 'settings.type.cesium',
    }

    const emptySource = (kind) => ({
      id: `${kind}-${Date.now().toString(36)}`,
      name: '',
      type: SOURCE_TYPES[kind][0],
      url: '',
      credit: '',
    })

    function SourceForm({ kind, source, onManageConnections, onPickLocal, onChange, onCancel, onApply, t }) {
      const set = (patch) => onChange({ ...source, ...patch })
      const field = (label, input) => h('label', { className: 'mv-field' }, label, input)
      const pickTiles = async () => {
        if (typeof onPickLocal !== 'function') return
        const url = await onPickLocal()
        if (url) set({ type: 'xyz', url, maximumLevel: source.maximumLevel ?? 18 })
      }
      const text = (key, value, placeholder) =>
        h('input', {
          key,
          value: value ?? '',
          placeholder: placeholder ?? '',
          onChange: (event) => set({ [key]: event.target.value }),
        })
      return h(
        'div',
        { className: 'mv-form' },
        h(
          'div',
          { className: 'grid' },
          field(t('settings.field.name'), text('name', source.name)),
          field(
            t('settings.field.type'),
            h(
              'select',
              { value: source.type, onChange: (event) => set({ type: event.target.value, connectionId: event.target.value === 'ion' ? 'ion' : '', assetId: '' }) },
              SOURCE_TYPES[kind].map((type) => h('option', { key: type, value: type }, t(SOURCE_TYPE_KEY[type]))),
            ),
          ),
        ),
        h(ResourceConnectionFields, { kind, source, onChange, onManageConnections, t }),
        source.type !== 'ion' && field(t('settings.field.url'), text('url', source.url, kind === 'imagery' ? 'https://…/{z}/{x}/{y}.png' : 'https://…')),
        field(t('settings.field.credit'), text('credit', source.credit)),
        h('details', null, h('summary', null, t('map.details')),
          field(t('map.creditUrl'), text('creditUrl', source.creditUrl)),
          field(t('map.approval'), text('approvalNumber', source.approvalNumber)),
          field(t('map.crs'), h('select', { value: source.coordinateReference || '', onChange: e => set({ coordinateReference: e.target.value }) },
            ['', 'WGS84', 'CGCS2000', 'GCJ02', 'BD09'].map(crs => h('option', { key: crs, value: crs }, crs || '—')))),
          ['GCJ02','BD09'].includes(source.coordinateReference) && h('p', { className: 'mv-note' }, t('map.offset'))),
        kind === 'imagery' && source.type === 'wms'
          ? field(t('settings.field.layers'), text('layers', source.layers))
          : null,
        kind === 'imagery' && source.type === 'xyz' && onPickLocal
          ? h('button', { type: 'button', className: 'mv-cta mv-add-source', onClick: pickTiles }, t('settings.field.localTiles')) : null,
        kind === 'terrain' || source.type === 'xyz' ? h('details', { className: 'mv-settings-advanced' },
          h('summary', null, t('settings.advanced')),
        kind === 'imagery' && source.type === 'xyz'
          ? h(
              'div',
              { className: 'grid' },
              field(
                t('settings.field.maxLevel'),
                h('input', {
                  type: 'number',
                  min: 0,
                  max: 25,
                  value: source.maximumLevel ?? '',
                  onChange: (event) =>
                    set({ maximumLevel: event.target.value === '' ? undefined : Number(event.target.value) }),
                }),
              ),
              field(
                t('settings.field.tilingScheme'),
                h(
                  'select',
                  {
                    value: source.tilingScheme ?? 'web-mercator',
                    onChange: (event) => set({ tilingScheme: event.target.value }),
                  },
                  h('option', { value: 'web-mercator' }, t('settings.tiling.webMercator')),
                  h('option', { value: 'geographic' }, t('settings.tiling.geographic')),
                ),
              ),
              field(
                t('settings.field.subdomains'),
                h('input', {
                  value: (source.subdomains ?? []).join(','),
                  onChange: (event) =>
                    set({
                      subdomains: event.target.value
                        .split(',')
                        .map((item) => item.trim())
                        .filter((item) => item !== ''),
                    }),
                }),
              ),
            )
          : null,
        kind === 'imagery' && source.type === 'xyz'
          ? h(
              'div',
              { className: 'grid' },
              h(
                'div',
                { className: 'mv-field check' },
                h('input', {
                  id: 'mv-reverse-y',
                  type: 'checkbox',
                  checked: source.reverseY === true,
                  onChange: (event) => set({ reverseY: event.target.checked }),
                }),
                h('label', { htmlFor: 'mv-reverse-y' }, t('settings.field.tms')),
              ),
            )
          : null,
        kind === 'terrain'
          ? h(
              'div',
              { className: 'grid' },
              h(
                'div',
                { className: 'mv-field check' },
                h('input', {
                  id: 'mv-normals',
                  type: 'checkbox',
                  checked: source.requestVertexNormals === true,
                  onChange: (event) => set({ requestVertexNormals: event.target.checked }),
                }),
                h('label', { htmlFor: 'mv-normals' }, t('settings.field.normals')),
              ),
              h(
                'div',
                { className: 'mv-field check' },
                h('input', {
                  id: 'mv-water',
                  type: 'checkbox',
                  checked: source.requestWaterMask === true,
                  onChange: (event) => set({ requestWaterMask: event.target.checked }),
                }),
                h('label', { htmlFor: 'mv-water' }, t('settings.field.waterMask')),
              ),
            )
          : null,
        ) : null,
        h(
          'div',
          { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px' } },
          h('button', { type: 'button', className: 'mv-cta', onClick: onCancel }, t('btn.cancel')),
          h('button', { type: 'button', className: 'mv-cta', onClick: onApply }, t('settings.keepEdit')),
        ),
      )
    }

    // E5: the settings page tabs used to be plain buttons inside a div. They are
    // now a real tablist (roving tabindex, aria-selected/controls, automatic
    // activation on arrow keys). Extracted from SourcesDialog so that dialog
    // keeps its size budget.
    const SETTINGS_TABS = [
      ['resources', 'settings.tab.resources'],
      ['places', 'settings.tab.places'],
      ['appearance', 'settings.tab.appearance'],
      ['about', 'settings.tab.about'],
    ]

    function SettingsTabs({ t, tab, onChange, sections }) {
      return h(
        'div',
        {
          className: 'mv-tabs',
          role: 'tablist',
          'aria-label': t('settings.title'),
          onKeyDown: (event) => {
            const tabs = [...event.currentTarget.querySelectorAll('[role="tab"]')]
            if (tabs.length === 0) return
            const active = tabs.indexOf(typeof document === 'undefined' ? null : document.activeElement)
            const next =
              event.key === 'ArrowRight' || event.key === 'ArrowDown'
                ? (active + 1 + tabs.length) % tabs.length
                : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
                  ? (active < 0 ? tabs.length - 1 : (active - 1 + tabs.length) % tabs.length)
                  : event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? tabs.length - 1
                      : -1
            if (next < 0) return
            event.preventDefault()
            tabs[next].focus?.()
            tabs[next].click?.()
          },
        },
        SETTINGS_TABS.concat(sections.map(row => [row.id, null, row.label])).map(([value, key, label]) =>
          h(
            'button',
            {
              key: value,
              type: 'button',
              id: `mv-settings-tab-${value}`,
              className: `mv-tab${tab === value ? ' on' : ''}`,
              role: 'tab',
              'aria-selected': tab === value,
              'aria-controls': `mv-settings-panel-${value}`,
              tabIndex: tab === value ? 0 : -1,
              onClick: () => onChange(value),
            },
            key ? t(key) : typeof label === 'function' ? label(t) : label,
          ),
        ),
      )
    }

    function SourcesDialog({ initialProvider, config, defaults, environmentDark, themeMode, onPickLocal, onSave, onClose, messages, meta, bridgeOn, bridgeReload, askConfirm, notify }) {
      const t = messages
      const dialogRef = useDialogA11y({ open: true, onEscape: onClose })
      const [draft, setDraft] = React.useState(() => clone(config))
      const { tab, setTab, section, sections } = useSettingsTab(initialProvider === undefined ? 'resources' : 'places')
      const [kind, setKind] = React.useState('imagery')
      const [editing, setEditing] = React.useState(null)
      const field = (label, input) =>
        h('label', { className: 'mv-field' }, label, input)
      const [autoOpen, setAutoOpen] = React.useState(readAutoOpen)
      const kindLabel = kind => kind === 'imagery' ? t('settings.tab.imagery') : t('settings.tab.terrain')
      const activeId = (kind) => draft.settings[kind]
      const opening = React.useRef({ draft, autoOpen })
      const dirty = Boolean(editing || draft !== opening.current.draft || autoOpen !== opening.current.autoOpen)
      const [saving, setSaving] = React.useState(false)

      const setSources = (kind, list) => setDraft((current) => ({ ...current, [kind]: list }))
      const selectSource = (kind, id) =>
        setDraft((current) => ({
          ...current,
          settings: { ...current.settings, [kind]: id },
        }))
      const addSource = (kind) => setEditing({ kind, source: emptySource(kind) })
      const removeSource = (kind, id) => {
        setSources(
          kind,
          draft[kind].filter((item) => item.id !== id),
        )
        if (draft.settings[kind] === id) selectSource(kind, null)
        if (editing?.source.id === id) setEditing(null)
      }
      const stageSource = () => {
        if (!editing) return draft
        const { kind, source } = editing
        const hasAddress = source.type === 'ion'
          ? source.connectionId && Number.isSafeInteger(source.assetId) && source.assetId > 0
          : source.url?.trim() || (kind === 'imagery' && sourceFrameCount(source) > 0)
        if (!source.name.trim() || (!hasAddress && source.type !== 'offline')) {
          notify?.(t('settings.required'))
          setTab('resources')
          setKind(kind)
          return null
        }
        const list = draft[kind]
        const sources = list.some(item => item.id === source.id)
          ? list.map(item => item.id === source.id ? source : item)
          : [...list, source]
        return { ...draft, [kind]: sources }
      }
      const finishEdit = () => {
        const next = stageSource()
        if (!next) return
        setDraft(next)
        setEditing(null)
      }
      const save = async () => {
        if (saving) return
        const next = stageSource()
        if (!next) return
        setSaving(true)
        try {
          if (await onSave(next) !== false) writeAutoOpen(autoOpen)
        } finally {
          setSaving(false)
        }
      }
      const restore = async () => {
        const accepted = await askConfirm?.({
          title: t('settings.confirmRestoreTitle'),
          message: t('settings.restoreKind', { kind: kindLabel(kind) }),
          confirmLabel: t('btn.restore'),
          cancelLabel: t('btn.cancel'),
        })
        if (!accepted) return
        setDraft(current => ({ ...current, [kind]: orderMapSources(kind, clone(defaults[kind]), current.settings.region), settings: { ...current.settings, [kind]: kind === 'imagery' ? regionalImagery(current.settings.region) : defaults.settings[kind] } }))
        setEditing(null)
      }
      const segments = [
        ['auto', 'theme.auto'],
        ['light', 'theme.light'],
        ['dark', 'theme.dark'],
      ]
      const rowsFor = (kind) =>
        draft[kind].map((source) =>
          h(
                'div',
                { key: source.id, className: 'mv-src' },
                h(
                  'div',
                  { className: 'meta' },
                  h('b', null, source.name),
                  h('span', null, source.type === 'ion' ? `${source.connectionId} · #${source.assetId}` : source.url),
                ),
                h('span', { className: 'badge' }, t(SOURCE_TYPE_KEY[source.type] ?? source.type)),
                kind === 'imagery' && sourceFrameCount(source) >= 2
                  ? h('span', { className: 'badge' }, t('rasterTime.frameCount', { n: sourceFrameCount(source) }))
                  : null,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'mv-icon-btn',
                    title: t('btn.edit'),
                    'aria-label': t('settings.editNamed', { name: source.name }),
                    onClick: () => setEditing({ kind, source: { ...source } }),
                  },
                  '✎',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'mv-icon-btn',
                    title: t('btn.delete'),
                    'aria-label': t('settings.deleteNamed', { name: source.name }),
                    onClick: async () => {
                      const accepted = await askConfirm?.({
                        title: t('settings.confirmDeleteTitle'),
                        message: t('settings.deleteConfirm', { name: source.name }),
                        confirmLabel: t('btn.delete'),
                        cancelLabel: t('btn.cancel'),
                        danger: true,
                      })
                      if (accepted) removeSource(kind, source.id)
                    },
                  },
                  '✕',
                ),
              ),
        )

      const appearance = h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
        h('p', { className: 'mv-note' }, t('theme.appearanceHint')),
        h(
          'div',
          { className: 'mv-seg', role: 'radiogroup' },
          segments.map(([value, key]) =>
            h(
              'button',
              {
                key: value,
                type: 'button',
                className: (draft.settings.theme ?? themeMode) === value ? 'on' : '',
                role: 'radio',
                'aria-checked': (draft.settings.theme ?? themeMode) === value,
                onClick: () => setDraft((current) => ({ ...current, settings: { ...current.settings, theme: value } })),
              },
              t(key),
            ),
          ),
        ),
        h('p', { className: 'mv-note' }, `${t('theme.auto')} · ${environmentDark ? t('theme.dark') : t('theme.light')}`),
        h(
          'label',
          { className: 'mv-toggle' },
          h(
            'span',
            { className: 'text' },
            h('b', null, t('settings.autoOpenPanel')),
            h('span', null, t('settings.autoOpenPanelHint')),
          ),
          h('input', {
            type: 'checkbox',
            checked: autoOpen,
            onChange: (event) => {
              setAutoOpen(event.target.checked)
            },
          }),
        ),
        h(
          'label',
          { className: 'mv-toggle' },
          h(
            'span',
            { className: 'text' },
            h('b', null, t('settings.screenshotHud')),
            h('span', null, t('settings.screenshotHudHint')),
          ),
          h('input', {
            type: 'checkbox',
            checked: draft.settings.screenshotHud === true,
            onChange: (event) =>
              setDraft((current) => ({
                ...current,
                settings: { ...current.settings, screenshotHud: event.target.checked },
              })),
          }),
        ),
        h('label', { className: 'mv-toggle' },
          h('span', { className: 'text' },
            h('b', null, t('settings.agentSelect')),
            h('span', null, t('settings.agentSelectHint'))),
          h('input', {
            type: 'checkbox',
            checked: draft.settings.agentSelect === true,
            onChange: (event) => {
              const agentSelect = event.target.checked
              setDraft((current) => ({ ...current, settings: { ...current.settings, agentSelect } }))
            },
          }),
        ),
        field(
          t('settings.quality'),
          h(
            'select',
            {
              value: draft.settings.quality === 'high' ? 'high' : 'balanced',
              onChange: (event) =>
                setDraft((current) => ({
                  ...current,
                  settings: { ...current.settings, quality: event.target.value },
                })),
            },
            h('option', { value: 'balanced' }, t('settings.qualityBalanced')),
            h('option', { value: 'high' }, t('settings.qualityHigh')),
          ),
        ),
        h('p', { className: 'mv-note' }, t('settings.qualityHint')),
        h(
          'label',
          { className: 'mv-toggle' },
          h(
            'span',
            { className: 'text' },
            h('b', null, t('settings.terrainDepthTest')),
            h('span', null, t('settings.terrainDepthTestHint')),
          ),
          h('input', {
            type: 'checkbox',
            // Missing/false = off: underground content stays visible, matching the
            // Cesium default and the documented behaviour before v1.5.
            checked: draft.settings.terrainDepthTest === true,
            onChange: (event) =>
              setDraft((current) => ({
                ...current,
                settings: { ...current.settings, terrainDepthTest: event.target.checked },
              })),
          }),
        ),
        h(
          'label',
          { className: 'mv-toggle' },
          h(
            'span',
            { className: 'text' },
            h('b', null, t('settings.showLayers')),
            h('span', null, t('settings.showLayersHint')),
          ),
          h('input', {
            type: 'checkbox',
            checked: draft.settings.showLayers !== false,
            onChange: (event) =>
              setDraft((current) => ({
                ...current,
                settings: { ...current.settings, showLayers: event.target.checked },
              })),
          }),
        ),
        h(
          'label',
          { className: 'mv-toggle' },
          h(
            'span',
            { className: 'text' },
            h('b', null, t('settings.showHud')),
            h('span', null, t('settings.showHudHint')),
          ),
          h('input', {
            type: 'checkbox',
            checked: draft.settings.showHud !== false,
            onChange: (event) =>
              setDraft((current) => ({
                ...current,
                settings: { ...current.settings, showHud: event.target.checked },
              })),
          }),
        ),
        h(
          'label',
          { className: 'mv-toggle' },
          h(
            'span',
            { className: 'text' },
            h('b', null, t('settings.hudDetailed')),
            h('span', null, t('settings.hudDetailedHint')),
          ),
          h('input', {
            type: 'checkbox',
            // Off by default: the instrument keeps five numbers unless asked.
            checked: draft.settings.hudDetailed === true,
            onChange: (event) =>
              setDraft((current) => ({
                ...current,
                settings: { ...current.settings, hudDetailed: event.target.checked },
              })),
          }),
        ),
      )

      const homepage = meta?.homepage ?? FALLBACK_ABOUT.homepage
      // Prefer the Host's issues URL; older hosts only send homepage, whose
      // conventional sibling is /issues, so both paths stay useful.
      const issuesUrl = meta?.issues ?? `${String(homepage).replace(/\/+$/, '')}/issues`
      const teamUrl = meta?.team?.url ?? FALLBACK_ABOUT.teamUrl
      const about = h(
        'div',
        { className: 'mv-about' },
        h('p', { className: 'intro' }, t('about.intro')),
        h(
          'div',
          { className: 'row' },
          h('span', { className: 'key' }, t('about.version')),
          h('span', null, meta?.version ?? FALLBACK_ABOUT.version),
        ),
        h(
          'div',
          { className: 'row' },
          h('span', { className: 'key' }, t('about.homepage')),
          h('a', { href: homepage, target: '_blank', rel: 'noopener noreferrer' }, homepage),
        ),
        h(
          'div',
          { className: 'row' },
          h('span', { className: 'key' }, t('about.issues')),
          h('a', { href: issuesUrl, target: '_blank', rel: 'noopener noreferrer' }, 'GitHub Issues'),
        ),
        h(
          'div',
          { className: 'row' },
          h('span', { className: 'key' }, t('about.team')),
          h(
            'div',
            { className: 'team' },
            h('a', { href: teamUrl, target: '_blank', rel: 'noopener noreferrer' }, meta?.team?.name ?? t('about.teamName')),
            h('small', null, teamUrl),
          ),
        ),
        h(
          'div',
          { className: 'row' },
          h('span', { className: 'key' }, t('about.agent')),
          h('span', null, bridgeReload ? t('about.agent.stale') : bridgeOn ? t('about.agent.on') : t('about.agent.off')),
        ),
        h(
          'div',
          { className: 'row' },
          h('span', { className: 'key' }, t('about.licenseLabel')),
          h('span', null, t('about.license')),
        ),
      )

      return h(
        'div',
        { className: 'mv-modal', onPointerDown: (event) => event.target === event.currentTarget && onClose() },
        h(
          'div',
          { ref: dialogRef, className: 'mv-dialog mv-settings', role: 'dialog', 'aria-modal': true, 'aria-label': t('settings.title') },
          h(
            'header',
            null,
            h('b', null, t('settings.title')),
            h('button', { type: 'button', className: 'mv-icon-btn', onClick: onClose, title: t('btn.close') }, '✕'),
          ),
          h(SettingsTabs, { t, tab, sections, onChange: setTab }),
          h(
            'div',
            {
              className: 'body',
              role: 'tabpanel',
              id: `mv-settings-panel-${tab}`,
              'aria-labelledby': `mv-settings-tab-${tab}`,
              tabIndex: 0,
            },
            section ? h(section.component, { t }) : tab === 'about'
              ? about
              : tab === 'appearance'
                ? appearance
                : tab === 'places'
                  ? h(React.Fragment, null, h(PlaceExternalModels, { t, url: meta?.placesUrl, askConfirm }), h(PlaceProvidersPanel, { t, url: meta?.placesUrl, askConfirm, initialProvider }))
                  : h(
                    React.Fragment,
                    null,
                    kind === 'imagery' && !editing && h(RegionField, { draft, setDraft, t }),
                    h('div', { className: 'mv-seg', role: 'group', 'aria-label': t('settings.tab.resources') },
                      ['imagery', 'terrain'].map(value => h('button', {
                        key: value, type: 'button', className: kind === value ? 'on' : '',
                        'aria-pressed': kind === value, onClick: () => setKind(value),
                        disabled: Boolean(editing && value !== editing.kind),
                      }, kindLabel(value)))),
                    h('label', { className: 'mv-field' }, t('settings.newSceneDefault'),
                      h('select', { value: activeId(kind) ?? '', onChange: e => selectSource(kind, e.target.value || null) },
                        h('option', { value: '' }, t('menu.none')),
                        draft[kind].map(source => h('option', { key: source.id, value: source.id }, source.name)))),
                    editing?.kind === kind ? h(SourceForm, {
                      kind, t, source: editing.source, onPickLocal,
                      onChange: source => setEditing({ kind, source }), onManageConnections: () => setTab('places'),
                      onCancel: () => setEditing(null), onApply: finishEdit,
                    }) : h(React.Fragment, null, rowsFor(kind),
                      h('button', { type: 'button', className: 'mv-cta mv-add-source', onClick: () => addSource(kind) },
                        '+ ' + t('btn.add'))),
                  ),
          ),
          h(
            'div',
            { className: 'footer' },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 } },
              // The places tab saves on its own, so source restore/save do not apply there.
              tab === 'resources' && !editing ? h('button', { type: 'button', className: 'mv-cta', onClick: restore }, t('btn.restore')) : null,
            ),
            h(
              'div',
              { className: 'right' },
              h('button', { type: 'button', className: 'mv-cta', onClick: onClose }, t(!dirty && (section || tab === 'places' || tab === 'about') ? 'btn.close' : 'btn.cancel')),
              (dirty || tab === 'resources' || tab === 'appearance')
                ? h('button', { type: 'button', className: 'mv-cta primary', disabled: saving, onClick: save }, t('btn.save')) : null,
            ),
          ),
        ),
      )
    }
    //#endregion sources dialog

    //#region data health dialog ----------------------------------------------

    /**
     * Read-only report dialog for the Host data-health inspector. The panel
     * never analyses tilesets itself: it posts the layer source and renders
     * whatever the Host returns.
     */
    function HealthDialog({ state, messages: t, onClose, onCopy }) {
      const dialogRef = useDialogA11y({ open: true, onEscape: onClose })
      const report = state?.report ?? null
      const issues = Array.isArray(report?.issues) ? report.issues : []
      const extensions = Array.isArray(report?.counts?.extensionsUsed) ? report.counts.extensionsUsed : []
      const kind = report?.source?.kind === 'remote' ? 'health.kind.remote' : 'health.kind.local'
      const rows = report
        ? [
            ['health.source', `${t(kind)} · ${report.source?.label ?? t('health.unknown')}`],
            ['health.assetVersion', report.asset?.version ?? t('health.unknown')],
            ['health.tiles', String(report.counts?.tiles ?? 0)],
            ['health.contents', String(report.counts?.contents ?? 0)],
            ['health.depth', String(report.root?.depth ?? 0)],
            ['health.rootError', String(report.root?.geometricError ?? t('health.unknown'))],
            ['health.extensions', extensions.length > 0 ? extensions.join(', ') : t('health.unknown')],
          ]
        : []
      const runtime = report?.runtime ?? null
      const reportPath = state?.reportPath ?? report?.reportPath ?? ''
      const body = state?.loading
        ? h(
            'div',
            { className: 'mv-health-loading' },
            h('div', { className: 'mv-spinner' }),
            h('p', { className: 'mv-note' }, t('health.loading')),
          )
        : state?.error
          ? h('p', { className: 'mv-note' }, t('health.failed', { message: state.error }))
          : report
            ? h(
                'div',
                { className: 'mv-health-body' },
                h(
                  'div',
                  { className: 'mv-health-rows' },
                  rows.map(([key, value]) =>
                    h(
                      'div',
                      { className: 'row', key },
                      h('span', { className: 'key' }, t(key)),
                      h('span', { className: 'value' }, value),
                    ),
                  ),
                ),
                h(
                  'div',
                  { className: 'mv-health-section' },
                  h('b', null, `${t('health.issues')} · ${issues.length}`),
                  issues.length > 0
                    ? h(
                        'ul',
                        { className: 'issues' },
                        issues.map((issue, index) =>
                          h(
                            'li',
                            { key: `${issue.code}-${index}`, className: `lvl-${issue.level}` },
                            h('span', { className: 'badge' }, t(`health.level.${issue.level}`)),
                            h('code', null, issue.code),
                            h('span', { className: 'msg' }, issue.message),
                          ),
                        ),
                      )
                    : h('p', { className: 'mv-note' }, t('health.noIssues')),
                ),
                runtime
                  ? h(
                      'div',
                      { className: 'mv-health-section' },
                      h('b', null, t('health.runtime')),
                      h(
                        'div',
                        { className: 'mv-health-runtime' },
                        `${t('hud.tiles')} ${runtime.tiles ?? 0} · ${t('hud.pending')} ${runtime.pending ?? 0} · ${t('hud.triangles')} ${runtime.triangles ?? 0}`,
                      ),
                    )
                  : null,
                h(
                  'div',
                  { className: 'mv-health-path' },
                  h('span', { className: 'key' }, t('health.reportPath')),
                  h('code', { title: reportPath }, reportPath || t('health.unknown')),
                  reportPath
                    ? h('button', { type: 'button', className: 'mv-cta', onClick: onCopy }, t('health.copy'))
                    : null,
                ),
              )
            : null
      return h(
        'div',
        { className: 'mv-modal', onPointerDown: (event) => event.target === event.currentTarget && onClose() },
        h(
          'div',
          { ref: dialogRef, className: 'mv-dialog mv-health', role: 'dialog', 'aria-modal': true, 'aria-label': t('health.title') },
          h(
            'header',
            null,
            h('b', null, state?.layer ? `${t('health.title')} · ${state.layer}` : t('health.title')),
            h('button', { type: 'button', className: 'mv-icon-btn', onClick: onClose, title: t('btn.close') }, '✕'),
          ),
          h('div', { className: 'body' }, body),
        ),
      )
    }
    //#endregion data health dialog

    //#region local path authorisation -----------------------------------------

    /**
     * Modal shown by the internal `authorize` bridge command before the Host may
     * read a local folder. It only presents the request and wires its buttons:
     * the actual `/scan` registration runs in the surface handler, so the bridge
     * ack is sent only after that request succeeded.
     */
    function PathAccessDialog({ request, busy, t, onAllow, onDeny }) {
      const denyRef = React.useRef(null)
      const dialogRef = useDialogA11y({ open: true, onEscape: onDeny })
      React.useEffect(() => {
        denyRef.current?.focus?.()
      }, [])
      const action =
        request.request === 'load'
          ? t('access.request.load')
          : request.request === 'inspect'
            ? t('access.request.inspect')
            : t('access.request.generic')
      const row = (key, value) =>
        value
          ? h('div', { key, className: 'row' }, h('span', { className: 'key' }, t(key)), h('code', { title: value }, value))
          : null
      return h(
        'div',
        { className: 'mv-modal', onPointerDown: (event) => event.target === event.currentTarget && !busy && onDeny() },
        h(
          'div',
          { ref: dialogRef, className: 'mv-dialog mv-access', role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'mv-access-title' },
          h(
            'header',
            null,
            h('b', { id: 'mv-access-title' }, `${t('access.title')} · ${action}`),
            h('button', { type: 'button', className: 'mv-icon-btn', onClick: onDeny, disabled: busy, title: t('btn.close') }, '✕'),
          ),
          h(
            'div',
            { className: 'body' },
            h('p', { className: 'mv-note' }, t('access.body')),
            h(
              'div',
              { className: 'mv-access-path' },
              row('access.path', request.path),
              row('access.dir', request.directory),
              request.resolved ? row('access.target', request.target) : null,
            ),
            request.kind === 'missing' ? h('p', { className: 'mv-note' }, t('access.missing')) : null,
            request.resolved ? h('p', { className: 'mv-note' }, t('access.resolved')) : null,
          ),
          h(
            'div',
            { className: 'footer' },
            h(
              'div',
              { className: 'right' },
              h('button', { ref: denyRef, type: 'button', className: 'mv-cta', onClick: onDeny, disabled: busy }, t('access.cancel')),
              h(
                'button',
                { type: 'button', className: 'mv-cta primary', onClick: onAllow, disabled: busy },
                busy ? t('access.allowing') : t('access.allow'),
              ),
            ),
          ),
        ),
      )
    }
    //#endregion local path authorisation

    function ScanDialog({ scan, t, onSelect, onClose }) {
      const dialogRef = useDialogA11y({ open: Boolean(scan), onEscape: onClose })
      if (!scan) return null
      const items = Array.isArray(scan.items) ? scan.items : []
      return h(
        'div',
        { className: 'mv-modal', onPointerDown: (event) => event.target === event.currentTarget && onClose() },
        h(
          'div',
          { ref: dialogRef, className: 'mv-dialog', role: 'dialog', 'aria-modal': true, 'aria-label': t('layers.title') },
          h(
            'header',
            null,
            h('b', null, t('layers.title')),
            h('span', { className: 'path', style: { fontWeight: 400, color: 'var(--mv-dim)' } }, scan.dir),
            h('button', { type: 'button', className: 'mv-icon-btn', onClick: onClose, title: t('btn.close') }, '✕'),
          ),
          h(
            'div',
            { className: 'body' },
            h('p', { className: 'mv-note' }, t('scan.foundCount', { n: items.length })),
            scan.truncated ? h('p', { className: 'mv-note' }, t('scan.truncatedHint', { limit: scan.limit ?? 200 })) : null,
            items.map((item) =>
              h(
                'button',
                {
                  key: item.url,
                  type: 'button',
                  className: 'mv-cta',
                  style: { textAlign: 'left', display: 'flex', flexDirection: 'column', gap: '2px' },
                  onClick: () => onSelect(item),
                },
                h('span', null, item.name),
              ),
            ),
          ),
        ),
      )
    }

export { SOURCE_TYPES, SOURCE_TYPE_KEY, emptySource, SourceForm, SourcesDialog, HealthDialog, PathAccessDialog, ScanDialog }
