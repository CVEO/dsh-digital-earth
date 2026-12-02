import { readSources } from '../sources.js'
import { createSelectTool } from './select.js'

/** Bind the extra tool to persisted settings and the lifetime of the DSH tools service. */
export function mountOptionalSelect(ctx, dependencies, load = readSources) {
  let enabled = false
  let revision = 0
  let sync = () => {}
  const onSaved = (config) => {
    revision += 1
    enabled = config.settings?.agentSelect === true
    sync()
  }
  ctx.inject(['tools'], (scope) => {
    scope.effect(() => {
      const tools = scope.tools
      let disposeTool
      sync = () => {
        if (enabled && !disposeTool) {
          disposeTool = tools.register(createSelectTool(dependencies, () => enabled))
        } else if (!enabled && disposeTool) {
          disposeTool()
          disposeTool = undefined
        }
      }
      sync()
      return () => {
        sync = () => {}
        disposeTool?.()
      }
    }, 'digital-earth optional select')
  })
  const initialRevision = revision
  void load().then((config) => {
    if (revision === initialRevision) onSaved(config)
  }).catch(() => {})
  return onSaved
}
