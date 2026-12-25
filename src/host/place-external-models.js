import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PLACE_EXTERNAL_MODELS_FILE } from './constants.js'
import { serialized, writeJsonAtomic } from './fs-util.js'

const prefix = 'place-external:'
const text = (value, max) => typeof value === 'string' && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value) ? value.trim() : ''

function endpointUrl(value) {
  try {
    const url = new URL(text(value, 512))
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (url.username || url.password || url.search || url.hash || !(url.protocol === 'https:' || local && url.protocol === 'http:')) return ''
    return url.href.replace(/\/+$/u, '')
  } catch { return '' }
}

export function createExternalPlaceModels({ file = PLACE_EXTERNAL_MODELS_FILE } = {}) {
  async function read() {
    try { return JSON.parse(await readFile(file, 'utf8')) }
    catch (error) { if (error.code === 'ENOENT') return []; throw error }
  }

  async function list() {
    return (await read()).map(({ apiKey, revision, ...model }) => ({ ...model, hasKey: Boolean(apiKey) }))
  }

  async function save(input) {
    const baseUrl = endpointUrl(input?.baseUrl)
    const model = text(input?.model, 200)
    const name = text(input?.name, 100)
    const apiKey = text(input?.apiKey, 1024)
    if (!baseUrl || !name || !model || input?.apiKey && !apiKey) return false
    return serialized(file, async () => {
      const rows = await read()
      const previous = rows.find(row => row.id === input.id)
      if (input.id && !previous || !previous && rows.length >= 24) return false
      const value = { id: previous?.id ?? randomUUID(), revision: randomUUID(), baseUrl, model, name,
        apiKey: apiKey || (!input.clearKey && previous?.baseUrl === baseUrl ? previous.apiKey : '') }
      await writeJsonAtomic(file, previous ? rows.map(row => row.id === previous.id ? value : row) : [...rows, value], { mode: 0o600 })
      return { provider: `${prefix}${value.id}`, model: 'configured' }
    })
  }

  async function remove(id) {
    return serialized(file, async () => {
      const rows = await read()
      const next = rows.filter(row => row.id !== id)
      if (next.length === rows.length) return false
      await writeJsonAtomic(file, next, { mode: 0o600 })
      return true
    })
  }

  async function resolve(provider) {
    if (!provider.startsWith(prefix)) return null
    return entry(provider.slice(prefix.length))
  }

  const entry = async id => (await read()).find(row => row.id === id) ?? null

  async function directory() {
    return (await list()).map(row => ({ id: `${prefix}${row.id}`, name: row.name, models: [{ id: 'configured', name: row.model }] }))
  }

  return { list, save, remove, resolve, entry, directory }
}

export function isExternalPlaceModel(provider) {
  return provider.startsWith(prefix)
}

export async function requestExternalPlaceRewrite(config, { system, query, language, mapCenter, evidence, maxTokens = 256, signal, fetchImpl = globalThis.fetch }) {
  const endpoint = /\/chat\/completions$/iu.test(config.baseUrl) ? config.baseUrl : `${config.baseUrl}/chat/completions`
  const headers = { 'content-type': 'application/json', ...(config.apiKey && { authorization: `Bearer ${config.apiKey}` }) }
  const response = await fetchImpl(endpoint, { method: 'POST', redirect: 'error', headers, signal,
    body: JSON.stringify({ model: config.model, max_tokens: maxTokens, messages: [{ role: 'system', content: system },
      { role: 'user', content: JSON.stringify({ query, language, mapCenter, evidence }) }], stream: false }) })
  if (!response.ok) {
    await response.body?.cancel()
    throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status })
  }
  const content = (await response.json())?.choices?.[0]?.message?.content
  return typeof content === 'string' ? content : Array.isArray(content) ? content.map(block => block?.text ?? '').join('') : ''
}
