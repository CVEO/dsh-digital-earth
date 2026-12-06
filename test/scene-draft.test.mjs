import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAskAgent } from '../src/client/scene/ask-agent.js'
import { sendSceneDraft } from '../src/client/scene/share-session.js'

const draft = { text: 'Scene A', session: 'a', image: 'data:image/jpeg;base64,YQ==' }
test('a panel previews the frozen capture locally before choosing a destination', async () => {
  let preview
  const ask = createAskAgent({ getSession: () => null, getViewer: () => assert.fail(), getLayers: () => assert.fail(),
    onPreview: scene => { preview = scene }, t: key => key, showToast: () => assert.fail() })
  await ask.askSelection({ kind: 'screen', frame: { image: draft.image, captured_at: 'original', layers: ['Bridge'] } })
  assert.equal(preview.session, null)
  assert.equal(preview.image, draft.image)
  assert.match(preview.text, /original/)
  assert.match(preview.text, /Bridge/)
})

test('explicit destination receives text and image in one queued admission without touching its composer', async () => {
  const calls = []
  const sessions = { using(target, options, send) {
    assert.equal(target, 'b')
    return send({ ready: Promise.resolve({ session: { prompt(...args) { calls.push(args); return { ok: true, value: { accepted: true } } } } }) })
  } }
  await sendSceneDraft({ sessions, draft, target: 'b', question: 'Why?', includeImage: true, requestId: 'unique', checkImageSharing: async () => true })
  assert.deepEqual(calls, [[[ { type: 'text', text: 'Why?\n\nScene A' }, { type: 'image', mediaType: 'image/jpeg', data: 'YQ==', name: 'digital-earth.jpg' } ], 'queue', undefined, 'unique']])
})

test('disabled image sharing still admits a text-only chat prompt', async () => {
  const posted = []
  const sessions = { binding: () => ({ session: { prompt(content) { posted.push(content); return {ok:true,value:{accepted:true}} } } }) }
  const opts = {sessions, target:'a', draft, checkImageSharing:async () => false}
  await assert.rejects(sendSceneDraft({...opts,includeImage:true}), /sharingDisabled/)
  assert.equal(posted.length,0)
  await sendSceneDraft({...opts,includeImage:false})
  assert.deepEqual(posted,[[{type:'text',text:'Scene A'}]])
})

test('missing target, unavailable session, bad screenshot and rejected admission stay distinguishable', async () => {
  const send = options => sendSceneDraft({ draft, target: 'a', ...options })
  await assert.rejects(send({ target: '' }), /noSession/)
  await assert.rejects(send({}), /unsupported/)
  await assert.rejects(send({ draft: { ...draft, image: 'bad' }, includeImage: true }), /retake/)
  await assert.rejects(send({ sessions: { binding: () => ({ session: { prompt: () => ({ ok: false }) } }) } }), /rejected/)
})
