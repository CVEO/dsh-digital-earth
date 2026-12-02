import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createModelCacheManager } from '../src/host/vision/model-cache.js'
import { normalizeVisionConfig } from '../src/host/vision/config.js'
import { createOpenAiCompatBackend } from '../src/host/vision/backends/openai-compat.js'
import { parseGrounded } from '../src/host/vision/grounded-instances.js'

test('model-cache: local directory import, validation, mirror fallback, and removal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-earth-model-test-'))
  const modelsDir = join(root, 'cache')
  const localSrc = join(root, 'local-onnx')
  mkdirSync(localSrc, { recursive: true })
  try {
    const manager = createModelCacheManager({ modelsDir, modelsBase: '/api/3dviewer/models/tok/' })
    const initial = await manager.inspect()
    assert.equal(initial.ready, false)
    assert.equal(initial.status, 'missing')

    const wasmBuf = Buffer.concat([Buffer.from([0x00, 0x61, 0x73, 0x6d]), Buffer.alloc(120_000, 1)])
    const onnxBuf = Buffer.alloc(120_000, 7)
    const jsBuf = Buffer.from('export const ort = {};\n' + ' '.repeat(12_000))
    writeFileSync(join(localSrc, 'mobile_sam_image_encoder.onnx'), onnxBuf)
    writeFileSync(join(localSrc, 'sam_mask_decoder_multi.onnx'), onnxBuf)
    writeFileSync(join(localSrc, 'ort.webgpu.min.mjs'), jsBuf)
    writeFileSync(join(localSrc, 'ort-wasm-simd-threaded.jsep.mjs'), jsBuf)
    writeFileSync(join(localSrc, 'ort-wasm-simd-threaded.jsep.wasm'), wasmBuf)

    const installed = await manager.install({ localDir: localSrc })
    assert.equal(installed.ready, true)
    assert.equal(installed.status, 'ready')
    assert.match(installed.baseUrl, /^\/api\/3dviewer\/models\/tok\/tinysam-v1\/$/)

    const removed = await manager.remove()
    assert.equal(removed.ready, false)
    assert.equal(removed.status, 'missing')

    // Reject corrupt wasm header cleanly
    writeFileSync(join(localSrc, 'ort-wasm-simd-threaded.jsep.wasm'), Buffer.alloc(120_000, 0x20))
    await assert.rejects(() => manager.install({ localDir: localSrc }), /Invalid local asset/)
    assert.equal((await manager.inspect()).ready, false)

    // Remote download with fallback to second mirror
    const remoteManager = createModelCacheManager({
      modelsDir,
      modelsBase: '/api/3dviewer/models/tok/',
      fetchImpl: async (url) => {
        if (url.includes('hf-mirror.com')) return { ok: false, status: 503 }
        const data = url.endsWith('.wasm') ? wasmBuf : url.endsWith('.mjs') ? jsBuf : onnxBuf
        return { ok: true, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) }
      },
    })
    const downloaded = await remoteManager.install({})
    assert.equal(downloaded.ready, true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('vision config defaults local loopback concurrency to 2 and preserves refiner', () => {
  const local = normalizeVisionConfig({ openaiCompat: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3.5:4b' } })
  assert.equal(local.openaiCompat.concurrency, 2)
  const remote = normalizeVisionConfig({ openaiCompat: { baseUrl: 'https://api.example.com/v1', model: 'qwen3-vl' } })
  assert.equal(remote.openaiCompat.concurrency, 4)
  const explicit = normalizeVisionConfig({
    openaiCompat: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3.5:4b', concurrency: 5 },
    refiner: { mode: 'onnx-sam', provider: 'webgpu' },
  })
  assert.equal(explicit.openaiCompat.concurrency, 5)
  assert.equal(explicit.refiner.mode, 'onnx-sam')
  assert.equal(explicit.refiner.provider, 'webgpu')
})

test('openai-compat probe inspects /models and parseGrounded accepts Qwen3 box_2d', async () => {
  const okBackend = createOpenAiCompatBackend({
    config: { openaiCompat: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3.5:4b' } },
    fetchImpl: async (url) => {
      assert.equal(url, 'http://127.0.0.1:11434/v1/models')
      return { ok: true, json: async () => ({ data: [{ id: 'qwen3.5:4b' }, { id: 'qwen3-vl:8b' }] }) }
    },
  })
  const probeOk = await okBackend.probe(new AbortController().signal)
  assert.equal(probeOk.ok, true)
  assert.equal(probeOk.modelListed, true)
  assert.deepEqual(probeOk.availableModels, ['qwen3.5:4b', 'qwen3-vl:8b'])

  const downBackend = createOpenAiCompatBackend({
    config: { openaiCompat: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3.5:4b' } },
    fetchImpl: async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:11434') },
  })
  await assert.rejects(() => downBackend.probe(new AbortController().signal), (err) => err.code === 'unavailable')

  const parsed = parseGrounded(JSON.stringify([{ box_2d: [200, 100, 600, 500], label: '1' }]), {
    mode: 'locate',
    classes: [{ id: 1, name: '建筑', definition: '屋顶' }],
  })
  assert.deepEqual(parsed.boxes, [{ classId: 1, box: [100, 200, 500, 600] }])
})
