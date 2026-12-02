/**
 * scene/sam-worker-source.js — source string for the isolated ONNX SAM
 * Web Worker. Loaded dynamically from a Blob URL so `onnxruntime-web` stays
 * outside `client.js` and runs off the Cesium UI thread.
 */

export function buildSamWorkerSource() {
  return `
let ort = null
let encoderSession = null
let decoderSession = null
let activeProvider = 'wasm'
let encoderMode = null // 'hwc-raw' | 'nchw-norm'
let initOpts = null
let currentEmbedding = null
let currentMeta = null

const MEAN = [123.675, 116.28, 103.53]
const STD = [58.395, 57.12, 57.375]

async function createSessionsWithProviders(cleanBase, opts, providersList) {
  let lastErr = null
  for (const eps of providersList) {
    try {
      const sessionOpts = { executionProviders: eps }
      encoderSession = await ort.InferenceSession.create(cleanBase + opts.encoderFile, sessionOpts)
      decoderSession = await ort.InferenceSession.create(cleanBase + opts.decoderFile, sessionOpts)
      activeProvider = eps[0]
      encoderMode = encoderSession.inputNames[0] === 'input_image' ? 'hwc-raw' : 'nchw-norm'
      return { provider: activeProvider }
    } catch (err) {
      lastErr = err
      encoderSession = null
      decoderSession = null
    }
  }
  throw lastErr || new Error('Failed to initialize ONNX SAM sessions')
}

async function initSessions(opts) {
  if (encoderSession && decoderSession) return { provider: activeProvider }
  initOpts = opts
  const cleanBase = opts.baseUrl.endsWith('/') ? opts.baseUrl : opts.baseUrl + '/'
  ort = await import(cleanBase + opts.runtimeEntry)
  ort.env.wasm.wasmPaths = cleanBase
  ort.env.wasm.proxy = false
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, self.navigator?.hardwareConcurrency || 2) : 1

  const attempts = opts.provider === 'webgpu'
    ? (typeof self.navigator?.gpu !== 'undefined' ? [['webgpu', 'wasm'], ['wasm']] : [['wasm']])
    : [['wasm']]
  return createSessionsWithProviders(cleanBase, opts, attempts)
}

function buildHwcRawTensor(rgba, width, height) {
  const scale = Math.min(1, 1024 / Math.max(width, height))
  const inW = Math.max(1, Math.round(width * scale))
  const inH = Math.max(1, Math.round(height * scale))
  const data = new Float32Array(inH * inW * 3)
  for (let y = 0; y < inH; y += 1) {
    const sy = scale === 1 ? y : Math.min(height - 1, Math.floor((y + 0.5) / scale))
    for (let x = 0; x < inW; x += 1) {
      const sx = scale === 1 ? x : Math.min(width - 1, Math.floor((x + 0.5) / scale))
      const srcIdx = (sy * width + sx) * 4
      const dstIdx = (y * inW + x) * 3
      data[dstIdx] = rgba[srcIdx]
      data[dstIdx + 1] = rgba[srcIdx + 1]
      data[dstIdx + 2] = rgba[srcIdx + 2]
    }
  }
  return {
    tensor: new ort.Tensor('float32', data, [inH, inW, 3]),
    inW,
    inH,
    samScale: 1024 / Math.max(inW, inH),
  }
}

function buildNchwNormTensor(rgba, width, height) {
  const scale = 1024 / Math.max(width, height)
  const scaledW = Math.max(1, Math.min(1024, Math.round(width * scale)))
  const scaledH = Math.max(1, Math.min(1024, Math.round(height * scale)))
  const planeSize = 1024 * 1024
  const data = new Float32Array(3 * planeSize)
  for (let y = 0; y < scaledH; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) / scale))
    for (let x = 0; x < scaledW; x += 1) {
      const sx = Math.min(width - 1, Math.floor((x + 0.5) / scale))
      const srcIdx = (sy * width + sx) * 4
      const dstIdx = y * 1024 + x
      data[dstIdx] = (rgba[srcIdx] - MEAN[0]) / STD[0]
      data[planeSize + dstIdx] = (rgba[srcIdx + 1] - MEAN[1]) / STD[1]
      data[planeSize * 2 + dstIdx] = (rgba[srcIdx + 2] - MEAN[2]) / STD[2]
    }
  }
  return {
    tensor: new ort.Tensor('float32', data, [1, 3, 1024, 1024]),
    inW: width,
    inH: height,
    scaledW,
    scaledH,
    samScale: scale,
  }
}

async function runEncoderOnce(rgba, width, height) {
  const inputName = encoderSession.inputNames[0]
  const prep = encoderMode === 'hwc-raw'
    ? buildHwcRawTensor(rgba, width, height)
    : buildNchwNormTensor(rgba, width, height)
  const out = await encoderSession.run({ [inputName]: prep.tensor })
  const outName = encoderSession.outputNames.includes('image_embeddings')
    ? 'image_embeddings'
    : encoderSession.outputNames[0]
  currentEmbedding = out[outName]
  currentMeta = {
    width,
    height,
    inW: prep.inW,
    inH: prep.inH,
    scaledW: prep.scaledW ?? Math.round(prep.inW * prep.samScale),
    scaledH: prep.scaledH ?? Math.round(prep.inH * prep.samScale),
    samScale: prep.samScale,
  }
}

async function encodeTile({ rgbaBuffer, width, height }) {
  const rgba = new Uint8ClampedArray(rgbaBuffer)
  try {
    await runEncoderOnce(rgba, width, height)
  } catch (err) {
    const msg = String(err?.message || err)
    if (/rank/i.test(msg)) {
      encoderMode = encoderMode === 'hwc-raw' ? 'nchw-norm' : 'hwc-raw'
      await runEncoderOnce(rgba, width, height)
      return
    }
    if (activeProvider === 'webgpu' && initOpts && initOpts.provider !== 'webgpu') {
      const cleanBase = initOpts.baseUrl.endsWith('/') ? initOpts.baseUrl : initOpts.baseUrl + '/'
      try { await encoderSession?.release?.() } catch {}
      try { await decoderSession?.release?.() } catch {}
      encoderSession = null
      decoderSession = null
      await createSessionsWithProviders(cleanBase, initOpts, [['wasm']])
      await runEncoderOnce(rgba, width, height)
      return
    }
    throw err
  }
}

async function decodeBoxes({ boxes }) {
  if (!currentEmbedding || !currentMeta) throw new Error('Tile not encoded')
  const { inW, inH, scaledW, scaledH, samScale } = currentMeta
  const inputNames = new Set(decoderSession.inputNames)
  const results = []
  const maskInput = new ort.Tensor('float32', new Float32Array(256 * 256), [1, 1, 256, 256])
  const hasMaskInput = new ort.Tensor('float32', new Float32Array([0]), [1])

  for (const item of boxes) {
    const [xmin, ymin, xmax, ymax] = item.box
    const x1 = (xmin / 1000) * inW * samScale
    const y1 = (ymin / 1000) * inH * samScale
    const x2 = (xmax / 1000) * inW * samScale
    const y2 = (ymax / 1000) * inH * samScale
    const cx = (x1 + x2) / 2
    const cy = (y1 + y2) / 2

    const feeds = {
      image_embeddings: currentEmbedding,
      point_coords: new ort.Tensor('float32', new Float32Array([x1, y1, x2, y2, cx, cy]), [1, 3, 2]),
      point_labels: new ort.Tensor('float32', new Float32Array([2, 3, 1]), [1, 3]),
      mask_input: maskInput,
      has_mask_input: hasMaskInput,
    }
    if (inputNames.has('orig_im_size')) {
      const maskScale = Math.min(1, 320 / Math.max(inW, inH))
      const targetW = Math.max(64, Math.round(inW * maskScale))
      const targetH = Math.max(64, Math.round(inH * maskScale))
      feeds.orig_im_size = new ort.Tensor('float32', new Float32Array([targetH, targetW]), [2])
    }

    const out = await decoderSession.run(feeds)
    const maskName = decoderSession.outputNames.includes('masks')
      ? 'masks'
      : decoderSession.outputNames.includes('low_res_masks')
        ? 'low_res_masks'
        : decoderSession.outputNames[0]
    const iouName = decoderSession.outputNames.includes('iou_predictions')
      ? 'iou_predictions'
      : decoderSession.outputNames[1]

    const maskTensor = out[maskName]
    const iouTensor = iouName ? out[iouName] : null
    const dims = maskTensor.dims
    const numMasks = dims.length === 4 ? dims[1] : 1
    const maskH = dims[dims.length - 2]
    const maskW = dims[dims.length - 1]
    const stride = maskH * maskW
    const logits = maskTensor.data
    const isLowRes256 = !inputNames.has('orig_im_size') && maskW === 256 && maskH === 256 && (inW !== 256 || inH !== 256)
    const validW = isLowRes256 ? Math.max(2, Math.round(scaledW / 4)) : maskW
    const validH = isLowRes256 ? Math.max(2, Math.round(scaledH / 4)) : maskH

    let bestIdx = 0
    let bestScore = iouTensor ? Number(iouTensor.data[0] ?? 0.8) : 0.8
    if (numMasks > 1) {
      const bx1 = Math.max(0, Math.floor((xmin / 1000) * validW))
      const by1 = Math.max(0, Math.floor((ymin / 1000) * validH))
      const bx2 = Math.min(validW - 1, Math.ceil((xmax / 1000) * validW))
      const by2 = Math.min(validH - 1, Math.ceil((ymax / 1000) * validH))
      const boxArea = Math.max(1, (bx2 - bx1 + 1) * (by2 - by1 + 1))
      let bestRank = -1
      for (let m = 0; m < numMasks; m += 1) {
        const s = Number(iouTensor?.data?.[m] ?? 0.5)
        const mOff = m * stride
        let inside = 0
        let total = 0
        for (let y = 0; y < validH; y += 1) {
          const rowOff = mOff + y * maskW
          const inY = y >= by1 && y <= by2
          for (let x = 0; x < validW; x += 1) {
            if (logits[rowOff + x] > 0) {
              total += 1
              if (inY && x >= bx1 && x <= bx2) inside += 1
            }
          }
        }
        const union = boxArea + total - inside
        const boxIoU = union > 0 ? inside / union : 0
        const rank = s * (0.35 + 0.65 * boxIoU)
        if (rank > bestRank) { bestRank = rank; bestIdx = m; bestScore = s }
      }
    }

    const offset = bestIdx * stride
    const binary = new Uint8Array(validW * validH)
    for (let y = 0; y < validH; y += 1) {
      const rowOff = offset + y * maskW
      const dstOff = y * validW
      for (let x = 0; x < validW; x += 1) {
        if (logits[rowOff + x] > 0) binary[dstOff + x] = 1
      }
    }
    results.push({ classId: item.classId, box: item.box, score: bestScore, width: validW, height: validH, mask: binary })
  }
  return results
}

self.onmessage = async (event) => {
  const { id, type, payload } = event.data || {}
  try {
    if (type === 'init') {
      const info = await initSessions(payload)
      self.postMessage({ id, ok: true, result: info })
    } else if (type === 'encode') {
      await encodeTile(payload)
      self.postMessage({ id, ok: true })
    } else if (type === 'decode') {
      const masks = await decodeBoxes(payload)
      const transfers = masks.map((m) => m.mask.buffer)
      self.postMessage({ id, ok: true, result: masks }, transfers)
    } else if (type === 'dispose') {
      currentEmbedding = null
      currentMeta = null
      try { await encoderSession?.release?.() } catch {}
      try { await decoderSession?.release?.() } catch {}
      encoderSession = null
      decoderSession = null
      self.postMessage({ id, ok: true })
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message || String(err) })
  }
}
`
}
