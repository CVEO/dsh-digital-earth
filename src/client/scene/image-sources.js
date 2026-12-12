import { drawRasterTile } from './raster-pixels.js'

const records = new WeakMap()
export function registerImage(layer, source, kind, period) {
  if (!source || !layer) return
  const frame = source.period ?? period
  const allowed = source.usage?.analysis === true
  const supported = ['xyz','wmts'].includes(source.type) &&
    (kind === 'history' || source.coordinateReference === 'WGS84') &&
    !['GCJ02','BD09'].includes(source.coordinateReference)
  records.set(layer, Object.freeze({
    ref: crypto.getRandomValues(new Uint32Array(4)).join('-'), kind, name: source.name || frame?.label || kind,
    sourceId: frame?.collection || source.id, frameId: frame?.id ?? frame?.time,
    capturedAt: frame?.capturedAt ?? frame?.time, publishedAt: frame?.publishedAt,
    resolution: frame?.resolution, reason: !allowed ? 'restricted_source' : !supported ? 'unsupported_source' : '',
  }))
}

export function imageSources(view, engine) {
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
    return rows
  }
  const listImageSources = () => entries().map(row => row.info)
  function openImageSource(ref, { signal, purpose } = {}) {
    const entry = entries().find(row => row.info.ref === ref)
    if (!entry) throw Error('source_changed')
    if (entry.info.reason || purpose !== 'analysis') throw Error(entry.info.reason || 'restricted_source')
    let closed = false
    const check = () => {
      signal?.throwIfAborted()
      if (closed || !entries().some(row => row.info.ref === ref)) throw Error('source_changed')
    }
    return {
      check, close() { closed = true },
      readWindow(options = {}) {
        check()
        return readWindow(view(), engine(), entry.layer.imageryProvider, entry.info, options, check)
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
  return { listImageSources, openImageSource, onImageSourcesChanged }
}

function windowGrid(C, provider, bbox, level) {
  const {west,east,north,south} = bbox
  if (!(west < east && south < north && west >= -180 && east <= 180 && south >= -90 && north <= 90)) throw Error('zoom')
  const scheme = provider.tilingScheme
  const geographic = scheme instanceof C.GeographicTilingScheme
  if (!geographic && !(scheme instanceof C.WebMercatorTilingScheme)) throw Error('unsupported_source')
  const tw = provider.tileWidth, th = provider.tileHeight
  function pixel(lon,lat) {
    const point = C.Cartographic.fromDegrees(lon,lat)
    if (!C.Rectangle.contains(provider.rectangle,point)) throw Error('no_coverage')
    const ij = scheme.positionToTileXY(point,level)
    if (!ij) throw Error('no_coverage')
    const r = scheme.tileXYToNativeRectangle(ij.x,ij.y,level)
    const p = geographic ? {x:lon,y:lat} : scheme.projection.project(point)
    return [(ij.x+(p.x-r.west)/(r.east-r.west))*tw,(ij.y+(r.north-p.y)/(r.north-r.south))*th]
  }
  const [x,y] = pixel(west,north).map(Math.floor)
  const [endX,endY] = pixel(east,south).map(Math.ceil)
  const width=endX-x, height=endY-y
  const i0=Math.floor(x/tw), j0=Math.floor(y/th)
  const rect=scheme.tileXYToNativeRectangle(i0,j0,level)
  function lonLat(px,py) {
    const nx=rect.west+(x+px-i0*tw)*(rect.east-rect.west)/tw
    const ny=rect.north-(y+py-j0*th)*(rect.north-rect.south)/th
    if (geographic) return [nx,ny]
    const c=scheme.projection.unproject(new C.Cartesian3(nx,ny,0))
    return [C.Math.toDegrees(c.longitude),C.Math.toDegrees(c.latitude)]
  }
  return {x,y,endX,endY,width,height,i0,j0,tw,th,lonLat}
}

async function readWindow(viewer,C,provider,info,{bbox,level},check) {
  if (!bbox) {
    const rect=viewer.camera.computeViewRectangle(viewer.scene.globe.ellipsoid)
    if (!rect) throw Error('zoom')
    bbox=Object.fromEntries(['west','east','north','south'].map(k=>[k,C.Math.toDegrees(rect[k])]))
  }
  const min=provider.minimumLevel ?? 0, max=Math.min(provider.maximumLevel ?? 20,24)
  let z=level ?? max
  if (!Number.isInteger(z) || z<min || z>max) throw Error('invalid_level')
  let g=windowGrid(C,provider,bbox,z)
  while (level==null && z>min && Math.max(g.width,g.height)>2048) g=windowGrid(C,provider,bbox,--z)
  const {width,height,x,y,tw,th}=g
  if (Math.min(width,height)<8 || Math.max(width,height)>2048) throw Error('zoom')
  const canvas=document.createElement('canvas')
  canvas.width=width
  canvas.height=height
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  for(let j=g.j0;j*th<g.endY;j++) for(let i=g.i0;i*tw<g.endX;i++) {
    check()
    const tile=await provider.requestImage(i,j,z)
    if (!tile) throw Error('tile_busy')
    try {
      check()
      if (tile.width!==tw || tile.height!==th) throw Error('invalid_tile')
      if (provider.tileDiscardPolicy?.isReady() && provider.tileDiscardPolicy.shouldDiscardImage(tile)) throw Error('no_coverage')
      drawRasterTile(ctx,tile,i*tw-x,j*th-y)
    } finally { tile.close?.() }
  }
  const rgba=ctx.getImageData(0,0,width,height).data
  for(let i=3;i<rgba.length;i+=4) if(rgba[i]!==255) throw Error('no_coverage')
  return { width,height,lonLat:g.lonLat,bbox,level:z,info,image:canvas.toDataURL('image/png') }
}
