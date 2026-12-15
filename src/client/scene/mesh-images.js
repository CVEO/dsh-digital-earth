import {isSamplingMesh} from './content-use.js'

// A separate, transparent orthographic scene keeps labels, terrain, other
// tilesets and the operator's camera out of the sampled pixels.
const grants=new WeakMap()
export function meshImages(view,engine,readLayers,approved){
  const visible=()=>readLayers().filter(isSamplingMesh)
  function list(){
    return visible().map(layer=>{
      const spec=grants.get(layer)??approved().find(s=>s.url===layer.url)
      const reason=layer.source?.usage?.analysis===false?'restricted_source':
        layer.georefIssue?'unsupported_source':!spec?'approval_required':''
      const info={ref:'mesh/'+layer.id,sourceId:spec?.id||layer.id,kind:'3dtiles',
        name:'3D Tiles · '+layer.name,side:'',reason,resolution:spec?.resolution,frameId:spec?.revision}
      return {layer,info,spec}
    })
  }
  async function enableMesh(ref,resolution){
    const entry=list().find(x=>x.info.ref===ref)
    if(!entry||entry.info.reason!=='approval_required'||!Number.isFinite(resolution)||resolution<.01||resolution>100)
      throw Error('invalid_request')
    const {layer}=entry
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(layer.url))
    grants.set(layer,{id:'mesh-'+Array.from(new Uint8Array(hash)).map(x=>x.toString(16).padStart(2,'0')).join(''),
      revision:layer.id,url:layer.url,resolution})
    return entry.info.ref
  }
  return {list,enableMesh,restricted:()=>visible().some(l=>l.source?.usage?.analysis===false),
    open(entry,signal){
      const {layer,info,spec}=entry,C=engine()
      let renderer,closed=false
      const check=()=>{
        signal?.throwIfAborted()
        if(closed||!list().some(x=>x.layer===layer&&!x.info.reason&&x.spec.url===spec.url&&
          x.spec.id===spec.id&&x.spec.revision===spec.revision&&x.spec.resolution===spec.resolution))throw Error('source_changed')
      }
      function planGrid({bbox,level=20}={}){
        check()
        if(!bbox){
          const r=view().camera.computeViewRectangle()
          if(!r)throw Error('zoom')
          bbox=Object.fromEntries(['west','south','east','north'].map(k=>[k,C.Math.toDegrees(r[k])]))
        }
        const {west,south,east,north}=bbox
        const step=spec.resolution*2**(20-level)
        const dy=step/111320,dx=dy/Math.cos((north+south)*Math.PI/360)
        const width=Math.ceil((east-west)/dx),height=Math.ceil((north-south)/dy)
        if(!Number.isInteger(level)||level<0||level>20||!(north<89&&south> -89&&width>0&&height>0&&east-west<180))throw Error('zoom')
        const lonLat=(x,y)=>[west+dx*x,north-dy*y]
        return {width,height,level,bbox,info,minLevel:0,maxLevel:20,x:0,y:0,tw:768,th:768,lonLat,
          fingerprint:async()=>JSON.stringify([spec.id,spec.revision,spec.resolution,Array.from(layer.tileset.modelMatrix||[])]),
          async readPixels(rect){
            check()
            const {left,top,width:w,height:h}=rect
            if(![left,top,w,h].every(Number.isSafeInteger)||left<0||top<0||w<1||h<1||w>2048||h>2048||left+w>width||top+h>height)throw Error('invalid_window')
            renderer??=createRenderer(C,layer)
            const render=await renderer
            check()
            const local=(x,y)=>lonLat(x+left,y+top)
            const image=await render.read(local(w/2,h/2),step,w,h,check)
            return {image,width:w,height:h,info,level,lonLat:local,bbox}
          }}
      }
      return {planGrid,check,close(){closed=true;renderer?.then(r=>r.close(),()=>{})},
        async readWindow({bbox,level}={}){
          let grid=planGrid({bbox,level})
          while(level==null&&grid.level>0&&Math.max(grid.width,grid.height)>2048)
            grid=planGrid({bbox:grid.bbox,level:grid.level-1})
          return grid.readPixels({left:0,top:0,width:grid.width,height:grid.height})
        }}
    }}
}

async function createRenderer(C,layer){
  const canvas=document.createElement('canvas')
  canvas.style.cssText='position:fixed;left:-5000px;top:0;pointer-events:none'
  document.body.append(canvas)
  let scene
  try{scene=new C.Scene({canvas,contextOptions:{webgl:{alpha:true,preserveDrawingBuffer:true}}})}catch(error){canvas.remove();throw error}
  scene.backgroundColor=C.Color.TRANSPARENT
  scene.sun=scene.moon=scene.skyBox=scene.skyAtmosphere=undefined
  scene.fog.enabled=false
  const close=()=>{scene.destroy();canvas.remove()}
  try{
    // Reuse the host-resolved resource (including proxy and ion credentials).
    const resource=layer.tileset.resource?.clone?.()??layer.url
    const tiles=await C.Cesium3DTileset.fromUrl(resource,{maximumScreenSpaceError:1,modelMatrix:layer.tileset.modelMatrix})
    scene.primitives.add(tiles)
    return {close,async read([lon,lat],step,w,h,check){
      canvas.width=w;canvas.height=h
      const camera=scene.camera
      camera.frustum=new C.OrthographicFrustum({width:w*step,aspectRatio:w/h,near:1,far:50000})
      camera.setView({destination:C.Cartesian3.fromDegrees(lon,lat,15000),
        orientation:{heading:0,pitch:-Math.PI/2,roll:0}})
      camera.frustum.width=w*step
      const deadline=Date.now()+30000
      let ready=0
      while(ready<3){
        check()
        if(Date.now()>deadline)throw Error('tile_busy')
        scene.initializeFrame();scene.render()
        ready=tiles.tilesLoaded?ready+1:0
        if(ready<3)await new Promise(resolve=>setTimeout(resolve,32))
      }
      const copy=document.createElement('canvas')
      copy.width=w;copy.height=h
      const ctx=copy.getContext('2d')
      ctx.drawImage(canvas,0,0)
      const rgba=ctx.getImageData(0,0,w,h).data
      let covered=false
      for(let i=3;i<rgba.length;i+=4)if(rgba[i]>=250){covered=true;break}
      if(!covered)throw Error('no_coverage')
      ctx.globalCompositeOperation='destination-over'
      ctx.fillStyle='#808080'
      ctx.fillRect(0,0,w,h)
      return copy.toDataURL('image/png')
    }}
  }catch(error){close();throw error}
}
