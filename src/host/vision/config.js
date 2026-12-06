/**
 * host/vision/config.js — standalone vision backend configuration persisted in
 * `~/.dsh/digital-earth/vision.json`, decoupled from `sources.json` so catalog
 * contracts stay untouched and vision can target a dedicated model or external
 * OpenAI-compatible VLM / future SAM endpoint independently of chat defaults.
 */
import { promises as fs } from 'node:fs'
import { VISION_CONFIG_FILE } from '../constants.js'
import { writeJsonAtomic } from '../fs-util.js'

const configCache = new Map()

export const VISION_MODES = new Set(['dsh-default', 'dsh-model', 'openai-compat'])
export const COORD_SPACES = new Set(['auto', 'unit', 'percent', 'thousand', 'pixel'])
export const REFINER_MODES = new Set(['off', 'onnx-sam'])
export const REFINER_PROVIDERS = new Set(['auto', 'webgpu', 'wasm'])

function isLoopbackUrl(value) {
  try {
    const host = new URL(value).hostname.toLowerCase()
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]'
  } catch {
    return false
  }
}

export function allowsVisionImages(config) {
  return config.allowImageSharing !== false || (config.mode === 'openai-compat' && isLoopbackUrl(config.openaiCompat?.baseUrl))
}

export function defaultVisionConfig() {
  return {
    mode: 'dsh-default',
    allowImageSharing: true,
    allowUnverifiedModalities: true,
    dshModel: {
      provider: '',
      model: '',
    },
    openaiCompat: {
      baseUrl: '',
      apiKey: '',
      model: '',
      coordSpace: 'auto',
      maxTokens: 4096,
      concurrency: 4,
      chatTemplateKwargs: {},
    },
    refiner: {
      mode: 'off',
      modelId: 'tinysam-v1',
      provider: 'auto',
    },
  }
}

function cleanStr(value, maxLen = 200) {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLen)
}

function cleanHttpUrl(value) {
  const text = cleanStr(value, 512)
  if (!text) return ''
  try {
    const parsed = new URL(text)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    return parsed.toString().replace(/\/+$/, '')
  } catch {
    return ''
  }
}

/**
 * Optional `chat_template_kwargs` forwarded to OpenAI-compatible servers that need
 * an explicit template switch (for example disabling a model's reasoning budget on
 * a vision request). Kept as plain primitives so the value stays JSON-safe and a
 * misconfiguration can never inject nested request structure.
 */
function cleanChatTemplateKwargs(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out = {}
  for (const [rawKey, rawValue] of Object.entries(value).slice(0, 8)) {
    const key = cleanStr(rawKey, 48)
    if (!/^[A-Za-z0-9_]{1,48}$/.test(key)) continue
    if (typeof rawValue === 'boolean' || typeof rawValue === 'number') { out[key] = rawValue; continue }
    if (typeof rawValue === 'string') out[key] = cleanStr(rawValue, 64)
  }
  return out
}

function cleanMaxTokens(value, fallback = 4096) {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(256, Math.min(16384, Math.round(num)))
}

function cleanConcurrency(value, baseUrl) {
  const fallback = isLoopbackUrl(baseUrl) ? 2 : 4
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) return fallback
  return Math.max(1, Math.min(6, Math.round(num)))
}

export function normalizeVisionConfig(raw, existing = null) {
  const base = defaultVisionConfig()
  const prev = existing && typeof existing === 'object' ? existing : base
  const input = raw && typeof raw === 'object' ? raw : {}

  const mode = VISION_MODES.has(input.mode) ? input.mode : base.mode
  const allowUnverifiedModalities = typeof input.allowUnverifiedModalities === 'boolean'
    ? input.allowUnverifiedModalities
    : base.allowUnverifiedModalities

  const dshRaw = input.dshModel && typeof input.dshModel === 'object' ? input.dshModel : {}
  const dshModel = {
    provider: cleanStr(dshRaw.provider, 120),
    model: cleanStr(dshRaw.model, 160),
  }

  const oaRaw = input.openaiCompat && typeof input.openaiCompat === 'object' ? input.openaiCompat : {}
  const rawKey = typeof oaRaw.apiKey === 'string' ? cleanStr(oaRaw.apiKey, 512) : ''
  const clearKey = oaRaw.clearApiKey === true
  const baseUrl = cleanHttpUrl(oaRaw.baseUrl)
  const previousKey = baseUrl && baseUrl === cleanHttpUrl(prev?.openaiCompat?.baseUrl)
    ? cleanStr(prev.openaiCompat.apiKey, 512) : ''
  const apiKey = clearKey ? '' : rawKey || previousKey

  const openaiCompat = {
    baseUrl,
    apiKey,
    model: cleanStr(oaRaw.model, 160),
    coordSpace: COORD_SPACES.has(oaRaw.coordSpace) ? oaRaw.coordSpace : 'auto',
    maxTokens: cleanMaxTokens(oaRaw.maxTokens, 4096),
    concurrency: cleanConcurrency(oaRaw.concurrency, baseUrl),
    chatTemplateKwargs: cleanChatTemplateKwargs(oaRaw.chatTemplateKwargs),
  }

  const refRaw = input.refiner && typeof input.refiner === 'object' ? input.refiner : {}
  const refiner = {
    mode: REFINER_MODES.has(refRaw.mode) ? refRaw.mode : base.refiner.mode,
    modelId: cleanStr(refRaw.modelId, 64) || base.refiner.modelId,
    provider: REFINER_PROVIDERS.has(refRaw.provider) ? refRaw.provider : base.refiner.provider,
  }

  const allowImageSharing = input.allowImageSharing ?? existing?.allowImageSharing ?? true
  return { mode, allowImageSharing: allowImageSharing === true, allowUnverifiedModalities, dshModel, openaiCompat, refiner }
}

function maskKey(key) {
  if (!key) return ''
  if (key.length <= 8) return '****'
  return `${key.slice(0, 3)}***${key.slice(-4)}`
}

/** Redact secrets before returning configuration to the panel UI. */
export function redactVisionConfig(config) {
  const safe = normalizeVisionConfig(config)
  return {
    mode: safe.mode,
    allowImageSharing: safe.allowImageSharing,
    allowUnverifiedModalities: safe.allowUnverifiedModalities,
    dshModel: { ...safe.dshModel },
    openaiCompat: {
      baseUrl: safe.openaiCompat.baseUrl,
      model: safe.openaiCompat.model,
      coordSpace: safe.openaiCompat.coordSpace,
      maxTokens: safe.openaiCompat.maxTokens,
      concurrency: safe.openaiCompat.concurrency,
      chatTemplateKwargs: { ...safe.openaiCompat.chatTemplateKwargs },
      hasApiKey: safe.openaiCompat.apiKey !== '',
      apiKeyHint: maskKey(safe.openaiCompat.apiKey),
    },
    refiner: { ...safe.refiner },
  }
}

export async function readVisionConfig(filePath = VISION_CONFIG_FILE) {
  if (configCache.has(filePath)) return configCache.get(filePath)
  try {
    const text = await fs.readFile(filePath, 'utf8')
    const raw = JSON.parse(text)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid vision configuration')
    const normalized = normalizeVisionConfig(raw)
    configCache.set(filePath, normalized)
    return normalized
  } catch (error) {
    const config = defaultVisionConfig()
    if (error?.code !== 'ENOENT') config.allowImageSharing = false
    return config
  }
}

export async function writeVisionConfig(config, filePath = VISION_CONFIG_FILE) {
  const normalized = normalizeVisionConfig(config)
  await writeJsonAtomic(filePath, normalized, { mode: 0o600 })
  configCache.set(filePath, normalized)
  return normalized
}
