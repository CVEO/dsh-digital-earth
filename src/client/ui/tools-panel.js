/**
 * ui/tools-panel.js — the toolbox: an independent LAUNCHER INDEX of tools.
 *
 * The active tool windows (Selection, Measure, Analysis, etc.) live outside this
 * drawer in RightStack / ToolWorkspace, so collapsing Tools never closes or
 * cancels Selection or any other opened workbench.
 */
import React from 'react'

import { ToolsExtensionHost } from './extension-slots.js'
import { ResizeHandle, resizeHandleProps, usePanelResize } from './resizable.js'
import { mergeRefs, useFloatingWindow } from './floating.js'
import { TOOLS_MINIMIZED_KEY, readPanelFlag, writePanelFlag } from './panel-prefs.js'
import { toolText, toolEntry, toolGroups } from './tool-catalog.js'
import { ToolEntryIcon } from './icons.js'

const h = React.createElement

export function ToolsPanel({
  t,
  openWindows = [],
  onSelectTool,
  onOpenEffect,
  onOpenShader,
  onCollapse,
  embedded = false,
  forceFloat = false,
  onFloatingChange,
  surfaceId = null,
  sessionId = null,
  docked = false,
}) {
  const resize = usePanelResize({
    storageKey: 'tools',
    widthDirection: 'right',
    initialWidth: null,
    minWidth: 220,
    maxWidth: 620,
    initialHeight: null,
    minHeight: 160,
    maxHeight: 700,
  })
  const floating = useFloatingWindow({
    storageKey: 'tools',
    title: t('tools.title'),
    t,
    forceFloat,
    restoreSaved: false,
    hasExplicitWidth: Boolean(resize.size.width),
  })
  React.useEffect(() => {
    onFloatingChange?.(floating.moved)
  }, [floating.moved, onFloatingChange])
  const [indexMinimizedState, setIndexMinimized] = React.useState(() => readPanelFlag(TOOLS_MINIMIZED_KEY, false))
  const indexMinimized = embedded ? false : indexMinimizedState

  const activeEntries = (Array.isArray(openWindows) ? openWindows : [])
    .map((win) => toolEntry(typeof win === 'string' ? win : win?.id))
    .filter(Boolean)
  const openSet = new Set(activeEntries.map((item) => item.id))

  const toggleIndexMinimized = () => {
    setIndexMinimized((value) => {
      const next = !value
      writePanelFlag(TOOLS_MINIMIZED_KEY, next)
      return next
    })
  }

  const row = (item) => {
    const active = openSet.has(item.id)
    return h(
      'button',
      {
        key: item.id,
        type: 'button',
        className: `mv-tool-entry${active ? ' on' : ''}`,
        'aria-pressed': active,
        title: toolText(item, 'hint', t),
        // A9 (kept by design): 「效果」 is the one entry that opens the shader
        // workbench directly rather than an intermediate window — pinned by
        // test/v16-batch17-phase1-ui.test.mjs:304-313. Every other entry uses the
        // normal tool-window channel below.
        onClick: () => {
          if (item.id === 'effects') {
            const openEffect = onOpenEffect ?? onOpenShader
            if (typeof openEffect === 'function') {
              openEffect()
              return
            }
          }
          onSelectTool?.(item.id)
        },
      },
      h('span', { className: 'mv-tool-entry-icon' }, h(ToolEntryIcon, { kind: item.icon })),
      h('span', { className: 'mv-tool-entry-name' }, toolText(item, 'label', t)),
      active ? h('span', { className: 'mv-tool-entry-dot', 'aria-hidden': true }) : null,
    )
  }

  const panelStyle = embedded
    ? undefined
    : indexMinimized
      ? floating.moved
        ? floating.style
        : { zIndex: floating.zIndex }
      : floating.moved
        ? { ...floating.style, ...resize.style }
        : { ...floating.style, height: resize.style?.height, maxHeight: resize.style?.maxHeight }

  return h(
    'div',
    {
      className: `mv-tools mv-glass ${floating.className}${indexMinimized ? ' minimized' : ''}${embedded ? ' in-dock' : ''}`,
      ref: mergeRefs(floating.ref, resize.ref),
      style: panelStyle,
      ...floating.panelProps,
    },
    h(
      'header',
      floating.headerProps,
      floating.dragHandle,
      h(
        'span',
        { className: 'mv-tools-title' },
        h('span', null, t('tools.title')),
        activeEntries.length > 0 && !indexMinimized
          ? h('span', { className: 'mv-tools-count' }, t('tools.openCount', { n: activeEntries.length }))
          : null,
        indexMinimized
          ? activeEntries.map((entry) =>
              h(
                'button',
                {
                  key: entry.id,
                  type: 'button',
                  className: 'mv-tools-active-pill',
                  onClick: () => onSelectTool?.(entry.id),
                },
                toolText(entry, 'label', t),
              ),
            )
          : null,
      ),
      h(
        'div',
        { className: 'mv-head-actions' },
        floating.resetButton,
        // A8: in the dock the index cannot be minimized (the dock already renders
        // it at panel height), so the ▾ button wrote a flag that changed nothing.
        embedded
          ? null
          : h(
              'button',
              {
                type: 'button',
                className: 'mv-icon-btn',
                title: t(indexMinimized ? 'tools.indexExpand' : 'tools.indexMinimize'),
                'aria-label': t(indexMinimized ? 'tools.indexExpand' : 'tools.indexMinimize'),
                'aria-expanded': !indexMinimized,
                onClick: toggleIndexMinimized,
              },
              indexMinimized ? '▸' : '▾',
            ),
        // A8: the ✕ is a real "collapse this panel" action and must only appear
        // when a handler exists — in the dock it used to render a dead button.
        typeof onCollapse === 'function'
          ? h(
              'button',
              {
                type: 'button',
                className: 'mv-icon-btn',
                title: t('tools.collapse'),
                'aria-label': t('tools.collapse'),
                onClick: onCollapse,
              },
              '✕',
            )
          : null,
      ),
    ),
    floating.liveRegion,
    indexMinimized
      ? null
      : h(
          'div',
          { className: 'mv-tool-index-wrap' },
          h(
            'div',
            { className: 'mv-tool-index', role: 'navigation', 'aria-label': t('tools.index') },
            ...toolGroups().flatMap((group) => [
              h('div', { key: `group:${group.titleKey}`, className: 'mv-tool-group-title' }, t(group.titleKey)),
              ...group.entries.map(row),
            ]),
          ),
          h(ToolsExtensionHost, { key: 'extension', surfaceId, sessionId, docked, t }),
        ),
    indexMinimized
      ? null
      : h(ResizeHandle, resizeHandleProps(resize, 'height', t('resize.height'))),
    indexMinimized || !floating.moved
      ? null
      : h(ResizeHandle, resizeHandleProps(resize, 'corner', t('resize.size'))),
  )
}
