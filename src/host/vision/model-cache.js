/**
 * host/vision/model-cache.js — manage optional client-side ONNX segmentation
 * weights and onnxruntime-web runtime assets inside `DSH_HOME/digital-earth/models/`.
 *
 * Keeps the npm plugin zero-dependency while supporting both one-click mirror
 * downloads and offline local-directory imports.
 */
import { existsSync, promises as fs } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { MAX_VISION_CONFIG_BODY, MODELS_DIR, MODELS_ROUTE, TOKEN } from '../constants.js'
import { sendJson, sendText } from '../http.js'
import { isSafeOpenedDirectory, realPathOr } from '../paths.js'

export const DEFAULT_ONNX_MODEL_ID = 'tinysam-v1'

export const ONNX_BUNDLES = Object.freeze({
  'tinysam-v1': {
    id: 'tinysam-v1',
    label: 'MobileSAM / TinySAM (ONNX ~41 MB)',
    encoderFile: 'encoder.onnx',
    decoderFile: 'decoder.onnx',
    runtimeEntry: 'ort.webgpu.min.mjs',
    files: [
      {
        name: 'encoder.onnx',
        kind: 'onnx',
        minBytes: 100_000,
        urls: [
          'https://hf-mirror.com/Acly/MobileSAM/resolve/main/mobile_sam_image_encoder.onnx',
          'https://huggingface.co/Acly/MobileSAM/resolve/main/mobile_sam_image_encoder.onnx',
        ],
      },
      {
        name: 'decoder.onnx',
        kind: 'onnx',
        minBytes: 100_000,
        urls: [
          'https://hf-mirror.com/Acly/MobileSAM/resolve/main/sam_mask_decoder_multi.onnx',
          'https://huggingface.co/Acly/MobileSAM/resolve/main/sam_mask_decoder_multi.onnx',
        ],
      },
      {
        name: 'ort.webgpu.min.mjs',
        kind: 'js',
        minBytes: 10_000,
        urls: [
          'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/ort.webgpu.min.mjs',
          'https://unpkg.com/onnxruntime-web@1.21.0/dist/ort.webgpu.min.mjs',
        ],
      },
      {
        name: 'ort-wasm-simd-threaded.jsep.mjs',
        kind: 'js',
        minBytes: 10_000,
        urls: [
          'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/ort-wasm-simd-threaded.jsep.mjs',
          'https://unpkg.com/onnxruntime-web@1.21.0/dist/ort-wasm-simd-threaded.jsep.mjs',
        ],
      },
      {
        name: 'ort-wasm-simd-threaded.jsep.wasm',
        kind: 'wasm',
        minBytes: 100_000,
        urls: [
          'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/ort-wasm-simd-threaded.jsep.wasm',
          'https://unpkg.com/onnxruntime-web@1.21.0/dist/ort-wasm-simd-threaded.jsep.wasm',
        ],
      },
    ],
  },
})

function validateAssetBytes(kind, buf, minBytes = 1024) {
  if (!Buffer.isBuffer(buf) || buf.length < minBytes) return false
  if (kind === 'wasm') {
    return buf.length >= 4 && buf[0] === 0x00 && buf[1] === 0x61 && buf[2] === 0x73 && buf[3] === 0x6d
  }
  if (kind === 'js') {
    const head = buf.subarray(0, 512).toString('utf8')
    return !head.trimStart().startsWith('<')
  }
  return true
}

function matchLocalAsset(files, targetName) {
  const lower = new Map(files.map((name) => [name.toLowerCase(), name]))
  if (lower.has(targetName.toLowerCase())) return lower.get(targetName.toLowerCase())
  if (targetName === 'encoder.onnx') {
    return files.find((n) => /encoder.*\.onnx$/i.test(n)) ?? null
  }
  if (targetName === 'decoder.onnx') {
    return files.find((n) => /decoder.*multi.*\.onnx$/i.test(n)) ??
      files.find((n) => /decoder.*\.onnx$/i.test(n)) ?? null
  }
  return null
}

async function fetchFirstValid(urls, kind, minBytes, fetchImpl, signal) {
  let lastErr = null
  for (const url of urls) {
    try {
      const response = await fetchImpl(url, { signal })
      if (!response || !response.ok) {
        lastErr = new Error(`HTTP ${response?.status ?? 'error'} from ${url}`)
        continue
      }
      const ab = await response.arrayBuffer()
      const buf = Buffer.from(ab)
      if (!validateAssetBytes(kind, buf, minBytes)) {
        lastErr = new Error(`Invalid ${kind} payload from ${url}`)
        continue
      }
      return buf
    } catch (error) {
      if (signal?.aborted) throw error
      lastErr = error
    }
  }
  throw lastErr || new Error(`Failed to fetch ${kind} asset`)
}

export function createModelCacheManager({
  modelsDir = MODELS_DIR,
  modelsBase = `${MODELS_ROUTE}/${TOKEN}/`,
  fetchImpl = globalThis.fetch,
} = {}) {
  const state = {
    busy: false,
    progress: null,
    lastError: '',
  }

  const bundleDir = (modelId = DEFAULT_ONNX_MODEL_ID) => join(modelsDir, modelId)

  async function inspect(modelId = DEFAULT_ONNX_MODEL_ID) {
    const spec = ONNX_BUNDLES[modelId] ?? ONNX_BUNDLES[DEFAULT_ONNX_MODEL_ID]
    const dir = bundleDir(spec.id)
    let totalBytes = 0
    const missing = []
    for (const file of spec.files) {
      const target = join(dir, file.name)
      try {
        const st = await fs.stat(target)
        if (!st.isFile() || st.size < file.minBytes) missing.push(file.name)
        else totalBytes += st.size
      } catch {
        missing.push(file.name)
      }
    }
    const ready = missing.length === 0
    return {
      modelId: spec.id,
      label: spec.label,
      status: state.busy ? 'installing' : ready ? 'ready' : state.lastError ? 'error' : 'missing',
      ready,
      totalBytes,
      missing,
      error: state.lastError || '',
      progress: state.progress,
      baseUrl: ready ? `${modelsBase}${encodeURIComponent(spec.id)}/` : '',
      runtimeEntry: spec.runtimeEntry,
      encoderFile: spec.encoderFile,
      decoderFile: spec.decoderFile,
    }
  }

  async function install({ modelId = DEFAULT_ONNX_MODEL_ID, localDir = '', customBaseUrl = '', signal } = {}) {
    if (state.busy) throw new Error('Model installation is already in progress.')
    const spec = ONNX_BUNDLES[modelId] ?? ONNX_BUNDLES[DEFAULT_ONNX_MODEL_ID]
    const dir = bundleDir(spec.id)
    const stageDir = join(modelsDir, `.${spec.id}.staging-${Date.now()}`)
    state.busy = true
    state.lastError = ''
    state.progress = { done: 0, total: spec.files.length, current: '' }
    try {
      let sourceFiles = null
      let resolvedLocal = ''
      if (typeof localDir === 'string' && localDir.trim() !== '') {
        const rawDir = resolve(localDir.trim())
        if (!isSafeOpenedDirectory(rawDir)) throw new Error('Unsafe local model directory.')
        resolvedLocal = await realPathOr(rawDir)
        if (!isSafeOpenedDirectory(resolvedLocal) || !existsSync(resolvedLocal)) {
          throw new Error('Local model directory was not found.')
        }
        sourceFiles = await fs.readdir(resolvedLocal)
      }

      await fs.mkdir(stageDir, { recursive: true })
      const cleanCustom = typeof customBaseUrl === 'string' ? customBaseUrl.trim().replace(/\/+$/, '') : ''

      for (let idx = 0; idx < spec.files.length; idx += 1) {
        const file = spec.files[idx]
        state.progress = { done: idx, total: spec.files.length, current: file.name }
        let buf = null
        if (sourceFiles) {
          const match = matchLocalAsset(sourceFiles, file.name)
          if (match) {
            const candidate = await fs.readFile(join(resolvedLocal, match))
            if (!validateAssetBytes(file.kind, candidate, file.minBytes)) {
              throw new Error(`Invalid local asset: ${match}`)
            }
            buf = candidate
          } else if (file.kind === 'onnx') {
            throw new Error(`Missing ${file.name} in local directory.`)
          }
        }
        if (!buf) {
          if (typeof fetchImpl !== 'function') throw new Error('Fetch API is unavailable.')
          const urls = cleanCustom ? [`${cleanCustom}/${file.name}`, ...file.urls] : file.urls
          buf = await fetchFirstValid(urls, file.kind, file.minBytes, fetchImpl, signal)
        }
        await fs.writeFile(join(stageDir, file.name), buf)
      }

      await fs.rm(dir, { recursive: true, force: true })
      await fs.mkdir(modelsDir, { recursive: true })
      await fs.rename(stageDir, dir)
      state.progress = { done: spec.files.length, total: spec.files.length, current: '' }
      state.busy = false
      return await inspect(spec.id)
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error)
      await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {})
      throw error
    } finally {
      state.busy = false
    }
  }

  async function remove(modelId = DEFAULT_ONNX_MODEL_ID) {
    if (state.busy) throw new Error('Cannot remove while installing.')
    const spec = ONNX_BUNDLES[modelId] ?? ONNX_BUNDLES[DEFAULT_ONNX_MODEL_ID]
    state.lastError = ''
    state.progress = null
    await fs.rm(bundleDir(spec.id), { recursive: true, force: true })
    return await inspect(spec.id)
  }

  return { inspect, install, remove }
}

export function createVisionModelsHandler(manager) {
  return async function visionModelsHandler(req, res) {
    if (!['GET', 'POST', 'DELETE'].includes(req.method)) return sendText(res, 405, 'method not allowed')
    if (req.method !== 'GET' && req.headers?.['x-dsh-panel'] !== 'vision-config') {
      return sendText(res, 403, 'forbidden')
    }
    try {
      if (req.method === 'GET') {
        return sendJson(res, 200, { ok: true, model: await manager.inspect() })
      }
      if (req.method === 'DELETE') {
        return sendJson(res, 200, { ok: true, model: await manager.remove() })
      }
      let len = 0
      const chunks = []
      for await (const chunk of req) {
        const b = Buffer.from(chunk)
        len += b.length
        if (len > MAX_VISION_CONFIG_BODY) return sendJson(res, 413, { ok: false, error: 'too_large' })
        chunks.push(b)
      }
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
      const model = await manager.install({
        modelId: body?.modelId,
        localDir: body?.localDir,
        customBaseUrl: body?.customBaseUrl,
      })
      return sendJson(res, 200, { ok: true, model })
    } catch (error) {
      return sendJson(res, 422, { ok: false, error: error instanceof Error ? error.message : String(error), model: await manager.inspect() })
    }
  }
}
