/**
 * scene/sam-refiner.js — client-side ONNX TinySAM / MobileSAM coordinator.
 *
 * Runs image encoding + box-prompted mask decoding inside an isolated Blob
 * Web Worker (WebGPU with WASM fallback) and converts masks to normalized
 * 0..1000 polygons via `mask-contour.js`.
 */
import { extractMaskPolygons } from './mask-contour.js'
import { buildSamWorkerSource } from './sam-worker-source.js'

const MIN_MASK_SCORE = 0.28

async function decodeImageToRgba(dataUrl) {
  if (typeof fetch !== 'function' || typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    throw new Error('Browser image decoding APIs are unavailable.')
  }
  const res = await fetch(dataUrl)
  const blob = await res.blob()
  const bitmap = await createImageBitmap(blob)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, 0, 0)
    const imgData = ctx.getImageData(0, 0, bitmap.width, bitmap.height)
    return { rgbaBuffer: imgData.data.buffer, width: bitmap.width, height: bitmap.height }
  } finally {
    bitmap.close?.()
  }
}

function clipPolygonToBox(polygon, box) {
  // Retain the primary contour overlapping the requested detection box.
  const [xmin, ymin, xmax, ymax] = box
  const pad = 35
  return polygon.every(([x, y]) => x >= xmin - pad && x <= xmax + pad && y >= ymin - pad && y <= ymax + pad)
}

export function createSamRefiner({
  baseUrl,
  runtimeEntry = 'ort.webgpu.min.mjs',
  encoderFile = 'encoder.onnx',
  decoderFile = 'decoder.onnx',
  provider = 'auto',
} = {}) {
  if (!baseUrl || typeof Worker !== 'function' || typeof Blob !== 'function') return null

  const absBaseUrl = typeof window !== 'undefined' && window.location?.href
    ? new URL(baseUrl, window.location.href).href
    : baseUrl

  let worker = null
  let blobUrl = null
  let seq = 0
  let queue = Promise.resolve()
  const pending = new Map()
  let activeProvider = null
  let encodedImage = null
  const inFlightPreEncodes = new Map()

  function ensureWorker() {
    if (worker) return worker
    const blob = new Blob([buildSamWorkerSource()], { type: 'text/javascript' })
    blobUrl = URL.createObjectURL(blob)
    worker = new Worker(blobUrl, { type: 'module' })
    worker.onmessage = (event) => {
      const { id, ok, result, error } = event.data || {}
      const entry = pending.get(id)
      if (!entry) return
      pending.delete(id)
      if (ok) entry.resolve(result)
      else entry.reject(new Error(error || 'SAM worker error'))
    }
    worker.onerror = (err) => {
      for (const entry of pending.values()) entry.reject(new Error(err?.message || 'SAM worker crashed'))
      pending.clear()
    }
    return worker
  }

  function callWorker(type, payload, transfers = []) {
    const id = ++seq
    const target = ensureWorker()
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      target.postMessage({ id, type, payload }, transfers)
    })
  }

  // Serialize tile encode+decode calls through one worker embedding slot.
  const serialized = (fn) => {
    const next = queue.then(fn, fn)
    queue = next.catch(() => {})
    return next
  }

  async function init() {
    if (activeProvider) return activeProvider
    const info = await callWorker('init', {
      baseUrl: absBaseUrl,
      runtimeEntry,
      encoderFile,
      decoderFile,
      provider,
    })
    activeProvider = info?.provider || 'wasm'
    return activeProvider
  }

  function preEncode(image, signal = null) {
    if (!image || signal?.aborted) return Promise.resolve(false)
    if (encodedImage === image) return Promise.resolve(true)
    const existing = inFlightPreEncodes.get(image)
    if (existing) return existing
    const p = (async () => {
      const decoded = await decodeImageToRgba(image)
      if (signal?.aborted) return false
      return await serialized(async () => {
        if (signal?.aborted) return false
        if (encodedImage === image) return true
        await init()
        await callWorker('encode', decoded, [decoded.rgbaBuffer])
        encodedImage = image
        return true
      })
    })().catch(() => false).finally(() => {
      inFlightPreEncodes.delete(image)
    })
    inFlightPreEncodes.set(image, p)
    return p
  }

  async function segmentBoxes({ image, boxes, signal }) {
    if (!Array.isArray(boxes) || boxes.length === 0) return { instances: [], fallbackBoxes: [] }
    if (signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })

    const pre = inFlightPreEncodes.get(image)
    if (pre) await pre
    const decoded = encodedImage === image ? null : await decodeImageToRgba(image)
    if (signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })

    const maskResults = await serialized(async () => {
      if (signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
      await init()
      if (encodedImage !== image) {
        const img = decoded || await decodeImageToRgba(image)
        await callWorker('encode', img, [img.rgbaBuffer])
        encodedImage = image
      }
      if (signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
      return await callWorker('decode', { boxes })
    })

    const instances = []
    const fallbackBoxes = []
    for (let i = 0; i < maskResults.length; i += 1) {
      if (i > 0 && i % 8 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0))
        if (signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
      }
      const item = maskResults[i]
      if (!(item.score >= MIN_MASK_SCORE)) {
        fallbackBoxes.push({ classId: item.classId, box: item.box })
        continue
      }
      const contours = extractMaskPolygons(item.mask, item.width, item.height, {
        minPixels: 8,
        maxVertices: 24,
        maxComponents: 2,
        smooth: true,
        minEpsilon: 0.006,
        normalize: true,
      })
      const best = contours.find((c) => clipPolygonToBox(c.polygon, item.box)) ?? contours[0]
      if (!best || best.polygon.length < 3) {
        fallbackBoxes.push({ classId: item.classId, box: item.box })
        continue
      }
      instances.push({ classId: item.classId, polygon: best.polygon })
    }
    return { instances, fallbackBoxes }
  }

  async function dispose() {
    if (!worker) return
    try { await callWorker('dispose', {}) } catch { /* ignore */ }
    try { worker.terminate() } catch { /* ignore */ }
    if (blobUrl) {
      try { URL.revokeObjectURL(blobUrl) } catch { /* ignore */ }
    }
    worker = null
    blobUrl = null
    activeProvider = null
    encodedImage = null
    inFlightPreEncodes.clear()
  }

  function warmup() {
    return serialized(() => init()).catch(() => null)
  }

  return {
    provider: () => activeProvider,
    warmup,
    preEncode,
    segmentBoxes,
    dispose,
  }
}
