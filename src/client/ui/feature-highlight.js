import React from 'react'

const h = React.createElement

// Read public batch/feature metadata from the target visible in this view.
export function viewCategories(C, viewer, layer) {
  const values = new Map()
  const canvas = viewer.scene.canvas
  for (const x of [0.2, 0.35, 0.5, 0.65, 0.8]) {
    for (const y of [0.25, 0.5, 0.75]) {
      const feature = viewer.scene.pick(new C.Cartesian2(x * canvas.clientWidth, y * canvas.clientHeight))
      if ((feature?.primitive !== layer && feature?.tileset !== layer) || !feature.getPropertyIds) continue
      for (const name of feature.getPropertyIds().slice(0, 40)) {
        const value = feature.getProperty(name)
        if (!['number', 'boolean', 'string'].includes(typeof value)) continue
        if (!values.has(name)) values.set(name, new Set())
        values.get(name).add(value)
      }
    }
  }
  return values
}

// The preview belongs to the open panel. Restore the original style, including
// per-feature visibility, as soon as the user leaves it or changes the target.
export function FeatureHighlight({ t, target, getScene }) {
  const [fields, setFields] = React.useState(null)
  const [field, setField] = React.useState('')
  const [value, setValue] = React.useState(undefined)
  const [failed, setFailed] = React.useState(false)
  const { Cesium, viewer } = getScene?.() ?? {}
  React.useEffect(() => {
    if (!viewer || !target || !field || value === undefined) return
    const prior = target.style
    const style = new Cesium.Cesium3DTileStyle()
    const original = prior?.color
    if (prior?.show) style.show = prior.show
    style.color = { evaluateColor(feature, out) {
      if (feature.getProperty(field) === value) return Cesium.Color.clone(Cesium.Color.GOLD, out)
      return original?.evaluateColor?.(feature, out) ?? Cesium.Color.clone(Cesium.Color.WHITE, out)
    } }
    target.style = style
    viewer.scene.requestRender()
    return () => {
      if (!target.isDestroyed?.() && target.style === style) target.style = prior
      if (!viewer.isDestroyed?.()) viewer.scene.requestRender()
    }
  }, [target, viewer, field, value])
  function inspect() {
    setValue(undefined)
    try {
      const found = viewCategories(Cesium, viewer, target)
      setFields(found); setField(found.keys().next().value ?? ''); setFailed(false)
    } catch { setFailed(true) }
  }
  const choices = [...(fields?.get(field) ?? [])]
  return h('details', { onToggle: e => { if (!e.currentTarget.open) setValue(undefined) } },
    h('summary', null, t('shader.metadata')),
    h('button', { type: 'button', onClick: inspect }, t('shader.readFields')),
    (failed || fields?.size === 0) && h('p', { className: 'hint' }, t('shader.noFields')),
    fields?.size > 0 && h('label', null, t('shader.field'), h('select', { value: field, onChange: e => {
      setValue(undefined); setField(e.target.value)
    } }, [...fields.keys()].map(key => h('option', { key }, key)))),
    choices.length > 0 && h('label', null, t('shader.fieldValue'), h('select', { value: choices.indexOf(value), onChange: e => setValue(choices[Number(e.target.value)]) },
      h('option', { value: -1 }, t('shader.original')), choices.map((v,i) => h('option', { key: i, value: i }, String(v))))))
}
