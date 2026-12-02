import React from 'react'
import { TONE_KEYS } from '../scene/imagery-tone.js'
import { TERRAIN_EFFECTS } from '../../shared/terrain-effect.js'

const h = React.createElement
export function TerrainEffectControls({ t, command, applied, range, supported, imageryLayer, imageryTone, onTone }) {
  const [preset, setPreset] = React.useState(applied?.preset ?? 'elevation')
  const [interval, setInterval] = React.useState(String(applied?.interval ?? 20))
  const [low, setLow] = React.useState(applied?.min_height ?? '')
  const [high, setHigh] = React.useState(applied?.max_height ?? '')
  const [opacity, setOpacity] = React.useState(applied?.opacity ?? 0.65)
  const [error, setError] = React.useState('')
  async function run(reset) {
    try {
      const args = { surface: 'terrain', action: reset ? 'reset' : 'apply' }
      if (!reset) {
        args.preset = preset
        args.opacity = opacity
        if (preset === 'contour') args.interval = Number(interval)
        if (preset === 'elevation' && (low !== '' || high !== '')) {
          if (low === '' || high === '' || Number(high) <= Number(low)) throw Error(t('shader.badRange'))
          args.min_height = Number(low)
          args.max_height = Number(high)
        }
      }
      await command(args)
      setError('')
    } catch (err) { setError(err.message) }
  }
  const number = (label, val, change, props = {}) => h('label', null, t(label),
    h('input', { type: 'number', 'aria-label': t(label), value: val, placeholder: t('shader.param.auto'), ...props, onChange: e => change(e.target.value) }))
  return h('div', { className: 'body mv-surface-style' },
    h('label', null, t('shader.presetLabel'), h('select', { 'aria-label': t('shader.presetLabel'), value: preset, onChange: e => setPreset(e.target.value) },
      ...TERRAIN_EFFECTS.map(id => h('option', { key: id, value: id }, t('shader.preset.' + id))))),
    preset === 'contour' && number('shader.param.interval', interval, setInterval, { min: 1, max: 500 }),
    preset === 'elevation' && number('shader.param.minHeight', low, setLow),
    preset === 'elevation' && number('shader.param.maxHeight', high, setHigh),
    supported(preset) && h('label', null, t('shader.opacity'), h('input', { type: 'range', min: 0, max: 1, step: 0.05,
      value: opacity, onChange: e => setOpacity(Number(e.target.value)) }), Math.round(opacity * 100) + '%'),
    !supported(preset) && h('p', { className: 'hint' }, t('shader.normals')),
    applied && !supported(applied.preset) && h('p', { role: 'status' }, t('shader.pending')),
    applied && supported(applied.preset) && h('p', { role: 'status' }, t('shader.preset.' + applied.preset), range && ` · ${range.minimum.toFixed(1)}–${range.maximum.toFixed(1)} m`),
    error && h('p', { role: 'alert' }, error),
    h('div', { className: 'actions' },
      h('button', { type: 'button', disabled: !supported(preset), onClick: () => run(false) }, t('shader.apply')),
      h('button', { type: 'button', disabled: !applied, onClick: () => run(true) }, t('shader.resetLayer'))),
    imageryLayer && h('details', null, h('summary', null, t('shader.tone')),
      TONE_KEYS.map((key, i) => h('label', { key }, [t('shader.brightness'), t('shader.contrast'), t('shader.saturation')][i], h('input', { type: 'range', min: 0, max: 2, step: 0.05,
        value: imageryTone[key] ?? 1, onChange: e => onTone({ ...imageryTone, [key]: Number(e.target.value) }) }))),
      h('button', { type: 'button', onClick: () => onTone({}) }, t('shader.original'))))
}
