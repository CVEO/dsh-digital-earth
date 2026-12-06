import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { normalizeConfig } from '../src/host/sources.js'
import { saveMapCatalog, getMapCatalog, resolveConnection } from '../src/host/provider-store.js'
import { localXyzPath } from '../src/shared/local-xyz.js'
import { readRecentUrls, rememberRecentUrl } from '../src/client/ui/recent-urls.js'
import { redactSourceUrl } from '../src/shared/source-url.js'
import { resolveFrameSource } from '../src/client/scene/raster-time.js'
import { register } from 'node:module'
register(new URL('./helpers/react-stub-loader.mjs', import.meta.url))
const { openIonTerrain } = await import('../src/client/scene/ion-layer.js')
import { resolveIonAsset } from '../src/host/tools/scene-discovery.js'

test('local XYZ catalog references survive host token changes without authorizing paths', () => {
  const path = 'YWJj/{z}/{x}/{y}.png'
  const tile = { id: 'mine', type: 'xyz', url: '/api/3dviewer/tiles/old-token/' + path }
  const catalog = normalizeConfig({ imagery: [tile], rasterOverlays: [tile] })
  for (const row of [catalog.imagery[0], catalog.rasterOverlays[0]]) {
    assert.equal(row.url, 'dsh-local-xyz:' + path)
    assert.equal(localXyzPath(row.url), path)
    assert.equal(normalizeConfig(catalog).imagery[0].url, row.url)
  }
  assert.equal(localXyzPath('dsh-local-xyz:YWJj/../../etc'), undefined)
})

test('map keys move atomically to a private connection and signed URLs last one host run', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'earth-provider-catalog-'))
  t.after(() => rm(dir, { recursive:true, force:true }))
  const file = join(dir, 'providers.json')
  const signed = 'https://cdn.example/{z}/{x}/{y}?X-Amz-Signature=private-sig%2Babc&token=part-of-signature'
  const raw = { id:'test-layer', name:'Fixtures', type:'xyz', url:'https://maps.example/{z}/{x}/{y}?tk=private-key',
    frames:[{label:'External',url:signed},{label:'Other key',url:'https://maps2.example/{z}/{x}/{y}?key=second-key'}] }
  const saved = await saveMapCatalog(normalizeConfig({imagery:[raw]}),file)
  const row = saved.imagery.find(s => s.id === raw.id)
  assert.match(row.url, /tk=\{key\}/)
  assert.equal((await resolveConnection(row.connectionId,file)).key, 'private-key')
  assert.equal((await resolveConnection(row.frames[1].connectionId,file)).key, 'second-key')
  assert.equal(resolveFrameSource(row,0).connectionId, '')
  assert.equal((await getMapCatalog(file)).imagery[0].frames[0].url,signed)
  const persisted = JSON.parse(await readFile(file,'utf8'))
  assert.doesNotMatch(JSON.stringify(persisted.mapCatalog), /private-key|second-key|private-sig|part-of-signature/)
  const restarted = join(dir,'fresh-host.json')
  await copyFile(file,restarted)
  assert.match((await getMapCatalog(restarted)).imagery[0].frames[0].url, /dsh-signed-reference=/)
})

test('sensitive pasted links are excluded from history and model-facing URLs', () => {
  for (const raw of ['https://tiles.example/model?token=raw', 'https://tiles.example/model?x-goog-signature=raw']) {
    assert.equal(redactSourceUrl(raw),'https://tiles.example/model')
    assert.deepEqual(rememberRecentUrl([],raw),[])
    let content=JSON.stringify([{url:raw}])
    const storage={getItem:()=>content,setItem:(_k,v)=>{content=v}}
    assert.deepEqual(readRecentUrls(storage),[])
    assert.equal(content,'[]')
  }
})

test('the world terrain shortcut and alias activate a terrain surface for the selected account', async () => {
  const asset = await resolveIonAsset({asset:'world-terrain',connection:'team'}, () => [{type:'ion',id:'team',configured:true,enabled:true}])
  assert.equal(asset.assetId,1)
  const sourcesRef = {current:{ terrain:[] }}
  const updates = [], applied = []
  const commit = async c => {sourcesRef.current=c; return true}
  const apply = async id => {applied.push(id); return {ok:true}}
  await openIonTerrain(asset,sourcesRef,commit,p=>updates.push(p),apply)
  await openIonTerrain(asset,sourcesRef,commit,p=>updates.push(p),apply)
  assert.equal(sourcesRef.current.terrain.length,1)
  const source=sourcesRef.current.terrain[0]
  assert.equal(source.connectionId,'team')
  assert.deepEqual(applied,[source.id,source.id])
  assert.deepEqual(updates[0],{terrain:source.id})
})
