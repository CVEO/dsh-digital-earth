import { drawRasterTile } from './raster-pixels.js'

const records = new WeakMap()
const revisions = new WeakMap()
export function registerImage(layer, source, kind, period) {
  if (!source || !layer) return
  const frame = source.period ?? period
  const allowed = source.usage?.analysis === true
  const raster = ['xyz','wmts'].includes(source.type)
  const knownGrid = kind === 'history' || ['WGS84','CGCS2000'].includes(source.coordinateReference)
  // Only this mounted layer can be confirmed. Never write a grant to a
  // catalog, inherit it across frames, or override explicit restrictions.
  const configurable = raster && kind !== 'history' && source.usage?.analysis !== false &&
    (!source.coordinateReference || knownGrid) && (!knownGrid || !allowed)
  const supported = raster && knownGrid && !['GCJ02','BD09'].includes(source.coordinateReference)
  // Only a digest crosses the workspace boundary. URLs may carry credentials.
  revisions.set(layer, JSON.stringify([source.type, source.id, source.version, source.url,
    frame?.url, source.layer, source.style, source.tileMatrixSetID, source.coordinateReference]))
  records.set(layer, Object.freeze({
    ref: crypto.getRandomValues(new Uint32Array(4)).join('-'), kind, name: source.name || frame?.label || kind,
    sourceId: frame?.collection || source.id, frameId: frame?.id ?? frame?.time,
    capturedAt: frame?.capturedAt ?? frame?.time, publishedAt: frame?.publishedAt,
    ...(configurable ? {unconfigured:true, confirmGrid:!knownGrid} : {}),
    resolution: frame?.resolution, reason: !allowed ? 'restricted_source' : !supported ? 'unsupported_source' : '',
  }))
}

export function imageSources(view, engine, meshes) {
  function entries() {
    const layers = view()?.imageryLayers
    const rows = []
    for (let i = (layers?.length ?? 0)-1; i >= 0; i--) {
      const layer = layers.get(i)
      const meta = records.get(layer)
      if (meta && layer.show !== false && layer.alpha > 0) {
        const side = layer.splitDirection
        rows.push({ layer, info: { ...meta, side: side < 0 ? 'A' : side > 0 ? 'B' : '' } })
      }
    }
    return rows.concat(meshes?.list()||[])
  }
  const listImageSources = () => entries().map(row => row.info)
  function enableRaster(ref,{analysis,geographic}={}) {
    const row=entries().find(r=>r.info.ref===ref)
    if(!row)throw Error('source_changed')
    const meta=records.get(row.layer)
    if(!meta?.unconfigured||analysis!==true||meta.confirmGrid&&geographic!==true)throw Error('restricted_source')
    const {unconfigured,confirmGrid,...info}=meta
    records.set(row.layer,Object.freeze({...info,reason:''}))
    return ref
  }
  function openImageSource(ref, { signal, purpose } = {}) {
    const entry = entries().find(row => row.info.ref === ref)
    if (!entry) throw Error('source_changed')
    if (entry.info.reason || purpose !== 'analysis') throw Error(entry.info.reason || 'restricted_source')
    if(entry.info.kind==='3dtiles')return meshes.open(entry,signal)
    const provider = entry.layer.imageryProvider
    let closed = false
    const check = () => {
      signal?.throwIfAborted()
      if (closed || entry.layer.imageryProvider !== provider ||
          !entries().some(row => row.info.ref === ref && row.info.side === entry.info.side)) throw Error('source_changed')
    }
    return {
      check, close() { closed = true },
      planGrid({bbox,level,padding=0} = {}) {
        check()
        if (!Number.isInteger(padding) || padding<0 || padding>256) throw Error('invalid_window')
        const grid = planGrid(view(), engine(), provider, bbox, level, false, padding)
        const {width,height,lonLat,x,y,tw,th} = grid
        const revision = revisions.get(entry.layer)
        return {
          width,height,x,y,tw,th,lonLat,bbox:{...grid.bbox},level:grid.level,
          minLevel:grid.minLevel,maxLevel:grid.maxLevel,info:{...entry.info},
          async fingerprint() {
            check()
            if (!crypto.subtle) return ref
            const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(revision))
            return Array.from(new Uint8Array(hash)).join('-')
          },
          async readPixels(rect, {signal: taskSignal} = {}) {
            const verify = () => { check(); taskSignal?.throwIfAborted() }
            verify()
            return readPixels(provider,entry.info,grid,rect,verify)
          },
        }
      },
      async readWindow(options = {}) {
        check()
        const grid = planGrid(view(), engine(), provider, options.bbox, options.level, true)
        return readPixels(provider,entry.info,grid,{left:0,top:0,width:grid.width,height:grid.height},check)
      },
    }
  }
  function onImageSourcesChanged(fn) {
    let last = JSON.stringify(listImageSources())
    const timer = setInterval(() => {
      let list
      try { list = listImageSources() } catch { clearInterval(timer); return }
      const key = JSON.stringify(list)
      if (last !== key) { last = key; fn(list) }
    }, 350)
    return () => clearInterval(timer)
  }
  // Momentary comparison never changes source visibility or usage permissions.
  // Only control an existing two-sided swipe matching both project frames.
  function peekSource(active, alternate) {
    const list = listImageSources()
    const find = source => source && list.find(item =>
      item.sourceId === source.sourceId && item.frameId === source.frameId &&
      item.capturedAt === source.capturedAt && item.side && item.side === source.side)
    const before = find(active), after = find(alternate)
    if (!before || !after || before.side === after.side) throw Error('source_changed')
    const viewer = view()
    const { scene } = viewer
    const original = scene.splitPosition
    const position = after.side === 'A' ? 1 : 0
    scene.splitPosition = position
    scene.requestRender?.()
    return () => {
      if (viewer.isDestroyed?.() || scene.splitPosition !== position) return
      scene.splitPosition = original
      scene.requestRender?.()
    }
  }
  function currentImageLevel(ref){
    const entry=entries().find(e=>e.info.ref===ref)
    if(!entry||entry.info.reason)throw Error('source_changed')
    const viewer=view(),C=engine()
    const r=viewer.camera.computeViewRectangle()
    if(!r)throw Error('zoom')
    const d=r.east>r.west?r.east-r.west:r.east-r.west+2*Math.PI
    const pixels=viewer.scene.drawingBufferWidth
    if(!(pixels>0&&d>0))throw Error('zoom')
    if(entry.info.kind==='3dtiles'){
      const m=d*6378137*Math.cos((r.north+r.south)/2)/pixels
      return Math.max(0,Math.min(20,20-Math.round(Math.log2(m/entry.info.resolution))))
    }
    const p=entry.layer.imageryProvider,max=Math.min(p.maximumLevel??20,24)
    let best=max,err=Infinity
    for(let z=p.minimumLevel??0;z<=max;z++){
      const delta=Math.abs(Math.log(d*p.tilingScheme.getNumberOfXTilesAtLevel(z)*p.tileWidth/(2*Math.PI*pixels)))
      if(delta<err){best=z;err=delta}
    }
    return best
  }
  return { enableRaster,enableMesh:meshes?.enableMesh,currentImageLevel,listImageSources, openImageSource, onImageSourcesChanged, peekSource }
}

function windowGrid(C, provider, bbox, level, padding=0) {
  const {west,east,north,south} = bbox
  if (!(west < east && south < north && west >= -180 && east <= 180 && south >= -90 && north <= 90)) throw Error('zoom')
  const scheme = provider.tilingScheme
  const geographic = scheme instanceof C.GeographicTilingScheme
  if (!geographic && !(scheme instanceof C.WebMercatorTilingScheme)) throw Error('unsupported_source')
  const tw = provider.tileWidth, th = provider.tileHeight
  if (![tw,th].every(n => Number.isSafeInteger(n) && n>0)) throw Error('invalid_tile')
  function pixel(lon,lat) {
    const point = C.Cartographic.fromDegrees(lon,lat)
    const ij = scheme.positionToTileXY(point,level)
    if (!ij) throw Error('no_coverage')
    const r = scheme.tileXYToNativeRectangle(ij.x,ij.y,level)
    const p = geographic ? {x:lon,y:lat} : scheme.projection.project(point)
    return [(ij.x+(p.x-r.west)/(r.east-r.west))*tw,(ij.y+(r.north-p.y)/(r.north-r.south))*th]
  }
  const [x,y] = pixel(west,north).map(Math.floor)
  const [endX,endY] = pixel(east,south).map(Math.ceil)
  const worldWidth=scheme.getNumberOfXTilesAtLevel?.(level)*tw
  const worldHeight=scheme.getNumberOfYTilesAtLevel?.(level)*th
  const available=(offset,limit)=>Math.max(0,Number.isFinite(limit)?Math.min(padding,limit-offset):padding)
  const left=available(0,x),top=available(0,y)
  const width=endX-x+left+available(endX,worldWidth),height=endY-y+top+available(endY,worldHeight)
  const i0=Math.floor(x/tw), j0=Math.floor(y/th)
  const rect=scheme.tileXYToNativeRectangle(i0,j0,level)
  function lonLat(px,py) {
    const nx=rect.west+(x-left+px-i0*tw)*(rect.east-rect.west)/tw
    const ny=rect.north-(y-top+py-j0*th)*(rect.north-rect.south)/th
    if (geographic) return [nx,ny]
    const c=scheme.projection.unproject(new C.Cartesian3(nx,ny,0))
    return [C.Math.toDegrees(c.longitude),C.Math.toDegrees(c.latitude)]
  }
  const covered=(lon,lat)=>C.Rectangle.contains(provider.rectangle,C.Cartographic.fromDegrees(lon,lat))
  // A provider may end exactly at the analysis area. Never create an
  // artificial coverage failure by expanding across its boundary.
  if (padding) {
    const [w,n]=lonLat(0,0),[e,s]=lonLat(width,height)
    if(!covered(w,n)||!covered(e,s))return windowGrid(C,provider,bbox,level)
  }
  return {x:x-left,y:y-top,width,height,tw,th,lonLat,covered}
}

function planGrid(viewer,C,provider,bbox,level,preview,padding=0) {
  if (!bbox) {
    const rect=viewer.camera.computeViewRectangle(viewer.scene.globe.ellipsoid)
    if (!rect) throw Error('zoom')
    bbox=Object.fromEntries(['west','east','north','south'].map(k=>[k,C.Math.toDegrees(rect[k])]))
  }
  const min=provider.minimumLevel ?? 0, max=Math.min(provider.maximumLevel ?? 20,24)
  let z=level ?? max
  if (!Number.isInteger(z) || z<min || z>max) throw Error('invalid_level')
  let g=windowGrid(C,provider,bbox,z,padding)
  while (preview && level==null && z>min && Math.max(g.width,g.height)>2048) g=windowGrid(C,provider,bbox,--z)
  if (Math.min(g.width,g.height)<8) throw Error('zoom')
  return {...g,bbox:{...bbox},level:z,minLevel:min,maxLevel:max}
}

async function readPixels(provider,info,grid,{left,top,width,height},check) {
  if (![left,top,width,height].every(Number.isSafeInteger) || left<0 || top<0 ||
      left+width>grid.width || top+height>grid.height ||
      Math.min(width,height)<1 || Math.max(width,height)>2048) throw Error('zoom')
  const {tw,th,level:z}=grid
  const x=grid.x+left, y=grid.y+top
  const lonLat = (px,py) => grid.lonLat(left+px,top+py)
  const [west,north]=lonLat(0,0), [east,south]=lonLat(width,height)
  // Check coverage per read so one out-of-extent window cannot prevent
  // analysis of the covered part. Ignore only the subpixel rounding fringe.
  if(!grid.covered(Math.max(west,grid.bbox.west),Math.min(north,grid.bbox.north)) ||
     !grid.covered(Math.min(east,grid.bbox.east),Math.max(south,grid.bbox.south))) throw Error('no_coverage')
  const canvas=document.createElement('canvas')
  canvas.width=width
  canvas.height=height
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  const firstX=Math.floor(x/tw),firstY=Math.floor(y/th)
  const cols=Math.ceil((x+width)/tw)-firstX,rows=Math.ceil((y+height)/th)-firstY
  async function draw(index){
    const i=firstX+index%cols,j=firstY+Math.floor(index/cols)
    check()
    const tile=await provider.requestImage(i,j,z)
    try {
      check()
      if (!tile) throw Error('tile_busy')
      if (tile.width!==tw || tile.height!==th) throw Error('invalid_tile')
      if (provider.tileDiscardPolicy?.isReady() && provider.tileDiscardPolicy.shouldDiscardImage(tile)) throw Error('no_coverage')
      drawRasterTile(ctx,tile,i*tw-x,j*th-y)
    } finally { tile?.close?.() }
  }
  // Probe one tile before fanning out. Stop scheduling on the first error,
  // then drain the in-flight requests so no bitmap outlives a cancelled read.
  await draw(0)
  let next=1,failure
  async function worker(){
    while(!failure&&next<rows*cols){
      try { await draw(next++) }
      catch(error){failure??=error}
    }
  }
  await Promise.all(Array.from({length:Math.min(4,rows*cols-1)},worker))
  if(failure)throw failure
  const rgba=ctx.getImageData(0,0,width,height).data
  for(let i=3;i<rgba.length;i+=4) if(rgba[i]!==255) throw Error('no_coverage')
  check()
  const bbox=width===grid.width && height===grid.height ? grid.bbox : {west,north,east,south}
  return { width,height,lonLat,bbox,level:z,info:{...info},image:canvas.toDataURL('image/png') }
}
