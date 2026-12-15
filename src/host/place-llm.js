import { validSessionId } from './session.js'

export function optionalPlaceServices(ctx) {
  const services = new Map()
  for (const name of ['llm', 'agentDefaultModel', 'sessionController']) {
    ctx.inject?.([name], scope => {
      services.set(name, scope[name])
      return () => services.delete(name)
    })
  }
  return name => {
    try { return services.get(name) ?? ctx.get?.(name, false) ?? ctx[name] }
    catch { return undefined }
  }
}

export async function conversationPlaceModel(getService, sessionId, signal) {
  if (validSessionId(sessionId)) {
    const sessions = getService('sessionController')
    try {
      const projection = await sessions?.projections?.({ sessionId }, signal)
      const selection = projection?.values?.modelSelection?.next
      if (selection?.provider && selection?.model) return selection
    } catch { signal?.throwIfAborted() }
  }
  return getService('agentDefaultModel')?.currentSelection?.()
}

export async function placeModelDirectory(getService) {
  const catalog = await getService('sessionController')?.modelCatalog?.()
  return (catalog?.groups ?? []).map(group => ({ id: group.id, name: group.name,
    models: group.models.map(({ id, name }) => ({ id, name: name || id })) }))
}

export async function streamPlaceText(llm, request, onReasoningLimit) {
  const content = new Map()
  let reasoning = 0
  let finished = false
  for await (const event of llm.stream(request)) {
    request.signal.throwIfAborted()
    if (event.type === 'reasoning-delta' && (reasoning += event.text?.length ?? 0) > 160) {
      onReasoningLimit()
      return ''
    }
    const index = event.index ?? 0
    if (event.type === 'text-delta') content.set(index, (content.get(index) ?? '') + event.text)
    if (event.type === 'block-end' && event.block?.type === 'text') content.set(index, event.block.text)
    if ([...content.values()].reduce((sum, text) => sum + text.length, 0) > 2200) return ''
    if (event.type === 'finish') finished = ['stop', 'end_turn', 'eos', 'completed'].includes(event.reason?.kind)
  }
  return finished ? [...content.values()].join('') : ''
}
