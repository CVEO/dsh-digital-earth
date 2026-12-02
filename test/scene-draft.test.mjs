import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addSceneToComposer, createAskAgent, dismissScene, pendingScene, setPendingScene } from '../src/client/scene/ask-agent.js'

const t = key => key
const draft = { session: 'a', text: 'scene quote', image: 'frozen-image' }

function input() {
  const calls = []
  return { calls, insertQuote: value => (calls.push(['quote', value]), true),
    focus: () => calls.push(['focus']), notify: (...args) => calls.push(args),
    submit: () => assert.fail('Only the user can submit the native composer') }
}

test('a selected scene enters the existing draft and the frozen image is offered for paste', async () => {
  const target = input()
  const copied = []
  const ok = await addSceneToComposer(draft, 'a', t, { resolveInput: () => target, copy: image => copied.push(image) })
  assert.equal(ok, true)
  assert.deepEqual(copied, ['frozen-image'])
  assert.deepEqual(target.calls, [['quote', 'scene quote'], ['focus'], ['info', 'draft.paste']])
})

test('wrong or busy session does not receive an image', async () => {
  const never = () => assert.fail('unexpected input or clipboard access')
  assert.equal(await addSceneToComposer(draft, 'b', t, { resolveInput: never, copy: never }), false)
  assert.equal(await addSceneToComposer(draft, 'a', t, { resolveInput: () => ({ insertQuote: () => false }), copy: never }), false)
})

test('denied clipboard keeps an explicit file fallback in its own session', async () => {
  setPendingScene(null)
  await addSceneToComposer(draft, 'a', t, { resolveInput: input, copy: () => Promise.reject(new Error()) })
  assert.equal(pendingScene('b'), null)
  const fallback = pendingScene('a')
  assert.equal(fallback.download, true)
  assert.equal(fallback.image, draft.image)
  dismissScene(fallback)
  assert.equal(pendingScene('a'), null)
})

test('standalone selection awaits a destination and preserves capture metadata after navigation', async () => {
  setPendingScene(null)
  const session = createAskAgent({ getSession: () => null, getViewer: () => assert.fail(),
    getLayers: () => assert.fail(), openConversation() {}, t, showToast() {} })
  await session.askSelection({ kind: 'screen', frame: { image: 'frozen', captured_at: 'original', layers: ['Bridge'], camera: { lon: 11 } } })
  const staged = pendingScene('b')
  assert.match(staged.text, /original/)
  assert.match(staged.text, /Bridge/)
  assert.match(staged.text, /draft.kind.screen/)
  assert.doesNotMatch(staged.text, /m²/)
  await addSceneToComposer(staged, 'b', t, { resolveInput: input, copy() {} })
  assert.equal(pendingScene('a'), null)
})
