/**
 * Host entry of the Digital Earth plugin.
 *
 * v1.5 split: every implementation module lives under src/host/. This file only
 * injects the DSH services, wires the plugin at startup, and re-exports the
 * public seams the test suite imports from the package root.
 */
import { createBridge } from './src/host/bridge.js'
import { createRecentDirectories } from './src/host/directories.js'
import { mountEarthCommand } from './src/host/commands.js'
import { mountExtensionService } from './src/host/extension-service.js'
import { registerRoutes } from './src/host/routes.js'
import { mountAgentTools } from './src/host/tools/registry.js'
import { createPlaceService } from './src/host/place-search.js'
import { optionalPlaceServices } from './src/host/place-llm.js'
import { placeModelServices } from './src/host/place-model.js'
import { mountOptionalSelect } from './src/host/tools/optional-select.js'

export const inject = ['webServer', 'connection']

export function apply(ctx) {
  // Directories this page opened through `/scan`; tile files are served only from
  // them, so a token holder cannot read arbitrary paths on the machine.
  const allowedDirs = new Set()
  // Commands from Host tools to the open panel live for the plugin lifetime.
  const bridge = createBridge(allowedDirs)
  // Remembered folders are re-allowed in the background: apply() never blocks on disk.
  const directories = createRecentDirectories(allowedDirs)
  const directoriesReady = directories.restore().catch(() => {})
  const placeService = createPlaceService({ ...placeModelServices(ctx, optionalPlaceServices(ctx)), sourceOnly: true })
  const onSourcesSaved = mountOptionalSelect(ctx, { bridge, allowedDirs, searchPlaces: placeService.search, listPlaces: placeService.listProviders })
  registerRoutes(ctx, { allowedDirs, bridge, directories, directoriesReady, placeService, onSourcesSaved })
  mountAgentTools(ctx, bridge, allowedDirs, placeService)
  mountEarthCommand(ctx, bridge)
  mountExtensionService(ctx, { bridge })
}

export { createBridge } from './src/host/bridge.js'
export { renderEarthCommandStatus } from './src/host/commands.js'
export { mergeRecentDirectories } from './src/host/directories.js'
export { evidenceExportHandler } from './src/host/export.js'
export { vectorChatHandler, vectorExportHandler } from './src/host/export.js'
export { injectHandler } from './src/host/inject.js'
export { isLocalResolutionAllowed, resolveLocalTileset } from './src/host/local-resolve.js'
export { sceneSnapshotFile, sceneSnapshotHandler } from './src/host/snapshots.js'
export { normalizeConfig } from './src/host/sources.js'
export { reportHandler } from './src/host/storage.js'
export { ANALYZE_ACTIONS, normalizeAnalyzeRequest } from './src/host/tools/analyze.js'
export { normalizeDrawRequest } from './src/host/tools/draw.js'
export { normalizeMeasureRequest } from './src/host/tools/measure.js'
export { SYSTEM_PROMPT_SECTION } from './src/host/tools/registry.js'
export { SHADER_ACTIONS, SHADER_PRESETS, normalizeShaderRequest } from './src/host/tools/shader.js'
