export const TONE_KEYS = ['brightness', 'contrast', 'saturation']

export function normalizeTone(input) {
  const values = {}
  for (const key of TONE_KEYS) {
    const value = input?.[key]
    if (Number.isFinite(value) && value >= 0 && value <= 2 && value !== 1) values[key] = value
  }
  return values
}

export function applyTone(layer, tone) {
  if (layer) for (const key of TONE_KEYS) layer[key] = tone[key] ?? 1
}
