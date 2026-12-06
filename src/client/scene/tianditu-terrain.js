// Tianditu's swdx/elv_c tiles use a geographic grid, numbered one level
// above Cesium's. The service provides 150 × 150 north-to-south DEM samples.
const SIDE = 150
const TILE_BYTES = SIDE * SIDE * 2
const FIRST_DATA_LEVEL = 5
const LAST_DATA_LEVEL = 11
const validHeight = value => value >= -2000 && value <= 10000

async function readHeights(buffer) {
  const bytes = new Uint8Array(buffer)
  if (!bytes.length) return null // The service returns HTTP 200 with an empty body outside coverage.
  let raw = bytes
  // Some HTTP stacks already decode a response carrying Content-Encoding.
  if (bytes.byteLength !== TILE_BYTES) {
    if (bytes[0] !== 0x78 && !(bytes[0] === 0x1f && bytes[1] === 0x8b)) throw new Error('Invalid Tianditu elevation tile')
    const encoding = bytes[0] === 0x1f ? 'gzip' : 'deflate'
    const reader = new Blob([buffer]).stream().pipeThrough(new DecompressionStream(encoding)).getReader()
    raw = new Uint8Array(TILE_BYTES)
    let length = 0
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (length + value.length > TILE_BYTES) {
        await reader.cancel()
        throw new Error('Invalid Tianditu elevation tile size')
      }
      raw.set(value, length)
      length += value.length
    }
    if (length !== TILE_BYTES) throw new Error('Incomplete Tianditu elevation tile')
  }
  const values = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  const heights = new Int16Array(SIDE * SIDE)
  for (let i = 0; i < heights.length; i++) heights[i] = values.getInt16(i * 2, true)
  return heights
}

// Sample the original DEM. A zero is valid; invalid corners never become measured zeros.
function interpolate(samples, rect, point) {
  const grid = fraction => Math.min(SIDE - 1, Math.max(0, fraction * (SIDE - 1)))
  const x = grid((point.longitude - rect.west) / rect.width)
  const y = grid((rect.north - point.latitude) / rect.height)
  const left = Math.floor(x), top = Math.floor(y)
  let height = 0
  for (const [row, wy] of [[top, 1 - (y - top)], [top + 1, y - top]]) {
    for (const [col, wx] of [[left, 1 - (x - left)], [left + 1, x - left]]) {
      if (!wx || !wy) continue
      const value = samples[row * SIDE + col]
      if (!validHeight(value)) return null
      height += value * wx * wy
    }
  }
  return height
}

/** Use Cesium's request scheduler and terrain availability for both display and sampling. */
export function createTiandituTerrain(Cesium, resource, credit) {
  const tilingScheme = new Cesium.GeographicTilingScheme()
  const availability = new Cesium.TileAvailability(tilingScheme, LAST_DATA_LEVEL + 1)
  for (let level = 0; level <= LAST_DATA_LEVEL; level++) {
    availability.addAvailableTileRange(level, 0, 0,
      tilingScheme.getNumberOfXTilesAtLevel(level) - 1, tilingScheme.getNumberOfYTilesAtLevel(level) - 1)
  }
  const errorAtRoot = Cesium.TerrainProvider.getEstimatedLevelZeroGeometricErrorForAHeightmap(
    tilingScheme.ellipsoid, SIDE, tilingScheme.getNumberOfXTilesAtLevel(0))
  const root = Cesium.Resource.createIfNeeded(resource)
  // Root tiles span half the globe. A flat DEM still needs intermediate
  // vertices so Cesium's triangles follow the curvature of the ellipsoid.
  // Bounded independently of the globe's GPU tile lifecycle (~6 MB of DEM samples).
  const loaded = new Map()
  const key = (x, y, level) => level + '/' + x + '/' + y
  function remember(id, samples) {
    loaded.delete(id)
    loaded.set(id, samples)
    if (loaded.size > 128) loaded.delete(loaded.keys().next().value)
  }
  const overviewSide = 65
  const flat = new Int16Array(overviewSide * overviewSide)
  function placeholder(x, y, level) {
    let buffer = flat
    // A finer tile can be empty even where its parent contains real elevations.
    for (let parent = level - 1; parent >= FIRST_DATA_LEVEL; parent--) {
      const shift = level - parent
      const px = x >> shift, py = y >> shift
      const samples = loaded.get(key(px, py, parent))
      if (!samples) continue
      const rect = tilingScheme.tileXYToRectangle(x, y, level)
      const parentRect = tilingScheme.tileXYToRectangle(px, py, parent)
      buffer = Int16Array.from(flat, (_, i) => interpolate(samples, parentRect, {
        longitude: rect.west + rect.width * (i % overviewSide) / (overviewSide - 1),
        latitude: rect.north - rect.height * Math.floor(i / overviewSide) / (overviewSide - 1),
      }) ?? 0)
      break
    }
    const data = new Cesium.HeightmapTerrainData({
      buffer, width: overviewSide, height: overviewSide, childTileMask: level === LAST_DATA_LEVEL ? 0 : 15,
    })
    data.interpolateHeight = () => undefined
    return data
  }
  return {
    tilingScheme, availability, errorEvent: new Cesium.Event(),
    credit: credit ? new Cesium.Credit(credit) : undefined,
    hasWaterMask: false, hasVertexNormals: false,
    sampleLoadedTerrain(point) {
      for (let level = LAST_DATA_LEVEL; level >= FIRST_DATA_LEVEL; level--) {
        const xy = tilingScheme.positionToTileXY(point, level)
        if (!xy) continue
        const id = key(xy.x, xy.y, level)
        if (!loaded.has(id)) continue
        const samples = loaded.get(id)
        if (samples) {
          const height = interpolate(samples, tilingScheme.tileXYToRectangle(xy.x, xy.y, level), point)
          if (height !== null) return { height, level, status: 'sampled' }
        }
        // Parent tiles can contain filler (e.g. -1 m) at gaps. Use them only for drawing.
        return { height: null, status: 'unavailable', level }
      }
      return { height: null, status: 'pending' }
    },
    getLevelMaximumGeometricError(level) { return errorAtRoot / 2 ** level },
    getTileDataAvailable(x, y, level) { return availability.isTileAvailable(level, x, y) },
    loadTileDataAvailability() { return undefined },
    requestTileGeometry(x, y, level, request) {
      if (level > LAST_DATA_LEVEL) return Promise.reject(new Error('Unavailable Tianditu elevation level'))
      if (level < FIRST_DATA_LEVEL || loaded.get(key(x, y, level)) === null) {
        return Promise.resolve(placeholder(x, y, level))
      }
      const tile = root.getDerivedResource({ queryParameters: { T: 'elv_c', x, y, l: level + 1 }, request })
      // An undefined request is throttled by Cesium and will be retried.
      return tile.fetchArrayBuffer()?.then(readHeights).then(samples => {
        remember(key(x, y, level), samples)
        if (!samples) return placeholder(x, y, level)
        const buffer = samples.every(validHeight) ? samples : samples.map(value => validHeight(value) ? value : 0)
        const data = new Cesium.HeightmapTerrainData({
          buffer, width: SIDE, height: SIDE, childTileMask: level === LAST_DATA_LEVEL ? 0 : 15,
        })
        // Cesium's analytical sampling also uses this method, independently of rendering.
        if (buffer !== samples) data.interpolateHeight = (rect, longitude, latitude) =>
          interpolate(samples, rect, { longitude, latitude }) ?? undefined
        return data
      })
    },
  }
}
