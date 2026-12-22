const nearbyGroups = {
  industrial: { label: t => t('places.nearbyIndustrial'), color: '#275cad' },
  waste: { label: t => t('places.nearbyWaste'), color: '#8b3cc2' },
  water: { label: t => t('places.nearbyWater'), color: '#067e8b' },
  outfall: { label: t => t('places.nearbyOutfall'), color: '#b94c13' },
  farm: { label: t => t('places.nearbyFarm'), color: '#007c58' },
  context: { label: t => t('places.nearbyContext'), color: '#536478' },
  transport: { label: t => t('places.nearbyTransport'), color: '#ad2458' },
  built: { label: t => t('places.nearbyBuilt'), color: '#70563d' },
  company: { label: t => t('places.nearbyCompany'), color: '#776216' },
}

export function nearbyAppearance(group) {
  return nearbyGroups[group] ?? nearbyGroups.context
}
