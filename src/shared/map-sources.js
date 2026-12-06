const WORLD_IMAGERY_ID = 'esri-world-imagery'
const WORLD_IMAGERY_URL = 'https://wi.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'

/**
 * Built-in catalogs, used for a first run and for the "restore defaults"
 * action. Names are brand names rather than translated UI copy, so the same
 * value reads correctly in both locales.
 */
export const OFFLINE_ID = 'natural-earth'
export const regionalImagery = region => region === 'cn' ? 'tianditu-imagery-labels' : region === 'global' ? WORLD_IMAGERY_ID : OFFLINE_ID
const tianditu = (id, name, layer) => ({
  id, name, type: 'xyz', connectionId: 'tianditu', maximumLevel: 18, credit: '天地图',
  url: 'https://t0.tianditu.gov.cn/DataServer?T=' + layer + '_w&x={x}&y={y}&l={z}',
})

const TIANDITU_IMAGERY = [
  ['tianditu-imagery', '天地图 · 影像', 'img'],
  ['tianditu-vector', '天地图 · 矢量', 'vec'],
].flatMap(([id, name, layer]) => [
  tianditu(id + '-labels', name + '（有注记）', layer),
  tianditu(id + '-plain', name + '（无注记）', layer),
])

export function tiandituLabelSource(source, legacyLabels = true) {
  if (!source?.connectionId) return null
  const preset = TIANDITU_IMAGERY.find(row => row.id === source.id)
  if (preset ? preset.id.endsWith('-plain') : !legacyLabels) return null
  const match = /^(https:\/\/t0\.tianditu\.gov\.cn\/DataServer\?T=)(img|vec)(_w&)/.exec(source.url)
  if (!match) return null
  const layer = match[2] === 'img' ? 'cia' : 'cva'
  return { ...source, url: source.url.replace(match[0], match[1] + layer + match[3]) }
}

const ESRI_IMAGERY = [
  {
    id: WORLD_IMAGERY_ID,
    name: 'Esri World Imagery (WGS84)',
    type: 'xyz',
    url: WORLD_IMAGERY_URL,
    // wi.maptiles.arcgis.com serves WGS84 (EPSG:4326, 2x1 level-0 grid), not
    // Web Mercator; omitting this causes Cesium to request ocean tiles.
    tilingScheme: 'geographic',
    maximumLevel: 19,
    credit: 'Esri, Vantor, Earthstar Geographics, and the GIS User Community',
  },
  {
    id: 'esri-world-topo',
    name: 'Esri World Topographic',
    type: 'arcgis',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer',
    credit: 'Esri, HERE, Garmin, FAO, NOAA, USGS, and the GIS User Community',
  },
  {
    id: 'esri-world-street',
    name: 'Esri World Street Map',
    type: 'arcgis',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer',
    credit: 'Esri, HERE, Garmin, USGS, NGA, and the GIS User Community',
  },
]

const DEFAULT_SOURCES = {
  imagery: [
    ...TIANDITU_IMAGERY,
    ...ESRI_IMAGERY,
    { id: OFFLINE_ID, type: 'offline', name: 'Natural Earth II', credit: 'Natural Earth' },
  ],
  terrain: [
    { id: 'tianditu-terrain', name: '天地图 · 三维地形', type: 'tianditu', connectionId: 'tianditu',
      url: 'https://t0.tianditu.gov.cn/mapservice/swdx?T=elv_c', credit: '天地图' },
    {
      id: 'arcgis-world-elevation',
      name: 'ArcGIS WorldElevation3D',
      type: 'arcgis',
      url: 'https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer',
      credit: 'Esri, CGIAR, USGS',
    },
    { id: 'ion-world-terrain', name: 'Cesium World Terrain', type: 'ion', connectionId: 'ion', assetId: 1 },
  ],
  // L3 raster overlays: extra imagery layers above the basemap (business rasters,
  // WMS results, classification maps). Each entry is an imagery source plus an
  // opacity/visibility pair, so it reuses the same provider mapping.
  rasterOverlays: [],
  settings: {
    theme: 'auto',
    imagery: OFFLINE_ID,
    region: '',
    tiandituLabels: true,
    terrain: null,
    screenshotHud: false,
    showLayers: true,
    showHud: true,
    // Render quality tier: 'balanced' trades a little sharpness for smoothness,
    // 'high' uses full resolution and Cesium's default LOD. See
    // src/client/scene/quality.js for the knob table.
    quality: 'balanced',
    // Off by default: underground pipes and buried models stay visible.
    terrainDepthTest: false,
    // HUD detail mode: off keeps the instrument at five numbers (FPS, cursor,
    // camera height); on restores heading/pitch and per-layer counters there.
    hudDetailed: false,
  },
}

// Keep user sources in their existing slots while grouping the built-ins by region.
export function orderMapSources(kind, sources, region) {
  const preferred = region !== 'global' ? [] : kind === 'imagery'
    ? ESRI_IMAGERY.map(row => row.id)
    : ['arcgis-world-elevation', 'ion-world-terrain']
  const order = [...new Set([...preferred, ...DEFAULT_SOURCES[kind].map(row => row.id)])]
  const stock = sources.filter(row => order.includes(row.id)).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
  let index = 0
  return sources.map(row => order.includes(row.id) ? stock[index++] : row)
}

export function restoredImageryId(id, sources, legacyLabels = true) {
  if ((id === 'tianditu-imagery' || id === 'tianditu-vector') && !sources.some(row => row.id === id)) {
    return id + (legacyLabels ? '-labels' : '-plain')
  }
  return id === 'esri-satellite' && !sources.some(row => row.id === id) ? WORLD_IMAGERY_ID : id
}

const cloneDefaults = () => JSON.parse(JSON.stringify(DEFAULT_SOURCES))

export { DEFAULT_SOURCES, WORLD_IMAGERY_ID, WORLD_IMAGERY_URL, cloneDefaults }
export const MAP_SOURCE_TYPES = Object.freeze({ imagery: ['xyz', 'arcgis', 'wms', 'ion'], terrain: ['arcgis', 'cesium', 'ion', 'tianditu'] })
