/** Submit one frozen preview through the public DSH session API. */
export async function sendSceneDraft({ sessions, target, draft, question, includeImage, requestId, checkImageSharing }) {
  if (!target) throw new Error('draft.noSession')
  const text = [question?.trim(), draft.text].filter(Boolean).join('\n\n')
  const content = [{ type: 'text', text }]
  if (includeImage) {
    const match = /^data:(image\/(?:jpeg|png));base64,([\w+/=]+)$/.exec(draft.image ?? '')
    if (!match) throw new Error('draft.retake')
    content.push({ type: 'image', mediaType: match[1], data: match[2], name: 'digital-earth.' + (match[1] === 'image/jpeg' ? 'jpg' : 'png') })
  }

  async function submit(binding) {
    if (!binding?.session?.prompt) throw new Error('draft.unsupported')
    if (includeImage && !await checkImageSharing?.()) throw new Error('parse.sharingDisabled')
    const result = await binding.session.prompt(content, 'queue', undefined, requestId)
    if (!result?.ok || result.value?.accepted !== true) throw new Error('draft.rejected')
  }
  if (typeof sessions?.using === 'function') {
    return sessions.using(target, { source: 'controllerOperation' }, async ref => submit(await ref.ready))
  }
  return submit(sessions?.binding?.(target))
}
