import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { API, TOKEN, REMOTE_PROXY_TIMEOUT_MS, MAX_REMOTE_QUERY } from './constants.js'
import { blockedHost } from './paths.js'
import { sendJson } from './http.js'

export const PROVIDER_RESOURCES = `${API}/provider/${TOKEN}`
const fail = (status, code) => Object.assign(new Error(code), { status })
const allowedEndpoint = (value) => {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || blockedHost(url.href)) throw fail(403, 'endpoint')
  return url
}

function resourcePath(raw) {
  if (raw.length > 8192 || /[\\\x00-\x1f]/.test(raw)) throw fail(400, 'path')
  for (const segment of raw.split('/')) {
    let plain
    try { plain = decodeURIComponent(segment) } catch { throw fail(400, 'path') }
    if (plain === '.' || plain === '..' || /[\\/%\x00-\x1f]/.test(plain)) throw fail(400, 'path')
  }
  return raw
}

const directFetch = (_provider, url, init, run) => run(url, init)

function createUpstream(fetchConnection, fetchImpl) {
  return async function upstream(provider, url, token, accept, signal, range) {
    const headers = { ...(token && { Authorization: `Bearer ${token}` }), ...(accept && { Accept: accept }), ...(range && { Range: range }) }
    const response = await fetchConnection(provider, url, { headers, signal, redirect: 'manual' }, fetchImpl)
    if (response.ok) return response
    if ([401, 403].includes(response.status) && provider.type === 'ion') {
      // Some ion deployments report a missing assets:read scope as a 401.
      const reader = response.body?.getReader()
      let detail = ''
      if (reader) {
        try {
          const { value } = await reader.read()
          detail = new TextDecoder().decode(value?.subarray(0, 4096))
        } finally { await reader.cancel() }
      }
      const scope = response.status === 403 || /scope|permission|not allowed|not authorized to access/i.test(detail)
      throw fail(response.status, scope ? 'ion_asset_forbidden' : 'ion_token_invalid')
    }
    await response.body?.cancel()
    throw fail([401, 403, 404, 429].includes(response.status) ? response.status : 502, 'upstream')
  }
}

export function createIonAssetPager(fetchConnection = directFetch, fetchImpl = fetch) {
  const cursors = new Map()
  const upstream = createUpstream(fetchConnection, fetchImpl)
  return async (provider, cursor, signal = AbortSignal.timeout(REMOTE_PROXY_TIMEOUT_MS)) => {
    if (provider?.type !== 'ion') throw fail(404, 'provider')
    if (!provider.key) throw fail(401, 'ion_token_missing')
    const providerId = provider.id
    const url = new URL('v1/assets', allowedEndpoint(provider.url.replace(/\/?$/, '/')))
    if (cursor) {
      const next = cursors.get(cursor)
      if (!next || next.providerId !== providerId || next.path !== url.href || next.expires < Date.now()) throw fail(400, 'page')
      url.search = next.search
    }
    const response = await upstream(provider, url, provider.key, 'application/json', signal)
    const data = await response.json()
    const items = (data.items || []).filter(a => ['IMAGERY','TERRAIN','3DTILES'].includes(a.type))
      .map(({ id, name, type }) => ({ id, name, type }))
    const link = /<([^>]+)>\s*;\s*rel="?next"?(?:,|$)/i.exec(response.headers.get('link') || '')
    let nextPage = null
    if (link) {
      const next = new URL(link[1], url)
      if (next.origin !== url.origin || next.pathname !== url.pathname || next.search === url.search) throw fail(502, 'page')
      nextPage = randomUUID()
      if (cursors.size >= 256) cursors.delete(cursors.keys().next().value)
      cursors.set(nextPage, { providerId, path: url.origin + url.pathname, search: next.search, expires: Date.now() + 300_000 })
    }
    return { items, nextPage }
  }
}

export function createProviderResourceHandler({ lookup, streamRemoteBody, fetchImpl = fetch, fetchConnection = directFetch, base = PROVIDER_RESOURCES }) {
  const upstream = createUpstream(fetchConnection, fetchImpl)
  const assetPage = createIonAssetPager(fetchConnection, fetchImpl)
  const endpoints = new Map()
  const inflight = new Map()
  const active = new Map()

  async function stream(provider, target, token, req, res) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REMOTE_PROXY_TIMEOUT_MS)
    timer.unref?.()
    try {
      const range = /^bytes=\d+-\d*$/.test(req.headers?.range) ? req.headers.range : undefined
      const response = await upstream(provider, target, token, req.headers?.accept, controller.signal, range)
      if (!response.body) throw fail(502, 'upstream')
      const contentRange = response.headers.get('content-range')
      res.writeHead(response.status, {
        'content-type': response.headers.get('content-type') || 'application/octet-stream',
        'cache-control': response.headers.get('cache-control')?.match(/(?:no-store|no-cache|must-revalidate|max-age=\d+)/gi)?.reduce((value, directive) => value + ', ' + directive, 'private') || 'private, no-store',
        ...(contentRange && { 'content-range': contentRange }),
      })
      streamRemoteBody(Readable.fromWeb(response.body), req, res, { controller, timer })
    } catch (err) {
      clearTimeout(timer)
      throw err
    }
  }

  function endpoint(provider, id, refresh) {
    const cacheKey = [provider.id, provider.url, provider.key, provider.proxy, id].join('|')
    const cached = endpoints.get(cacheKey)
    if (!refresh && cached?.expires > Date.now()) return Promise.resolve(cached.value)
    if (inflight.has(cacheKey)) return inflight.get(cacheKey)
    const request = (async () => {
      const url = new URL(`v1/assets/${id}/endpoint`, allowedEndpoint(provider.url.replace(/\/?$/, '/')))
      const response = await upstream(provider, url, provider.key, 'application/json', AbortSignal.timeout(REMOTE_PROXY_TIMEOUT_MS))
      const value = await response.json()
      if (!['IMAGERY', 'TERRAIN', '3DTILES'].includes(value?.type)) throw fail(422, 'ion_asset_type')
      if (value.accessToken === provider.key) throw fail(502, 'upstream')
      if (!value.externalType) allowedEndpoint(value.url)
      if (endpoints.size >= 128) endpoints.delete(endpoints.keys().next().value)
      endpoints.set(cacheKey, { value, expires: Date.now() + 5 * 60_000 })
      return value
    })().finally(() => inflight.delete(cacheKey))
    inflight.set(cacheKey, request)
    return request
  }

  return async (req, res) => {
    try {
      if (req.method !== 'GET') throw fail(405, 'method')
      const [rawPath, query = ''] = (req.url ?? '').split(/\?(.*)/s)
      if (!rawPath.startsWith(base + '/') || query.length > MAX_REMOTE_QUERY) throw fail(400, 'path')
      const [, providerId, ...parts] = resourcePath(rawPath.slice(base.length)).split('/')
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(providerId)) throw fail(404, 'provider')
      const provider = await lookup(providerId)
      if (!provider) throw fail(404, 'provider')
      const count = active.get(providerId) || 0
      if (count >= 24) throw fail(429, 'busy')
      active.set(providerId, count + 1)
      let finished = false
      const release = () => {
        if (finished) return
        finished = true
        const remaining = active.get(providerId) - 1
        if (remaining) active.set(providerId, remaining)
        else active.delete(providerId)
      }
      res.once('close', release)
      res.once('finish', release)
      const path = parts.join('/')
      if (provider.type === 'map' || provider.type === 'tianditu') {
        if (provider.type === 'tianditu' && !provider.key) throw fail(401, 'provider_key_missing')
        const proxied = !!provider.key || provider.proxy !== 'direct'
        if (path === 'policy') return sendJson(res, 200, { proxied })
        if (!path.startsWith('map/') || !proxied) throw fail(404, 'resource')
        const root = new URL(provider.type === 'tianditu' ? 'https://t0.tianditu.gov.cn/' : provider.url)
        if (!['http:', 'https:'].includes(root.protocol) || root.username || root.password || blockedHost(root.href)) throw fail(403, 'endpoint')
        const target = new URL(root.origin)
        target.pathname = '/' + path.slice(4)
        const scope = root.pathname.replace(/\/$/, '')
        if (target.pathname !== scope && !target.pathname.startsWith(scope + '/')) throw fail(403, 'path')
        target.search = query
        for (const [name, value] of target.searchParams) {
          if (value === '{key}') {
            if (!provider.key) throw fail(401, 'provider_key_missing')
            target.searchParams.set(name, provider.key)
          }
        }
        if (provider.type === 'tianditu') {
          target.searchParams.set('tk', provider.key)
        }
        return await stream(provider, target, '', req, res)
      }
      if (provider.type !== 'ion') throw fail(404, 'provider')
      if (!provider.key) throw fail(401, 'ion_token_missing')
      if (path === 'v1/assets') {
        return sendJson(res, 200, await assetPage(provider, new URLSearchParams(query).get('cursor')))
      }
      const match = /^v1\/assets\/([1-9]\d*)\/endpoint$/.exec(path)
      if (match) {
        const value = await endpoint(provider, match[1], true)
        const expected = new URLSearchParams(query).get('expected')
        if (expected && expected !== value.type) throw fail(422, 'ion_asset_type')
        if (provider.proxy === 'direct') return sendJson(res, 200, value)
        if (value.type === '3DTILES' && value.externalType === '3DTILES') {
          const root = allowedEndpoint(value.options.url)
          root.search = ''
          return sendJson(res, 200, { type: value.type, externalType: value.externalType,
            options: { url: root.href }, attributions: value.attributions || [],
            dshProxyBase: `${base}/${providerId}/external/${match[1]}` })
        }
        if (value.externalType) throw fail(422, 'ion_external_proxy')
        const upstreamUrl = allowedEndpoint(value.url)
        const file = upstreamUrl.pathname.split('/').pop()
        const local = `${base}/${providerId}/assets/${match[1]}/${file}`
        return sendJson(res, 200, { type: value.type, url: local, accessToken: '', attributions: value.attributions })
      }
      const external = /^external\/([1-9]\d*)\/(.*)$/.exec(path)
      if (external && provider.proxy !== 'direct') {
        const value = await endpoint(provider, external[1], false)
        if (value.type !== '3DTILES' || value.externalType !== '3DTILES') throw fail(404, 'resource')
        const root = allowedEndpoint(value.options.url)
        const target = new URL(root)
        target.pathname = '/' + external[2]
        if (!target.pathname.startsWith(new URL('./', root).pathname)) throw fail(403, 'path')
        target.search = query
        for (const [name, credential] of root.searchParams) {
          if (!target.searchParams.has(name) || /key|token|signature/i.test(name)) target.searchParams.set(name, credential)
        }
        return await stream(provider, target, '', req, res)
      }
      const tile = /^assets\/([1-9]\d*)\/(.*)$/.exec(path)
      if (!tile || provider.proxy === 'direct') throw fail(404, 'resource')
      const value = await endpoint(provider, tile[1], false)
      if (value.externalType) throw fail(422, 'ion_external_proxy')
      const root = allowedEndpoint(value.url)
      const target = new URL('./', root)
      target.pathname += tile[2]
      target.search = query || root.search
      if (!target.href.startsWith(new URL('./', root).href)) throw fail(403, 'path')
      return await stream(provider, target, value.accessToken, req, res)
    } catch (err) {
      sendJson(res, err.status || 502, { error: err.status ? err.message : 'upstream' })
    }
  }
}
