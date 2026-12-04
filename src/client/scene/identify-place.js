import { polygonAreaSquareMeters, polygonPerimeterMeters } from './screen-geodesy.js'
import { runAgentExtraction } from './agent-extract.js'
import { orientedBoundingBox2D } from './building-footprint.js'

export function identifyType(card, place) {
  const props = Object.fromEntries((card?.identity?.properties ?? []).map(p => [p.name.toLowerCase(), p.value]))
  if (card?.objectType === 'building' || place?.footprintRing || (props.building && props.building !== 'no') || props['cesium#estimatedheight']) return 'building'
  const type = [props.highway && 'road', props.waterway && 'water', props.leisure, props.amenity,
    props.type, place?.category].filter(Boolean).join(' ')
  if (/^11(01|02)|^1412/.test(type.trim()) || /park|campus|garden|university|公园|校园|大学|广场/i.test(type)) return 'park'
  if (/road|bridge|highway|street|道路|桥梁/i.test(type)) return 'road'
  if (/water|river|lake|reservoir|水域|河流|湖泊/i.test(type)) return 'water'
  return type || place?.distanceM != null ? 'poi' : 'point'
}

export function boundingRing(ring) {
  const [x,y] = ring[0]
  const scale = Math.max(0.001, Math.cos(y * Math.PI / 180))
  const box = orientedBoundingBox2D(ring.slice(0,-1).map(([lon,lat]) => [(lon-x)*scale,lat-y]))
  return box && [...box,box[0]].map(([a,b]) => [x+a/scale,y+b])
}

function contains(ring, x, y) {
  let inside = false
  for (let i=0,j=ring.length-1;i<ring.length;j=i++) {
    const [ax,ay]=ring[i], [bx,by]=ring[j]
    if ((ay>y)!==(by>y) && x<(bx-ax)*(y-ay)/(by-ay)+ax) inside=!inside
  }
  return inside
}

export async function inferBuilding(controller, point, signal) {
  const {lon,lat}=point
  const dy=60/111320, dx=dy/Math.max(.01,Math.cos(lat*Math.PI/180))
  const bbox={west:lon-dx,east:lon+dx,south:lat-dy,north:lat+dy}
  const result=await runAgentExtraction({viewer:controller.getViewer(), Cesium:controller.getCesium(),
    meta:controller.getMeta(),bbox,classes:['building'],maxCalls:1,signal})
  for (const feature of result.geojson.features) {
    const geometry=feature.geometry
    const polygons=geometry.type==='MultiPolygon'?geometry.coordinates:geometry.type==='Polygon'?[geometry.coordinates]:[]
    for (const [ring,...holes] of polygons) {
      if (contains(ring,lon,lat) && !holes.some(h=>contains(h,lon,lat))) return ring
    }
  }
  return null
}

export function geometryReading(card) {
  const ring = card?.footprintRing ?? card?.boundary
  if (ring) return {key:'identify.area', value:Math.round(polygonAreaSquareMeters(ring)), unit:'m²'}
  if (card?.path) return {key:'identify.length', value:Math.round(polygonPerimeterMeters(card.path)), unit:'m'}
  return null
}

/** Resolve the address and outlines independently. A mapped outline supersedes a sampled estimate. */
export async function resolvePointContext({ controller, card, anchor, signal, names, footprints, publicFallback, onPlace, onOutline }) {
  let address = null
  let building = null
  let nameStatus = names ? 'loading' : 'disabled'
  let outlined = false
  const estimate = new AbortController()
  const estimateSignal = AbortSignal.any([signal, estimate.signal])
  function publish() {
    if (signal.aborted) return
    const place = building ? { ...building, ...address, matchedBuildingName: building.matchedBuildingName,
      nearbyName: address?.name || building.nearbyName, footprintRing: building.footprintRing,
      footprintSource: building.footprintSource } : address
    onPlace(place, nameStatus)
  }
  async function draw(ring, source, activeSignal) {
    if (!ring || activeSignal.aborted) return
    const info = await controller.applyFootprintAt?.({card, anchor, footprintRing:ring, signal:activeSignal})
    if (info && !activeSignal.aborted) {
      outlined = true
      onOutline({...info, footprintSource:source})
    }
  }
  async function lookupName() {
    if (!names) return
    try {
      address = await controller.reverseGeocodeAt({...card.point, names:true, footprints:false, publicFallback, signal})
      nameStatus = address?.name || address?.address ? 'ready' : 'emptyPlace'
    } catch (error) {
      nameStatus = ({no_reverse_provider:'configurePlace', key:'configurePlace', denied:'deniedPlace', rate:'limitedPlace'})[error.code] || 'failedPlace'
    }
    publish()
  }
  async function lookupBoundary() {
    if (!footprints) return
    building = await controller.reverseGeocodeAt({...card.point, names:false, footprints:true,
      heightM: Number.isFinite(card.sampling?.min) && Number.isFinite(card.point.surface_height_m) ? card.point.surface_height_m - card.sampling.min : null, signal})
    if (signal.aborted || !building) return
    publish()
    if (building.footprintRing) {
      estimate.abort()
      await draw(building.footprintRing,'osm_containing_building',signal)
    }
  }
  async function sampleBoundary() {
    if (!footprints || !['tileset','tile_feature'].includes(card.identity?.kind)) return
    const ring = await controller.modelOutline?.(card,estimateSignal)
    await draw(ring,'model_estimate',estimateSignal)
  }
  await Promise.allSettled([lookupName(), lookupBoundary(), sampleBoundary()])
  return { outlined, place: address || building }
}
