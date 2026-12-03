const WORLD_IMAGERY_ID = 'esri-world-imagery'
const WORLD_IMAGERY_URL = 'https://wi.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'

/**
 * Built-in catalogs, used for a first run and for the "restore defaults"
 * action. Names are brand names rather than translated UI copy, so the same
 * value reads correctly in both locales.
 */
const DEFAULT_SOURCES = {
  imagery: [
    {
      id: WORLD_IMAGERY_ID,
      name: 'Esri World Imagery',
      type: 'xyz',
      url: WORLD_IMAGERY_URL,
      // wi.maptiles.arcgis.com serves WGS84 (EPSG:4326, 2x1 level-0 grid), not
      // Web Mercator; omitting this causes Cesium to request ocean tiles.
      tilingScheme: 'geographic',
      maximumLevel: 19,
      credit: 'Esri, Maxar, Earthstar Geographics, and the GIS User Community',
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
  ],
  terrain: [
    {
      id: 'arcgis-world-elevation',
      name: 'ArcGIS WorldElevation3D',
      type: 'arcgis',
      url: 'https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer',
      credit: 'Esri, CGIAR, USGS',
    },
  ],
  // L3 raster overlays: extra imagery layers above the basemap (business rasters,
  // WMS results, classification maps). Each entry is an imagery source plus an
  // opacity/visibility pair, so it reuses the same provider mapping.
  rasterOverlays: [],
  settings: {
    theme: 'auto',
    imagery: WORLD_IMAGERY_ID,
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
    autoLoadGlobal3d: false,
  },
}

const cloneDefaults = () => JSON.parse(JSON.stringify(DEFAULT_SOURCES))

export { DEFAULT_SOURCES, WORLD_IMAGERY_ID, WORLD_IMAGERY_URL, cloneDefaults }
export const MAP_SOURCE_TYPES = Object.freeze({ imagery: ['xyz', 'arcgis', 'wms', 'ion'], terrain: ['arcgis', 'cesium', 'ion'] })
