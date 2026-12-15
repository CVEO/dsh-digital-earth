import { addAbortListener } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { conversationPlaceModel, streamPlaceText } from './place-llm.js'
import { isExternalPlaceModel, requestExternalPlaceRewrite } from './place-external-models.js'

const SYSTEM = `Resolve a place search. Return only compact JSON: {"canonicalQueries":[],"regionHint":{"countryCode":"ISO alpha-2","city":"","region":""},"subQueries":[]}.
Turn descriptions, nicknames and typos into up to 3 specific searchable names. Include local spellings and names in the map language. Prefer the requested building, attraction or campus part over its parent. Give up to 4 known child places. Honor explicit locations. Use the optional map center only to break ties and include city-qualified alternatives for real ambiguities. Omit unknown fields. Never supply coordinates or invent places.`

export const placeTerm = value => typeof value === 'string' && /^[\p{L}\p{M}\p{N}\p{Zs}\p{Pd}.,、·'’()#&/・]{2,100}$/u.test(value.trim()) && /[\p{L}\p{N}]/u.test(value)
  ? value.trim().normalize('NFC') : ''
const terms = (value, limit) => Array.isArray(value) ? [...new Set(value.slice(0, 12).map(placeTerm).filter(Boolean))].slice(0, limit) : []
const modelWait = 2500
const modelTokens = 256

export function parsePlaceRewrite(text) {
  const data = JSON.parse(text.trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, ''))
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const canonicalQueries = terms(data.canonicalQueries, 3)
  const subQueries = terms(data.subQueries, 4)
  const country = data.regionHint?.countryCode
  const countryCode = typeof country === 'string' && /^[a-z]{2}$/iu.test(country) ? country.toUpperCase() : ''
  const city = placeTerm(data.regionHint?.city)
  const region = placeTerm(data.regionHint?.region)
  const regionHint = countryCode || city || region ? { countryCode, city, region } : null
  return canonicalQueries.length || subQueries.length || regionHint ? { canonicalQueries, regionHint, subQueries } : null
}

function readPlaceRewrite(text) {
  try { return text.length <= 2200 ? parsePlaceRewrite(text) : null }
  catch { return null }
}

export async function probeExternalPlaceModel(config, upstream, fetchImpl) {
  const start = performance.now()
  const signal = AbortSignal.any([upstream, AbortSignal.timeout(5000)].filter(Boolean))
  let status
  try {
    const text = await requestExternalPlaceRewrite(config, { system: SYSTEM, query: '北京故宫', language: 'zh', signal, fetchImpl })
    status = readPlaceRewrite(text)?.canonicalQueries.length ? 'ok' : 'format'
  } catch (error) {
    status = signal.aborted ? 'timeout' : [401, 403].includes(error.status) ? 'credentials' :
      error.status === 404 ? 'missing' : error.status === 429 ? 'rate' : 'failed'
  }
  const elapsedMs = Math.round(performance.now() - start)
  return { status: status === 'ok' && elapsedMs > modelWait ? 'slow' : status, elapsedMs }
}

export function createPlaceRewriter(ctx, getService, { selectModel, externalModels, fetchImpl, now = Date.now, timeout = modelWait } = {}) {
  const cache = new Map()
  return async ({ query, language, viewport, sessionId }, upstream) => {
    const start = performance.now()
    const stoppedThinking = new AbortController()
    const signal = AbortSignal.any([upstream, AbortSignal.timeout(timeout), stoppedThinking.signal].filter(Boolean))
    const mapCenter = viewport ? [viewport.lon, viewport.lat].map(value => Math.round(value * 4) / 4) : undefined
    const input = { query, language, mapCenter }
    signal.throwIfAborted()
    let modelName
    const outcome = (status, detail) => ({ status, ...detail, modelName, elapsedMs: Math.round(performance.now() - start) })
    const fallback = reason => outcome('fallback', { reason })
    let listener
    const stopped = new Promise(resolve => { listener = addAbortListener(signal, () => resolve(fallback(stoppedThinking.signal.aborted ? 'reasoning' : 'timeout'))) })
    try {
      const work = async () => {
        const model = await (selectModel ? selectModel({ sessionId }, signal) : conversationPlaceModel(getService, sessionId, signal))
        if (!model?.model || !model?.provider || signal.aborted) return fallback('unavailable')
        modelName = model.model
        const external = isExternalPlaceModel(model.provider)
        const config = external && await externalModels?.resolve(model.provider)
        const llm = external ? null : getService('llm')
        if (external ? !config : typeof llm?.stream !== 'function') return fallback('unavailable')
        if (external) modelName = config.name || config.model
        const key = JSON.stringify([model.provider, model.model, config?.revision, input])
        const hit = cache.get(key)
        if (hit?.until > now()) {
          cache.delete(key)
          cache.set(key, hit)
          return outcome('cached', { rewrite: hit.rewrite })
        }
        const metadata = typeof llm?.resolveModelInfo === 'function' ? await Promise.race([
          Promise.resolve().then(() => llm.resolveModelInfo(model.provider, model.model, signal)).catch(() => null),
          wait(100, null, { ref: false }),
        ]) : null
        const efforts = metadata?.reasoning?.efforts ?? []
        const reasoningEffort = ['off', 'none', 'disabled', 'minimal', 'low'].find(id => efforts.some(effort => effort.id === id)) ?? 'off'
        signal.throwIfAborted()
        const text = config ? await requestExternalPlaceRewrite(config, { system: SYSTEM, ...input, signal, fetchImpl, maxTokens: modelTokens }) :
          await streamPlaceText(llm, { provider: model.provider, model: model.model, reasoningEffort,
          system: SYSTEM, messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify(input) }] }],
          signal, maxTokens: modelTokens,
        }, () => stoppedThinking.abort())
        const rewrite = readPlaceRewrite(text)
        if (!rewrite) return fallback('format')
        if (signal.aborted) return fallback('timeout')
        cache.delete(key)
        cache.set(key, { until: now() + 300000, rewrite })
        if (cache.size > 128) cache.delete(cache.keys().next().value)
        return outcome('used', { rewrite })
      }
      return await Promise.race([work().catch(() => fallback(signal.aborted ? 'timeout' : 'failed')), stopped])
    } finally { listener[Symbol.dispose]() }
  }
}
