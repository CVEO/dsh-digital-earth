import { readFile } from 'node:fs/promises'
import { PLACE_MODEL_FILE } from './constants.js'
import { serialized, writeJsonAtomic } from './fs-util.js'
import { createPlaceRewriter } from './place-rewrite.js'
import { createExternalPlaceModels } from './place-external-models.js'
import { conversationPlaceModel, placeModelDirectory } from './place-llm.js'

const followDSH = { provider: 'dsh-default', model: 'auto' }
const followsDSH = choice => choice?.provider === followDSH.provider && choice.model === followDSH.model

function modelSelection(value) {
  const id = text => typeof text === 'string' && text.length <= 200 && /^[^\u0000-\u0020]+$/u.test(text)
  return id(value?.provider) && id(value?.model) ? { provider: value.provider, model: value.model } : null
}

export function createPlaceModelSettings(ctx, getService, { file = PLACE_MODEL_FILE, external } = {}) {
  let selected
  const directory = async () => (await Promise.all([
    placeModelDirectory(getService).catch(() => []), external?.directory() ?? [],
  ])).flat()
  const defaultModel = async (sessionId, signal) => {
    return modelSelection(await conversationPlaceModel(getService, sessionId, signal))
  }

  async function save(choice) {
    await writeJsonAtomic(file, { ...choice, version: 2 }, { mode: 0o600 })
    selected = choice
    return choice
  }

  function preference() {
    if (selected) return selected
    return serialized(file, async () => {
      if (selected) return selected
      try {
        const data = JSON.parse(await readFile(file, 'utf8'))
        const stored = modelSelection(data)
        if (stored && (data.version === 2 || stored.provider.startsWith('place-external:'))) return (selected = stored)
      } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
      }
      return (selected = followDSH)
    })
  }

  async function current({ sessionId } = {}, signal) {
    const choice = await preference()
    return followsDSH(choice) ? defaultModel(sessionId, signal) : choice
  }

  async function list() {
    const [groups, selection] = await Promise.all([directory(), preference()])
    return { groups, selected: selection }
  }

  async function choose(value) {
    const choice = modelSelection(value)
    if (!choice) return null
    if (followsDSH(choice)) return serialized(file, () => save(followDSH))
    const options = await directory()
    if (!options.some(group => group.id === choice.provider && group.models.some(model => model.id === choice.model))) return null
    return serialized(file, () => save(choice))
  }

  return { current, list, choose }
}

export function placeModelServices(ctx, getService) {
  const externalModels = createExternalPlaceModels()
  const aiModels = createPlaceModelSettings(ctx, getService, { external: externalModels })
  return { aiModels, externalModels, rewrite: createPlaceRewriter(ctx, getService, { selectModel: aiModels.current, externalModels }) }
}
