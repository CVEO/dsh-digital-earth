const terrainSources = new WeakMap()

export function rememberTerrainSource(provider, source) {
  terrainSources.set(provider, {
    name: source.name,
    reference: source.type === 'ion' && Number(source.assetId) === 1 ? 'WGS84_ellipsoid'
      : source.type === 'arcgis' && /^https:\/\/elevation3d\.arcgis\.com\/arcgis\/rest\/services\/WorldElevation3D\/Terrain3D\/ImageServer\/?$/i.test(source.url)
        ? 'orthometric' : 'source_native',
  })
  return provider
}

export const terrainSource = provider => terrainSources.get(provider)
