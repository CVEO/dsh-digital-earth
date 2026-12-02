import React from 'react'
const h = React.createElement
export function shaderThumbnail(preset) {
  const viewBox = '0 0 96 40'
  const common = { viewBox, preserveAspectRatio: 'none', className: 'thumb-svg', 'aria-hidden': true }
  if (preset === 'height-false-color') {
    return h(
      'svg',
      common,
      h(
        'defs',
        null,
        h(
          'linearGradient',
          { id: 'mv-thumb-ramp', x1: '0', y1: '0', x2: '1', y2: '0' },
          h('stop', { offset: '0', stopColor: '#172466' }),
          h('stop', { offset: '0.28', stopColor: '#157db3' }),
          h('stop', { offset: '0.52', stopColor: '#3dcc99' }),
          h('stop', { offset: '0.78', stopColor: '#fcc951' }),
          h('stop', { offset: '1', stopColor: '#f05c4d' }),
        ),
      ),
      h('rect', { width: '96', height: '40', fill: 'url(#mv-thumb-ramp)', opacity: '0.9' }),
      h('path', { d: 'M0 34 L18 22 L34 28 L52 12 L70 18 L96 6 L96 40 L0 40 Z', fill: 'rgba(8,14,24,.35)' }),
    )
  }
  if (preset === 'clay' || preset === 'hillshade') {
    return h('svg', common, h('rect', { width: 96, height: 40, fill: '#3c4d63' }), h('path', {
      d: 'M0 38L26 14L39 26L61 5L96 38Z', fill: preset === 'clay' ? '#d0d4da' : '#a8adb5' }),
      h('path', { d: 'M61 5L54 36L96 38Z', fill: '#5b6068' }))
  }
  if (preset === 'scan') {
    return h(
      'svg',
      common,
      h('rect', { width: '96', height: '40', fill: '#0b1119' }),
      ...[0, 1, 2, 3, 4].map((index) =>
        h('line', { key: index, x1: '0', y1: 8 + index * 8, x2: '96', y2: 8 + index * 8, stroke: '#243244', strokeWidth: '0.5' }),
      ),
      h(
        'defs',
        null,
        h(
          'linearGradient',
          { id: 'mv-thumb-scan', x1: '0', y1: '0', x2: '1', y2: '0' },
          h('stop', { offset: '0', stopColor: 'rgba(55,230,255,0)' }),
          h('stop', { offset: '0.5', stopColor: 'rgba(55,230,255,.85)' }),
          h('stop', { offset: '1', stopColor: 'rgba(55,230,255,0)' }),
        ),
      ),
      h('rect', { x: '30', y: '14', width: '36', height: '12', fill: 'url(#mv-thumb-scan)' }),
    )
  }
  if (preset === 'water') {
    return h(
      'svg',
      common,
      h(
        'defs',
        null,
        h(
          'linearGradient',
          { id: 'mv-thumb-water', x1: '0', y1: '0', x2: '0', y2: '1' },
          h('stop', { offset: '0', stopColor: '#0b2b52' }),
          h('stop', { offset: '1', stopColor: '#1b6fae' }),
        ),
      ),
      h('rect', { width: '96', height: '40', fill: 'url(#mv-thumb-water)' }),
      ...[0, 1, 2].map((index) =>
        h('path', {
          key: index,
          d: `M0 ${14 + index * 8} Q 12 ${8 + index * 8}, 24 ${14 + index * 8} T 48 ${14 + index * 8} T 72 ${14 + index * 8} T 96 ${14 + index * 8}`,
          fill: 'none',
          stroke: '#9fd7ff',
          strokeWidth: '1.3',
          opacity: 0.5,
        }),
      ),
    )
  }
  return h(
    'svg',
    common,
    h(
      'defs',
      null,
      h(
        'linearGradient',
        { id: 'mv-thumb-depth', x1: '0', y1: '0', x2: '0', y2: '1' },
        h('stop', { offset: '0', stopColor: '#67e8f9' }),
        h('stop', { offset: '0.55', stopColor: '#0e7490' }),
        h('stop', { offset: '1', stopColor: '#0b1e4b' }),
      ),
    ),
    h('rect', { width: '96', height: '40', fill: 'url(#mv-thumb-depth)' }),
    h('line', { x1: '0', y1: '16', x2: '96', y2: '16', stroke: 'rgba(255,255,255,.65)', strokeWidth: '0.8' }),
  )
}

