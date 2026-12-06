import React from 'react'
import { service } from '../runtime.js'
import { sendSceneDraft } from '../scene/share-session.js'
import { useDialogA11y } from './use-dialog-a11y.js'

const h = React.createElement

async function imageSharingAllowed(url, signal) {
  try {
    const response = await fetch(url, { credentials: 'same-origin', headers: { 'x-dsh-panel': 'image-sharing' }, signal })
    return response.ok && (await response.json()).allowed === true
  } catch { return false }
}

function requestIdentity() {
  if (crypto.randomUUID) return crypto.randomUUID()
  // getRandomValues also works on a phone connected to a local HTTP host.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export function SceneDraft({ draft, policyUrl, t, onClose, onSent }) {
  const sessions = service('sessions')
  const list = sessions?.list
  const catalog = React.useSyncExternalStore(
    React.useCallback(fn => list?.subscribe?.(fn) ?? (() => {}), [list]),
    React.useCallback(() => list?.getSnapshot?.() ?? null, [list]),
    () => null,
  )
  const [target, setTarget] = React.useState(draft.session || '')
  const [question, setQuestion] = React.useState('')
  const [allowed, setAllowed] = React.useState(null)
  const [includeImage, setIncludeImage] = React.useState(false)
  React.useEffect(() => {
    if (!draft.image) return
    const request = new AbortController()
    void imageSharingAllowed(policyUrl, request.signal).then(ok => {
      if (request.signal.aborted) return
      setAllowed(ok)
      setIncludeImage(ok)
    })
    return () => request.abort()
  }, [draft.image, policyUrl])
  const [notice, setNotice] = React.useState('')
  const supported = Boolean(sessions?.using || sessions?.binding)
  const [busy, setBusy] = React.useState(false)
  const locked = React.useRef(false)
  const attempt = React.useRef(null)
  const title = React.useId()
  const dialogRef = useDialogA11y({ open: true, onEscape: () => { if (!locked.current) onClose() } })
  const rows = (catalog?.ids ?? []).map(id => catalog.byId[id]).filter(row => row && row.origin !== 'subagent')

  async function send() {
    if (locked.current || !target) return
    locked.current = true
    setBusy(true)
    setNotice('')
    try {
      let destination = target
      if (target === '__new__') {
        if (!sessions?.create) throw new Error('draft.unsupported')
        destination = await sessions.create()
        setTarget(destination)
      }
      const key = JSON.stringify([destination, question, includeImage])
      if (attempt.current?.key !== key) attempt.current = { key, id: requestIdentity() }
      await sendSceneDraft({ sessions, target: destination, draft, question, includeImage, requestId: attempt.current.id,
        checkImageSharing: () => imageSharingAllowed(policyUrl) })
      onSent()
    } catch (error) {
      if (error.message === 'parse.sharingDisabled') {
        setAllowed(false)
        setIncludeImage(false)
        return
      }
      const code = ['draft.retake', 'draft.unsupported', 'draft.noSession'].includes(error.message) ? error.message : 'draft.rejected'
      setNotice(t(code))
    } finally {
      locked.current = false
      setBusy(false)
    }
  }

  return h('div', { className: 'mv-modal' }, h('div', {
    ref: dialogRef, className: 'mv-dialog mv-scene-share', role: 'dialog', 'aria-modal': true, 'aria-labelledby': title,
  }, h('header', null, h('b', { id: title }, t('draft.preview'))),
  h('div', { className: 'body' },
    h('label', { className: 'mv-field' }, t('draft.to'), h('select', { value: target, disabled: busy, onChange: e => setTarget(e.target.value) },
          h('option', { value: '', disabled: true }, t('draft.noSession')),
          !rows.some(row => row.id === target) && target && target !== '__new__' && h('option', { value: target }, t('draft.current')),
          rows.map(row => h('option', { key: row.id, value: row.id }, row.displayTitle || row.id)),
          sessions?.create && h('option', { value: '__new__' }, t('draft.new')))),
    allowed === false && h('p', { className: 'mv-note' }, t('parse.sharingDisabled')),
    draft.image ? h(React.Fragment, null,
      h('label', { className: 'mv-note' }, h('input', { type: 'checkbox', checked: includeImage, disabled: busy || !allowed, onChange: e => setIncludeImage(e.target.checked) }), ' ', t('draft.image')),
      includeImage && h('img', { alt: t('draft.image'), src: draft.image, style: { display: 'block', width: '100%', maxHeight: '28dvh', objectFit: 'contain' } }))
      : h('p', { className: 'mv-note' }, t('draft.textOnly')),
    h('details', { open: true }, h('summary', null, t('draft.context')), h('p', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, draft.text)),
    h('label', { className: 'mv-field' }, t('draft.question'), h('textarea', { rows: 2, maxLength: 2000, value: question, disabled: busy, onChange: e => setQuestion(e.target.value) })),
    (notice || !supported) && h('div', { role: 'alert', className: 'mv-note' },
      notice || t('draft.unsupported'), draft.image && h('a', { href: draft.image, download: 'digital-earth.jpg' }, ' ', t('draft.download')))),
  h('div', { className: 'footer' },
    h('button', { type: 'button', className: 'mv-cta', disabled: busy, onClick: onClose }, t('btn.cancel')),
    h('button', { type: 'button', className: 'mv-cta primary', disabled: busy || !target || !supported, onClick: send }, t(busy ? 'draft.sending' : 'draft.send')))))
}
