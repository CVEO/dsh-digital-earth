import { switchNearbyImagery } from '../scene/map-probe.js'
import { clearPlaceMarker, focusNearbyMarker, focusPlace, showNearbyMarkers } from '../scene/place-marker.js'
import { subscribeSelection } from '../scene/selection-tools.js'
import { searchViewport } from '../ui/place-results.js'

export function placeMapActions({ viewerRef, cesiumRef, sourcesRef, changeImagery, dismissAddHint, withTimeout }) {
  return {
    getViewport: () => searchViewport(viewerRef.current),
    onClearMarker: () => clearPlaceMarker(viewerRef.current),
    onSelectionChange: listener => subscribeSelection(viewerRef.current, listener),
    onNearbyMarkers: rows => showNearbyMarkers(viewerRef.current, cesiumRef.current, rows),
    onLocateNearby: row => focusNearbyMarker(viewerRef.current, cesiumRef.current, row),
    onTianditu: center => switchNearbyImagery(sourcesRef.current, center, changeImagery, withTimeout),
    onFly: place => {
      const started = focusPlace(viewerRef.current, cesiumRef.current, place)
      if (started) dismissAddHint()
      return started
    },
  }
}
