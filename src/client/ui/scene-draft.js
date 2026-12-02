import React from 'react'
import { addSceneToComposer, pendingScene, dismissScene, subscribePendingScene } from '../scene/ask-agent.js'

export function SceneDraft({ sessionId, t }) {
  const draft = React.useSyncExternalStore(subscribePendingScene, () => pendingScene(sessionId), () => null)
  const [notice, setNotice] = React.useState('')
  if (!draft || !sessionId || (draft.session && draft.session !== sessionId)) return null
  const useHere = async () => {
    try {
      await addSceneToComposer(draft, sessionId, t, { notify: setNotice })
    } catch { setNotice(t('draft.blocked')) }
  }
  return React.createElement('div', { role: 'group', 'aria-label': t('draft.context') },
    draft.download
      ? React.createElement('a', { href: draft.image, download: 'digital-earth.jpg' }, t('draft.download'))
      : React.createElement('button', { type: 'button', onClick: () => void useHere() }, t('draft.useHere')),
    React.createElement('button', { type: 'button', onClick: () => dismissScene(draft) }, t('btn.close')),
    notice && React.createElement('span', { role: 'status' }, notice))
}
