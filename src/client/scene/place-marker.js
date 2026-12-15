import { flyToPlace3D } from './fly-target.js'

const markerId = 'digital-earth-selected-place'

export function clearPlaceMarker(viewer) {
  if (viewer?.entities?.removeById(markerId)) viewer.scene.requestRender()
}

export function focusPlace(viewer, Cesium, place) {
  if (!flyToPlace3D(viewer, Cesium, place)) return false
  const { lon, lat } = place
  if (![lon, lat].every(Number.isFinite)) {
    clearPlaceMarker(viewer)
    return true
  }

  const text = place.place_name || place.name
  const position = Cesium.Cartesian3.fromDegrees(lon, lat)
  const marker = viewer.entities.getById(markerId)
  if (marker) {
    marker.position = position
    marker.name = text
    marker.label.text = text
  } else {
    const size = 40
    const anchored = {
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    }
    viewer.entities.add({
      id: markerId,
      name: text,
      position,
      billboard: {
        ...anchored,
        image: new Cesium.PinBuilder().fromText('●', Cesium.Color.fromCssColorString('#c82d3e'), size),
      },
      label: {
        ...anchored,
        text,
        font: '600 13px system-ui, sans-serif',
        fillColor: Cesium.Color.WHITE,
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString('#171d2b').withAlpha(0.94),
        backgroundPadding: new Cesium.Cartesian2(9, 6),
        pixelOffset: new Cesium.Cartesian2(0, -size - 4),
      },
    })
  }
  viewer.scene.requestRender()
  return true
}
