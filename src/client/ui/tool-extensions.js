import React from 'react'
import { contributionStore, toolExtensions, TOOL_GROUPS, TOOL_IDS } from './tool-catalog.js'

const actions = contributionStore()
const isText = value => typeof value === 'function' || (typeof value === 'string' && value.trim() !== '')

export function registerTool({ id, label, hint = label, icon = 'scan', group = 'draw', component }) {
  const titleKey = 'tools.group.' + group
  if (TOOL_IDS.includes(id)) throw Error('duplicate_tool')
  if (!isText(label) || !isText(hint) || !TOOL_GROUPS.some(row => row.titleKey === titleKey)) {
    throw Error('invalid_tool')
  }
  return toolExtensions.add({ id, label, hint, icon, group: titleKey, component })
}

export function registerContextAction({ id, location, component }) {
  if (!['identify', 'selection'].includes(location)) throw Error('invalid_context')
  return actions.add({ id, location, component })
}

export function ContextActions({ location, ...props }) {
  const rows = React.useSyncExternalStore(actions.subscribe, actions.snapshot, actions.snapshot) ?? actions.snapshot()
  return rows.filter(row => row.location === location)
    .map(row => React.createElement(row.component, { ...props, key: row.id }))
}
