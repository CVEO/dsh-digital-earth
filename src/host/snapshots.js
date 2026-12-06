/**
 * Per-session scene snapshot store and retention.
 *
 * v1.5 host split: implementation moved verbatim from the index.js monolith.
 */
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { MAX_SCENE_BODY, MAX_SCENE_FILES, SCENES_DIR } from './constants.js'
import { snapshotWithoutCredentials } from '../shared/source-url.js'
import { pruneByMtime, serialized, writeJsonAtomic } from './fs-util.js'
import { sendJson, sendText } from './http.js'
import { validSessionId } from './session.js'

// ---------------------------------------------------------------------------
// Per-session scene snapshots: the panel persists camera, layers and overlays so
// a remounted tab restores them. The JSON is page-only data and never enters a
// tool result; the session id is hashed into the file name.
// ---------------------------------------------------------------------------

/** Deterministic, filesystem-safe file name for one session id. */
export function sceneSnapshotFile(sessionId) {
  return join(SCENES_DIR, `${createHash('sha256').update(sessionId).digest('hex')}.json`)
}

const saveSnapshot = (file, stored) => writeJsonAtomic(file, stored, { space: 0, trailingNewline: false })

async function readSnapshot(file, session) {
  const stored = JSON.parse(await fs.readFile(file, 'utf8'))
  if (stored?.session !== session || !stored.snapshot || typeof stored.snapshot !== 'object') return { snapshot: null }
  const snapshot = snapshotWithoutCredentials(stored.snapshot)
  if (snapshot !== stored.snapshot) {
    // A read-only store can still return a clean response.
    await saveSnapshot(file, { ...stored, snapshot }).catch(() => {})
  }
  return { snapshot, savedAt: typeof stored.savedAt === 'string' ? stored.savedAt : null }
}

/** GET/PUT one session's scene snapshot. */
export async function sceneSnapshotHandler(req, res) {
  let parsed
  try {
    parsed = new URL(req.url ?? '/', 'http://localhost')
  } catch {
    return sendText(res, 400, 'bad request')
  }
  const hasQuerySession = parsed.searchParams.has('session')
  const querySession = parsed.searchParams.get('session') ?? ''
  if (req.method === 'GET') {
    if (!validSessionId(querySession)) return sendText(res, 400, 'missing or invalid session')
    const file = sceneSnapshotFile(querySession)
    try {
      return sendJson(res, 200, await serialized(file, () => readSnapshot(file, querySession)))
    } catch {
      // Missing, unreadable or corrupt: the page falls back to its local cache.
      return sendJson(res, 200, { snapshot: null })
    }
  }
  if (req.method !== 'PUT') {
    if (!validSessionId(querySession)) return sendText(res, 400, 'missing or invalid session')
    return sendText(res, 405, 'method not allowed')
  }
  // An explicitly provided query session must be valid; do not mask it with body.session.
  if (hasQuerySession && !validSessionId(querySession)) {
    return sendText(res, 400, 'missing or invalid session')
  }
  let body = ''
  try {
    for await (const chunk of req) {
      body += chunk
      if (body.length > MAX_SCENE_BODY) {
        req.destroy()
        return sendText(res, 413, 'payload too large')
      }
    }
  } catch {
    return sendText(res, 400, 'bad request')
  }
  let payload
  try {
    payload = JSON.parse(body)
  } catch {
    return sendText(res, 400, 'invalid json')
  }
  // Prefer query session; fall back to body.session when query omits it (e.g. older clients).
  const session = hasQuerySession ? querySession : (typeof payload?.session === 'string' ? payload.session : '')
  if (!validSessionId(session)) return sendText(res, 400, 'missing or invalid session')
  const snapshot = payload?.snapshot
  if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return sendText(res, 400, 'invalid snapshot')
  }
  const file = sceneSnapshotFile(session)
  const stored = { version: 1, session, savedAt: new Date().toISOString(), snapshot: snapshotWithoutCredentials(snapshot) }
  try {
    await serialized(file, () => saveSnapshot(file, stored))
  } catch (error) {
    return sendText(res, 500, `save failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  void pruneSceneSnapshots().catch(() => {})
  return sendJson(res, 200, { ok: true, savedAt: stored.savedAt })
}

/** Keep the newest MAX_SCENE_FILES snapshots; older sessions are dropped. */
async function pruneSceneSnapshots() {
  await pruneByMtime(SCENES_DIR, MAX_SCENE_FILES, { match: (name) => name.endsWith('.json') })
}
