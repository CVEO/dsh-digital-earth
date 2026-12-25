const svgUri = svg => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`

const escapeXml = text => String(text ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;')

export const GROUP_GLYPHS = {
  industrial: '<path d="M16 37V25l8 5v-5l8 5V19h6v18z"/>',
  waste: '<path d="M28 16c-5 6.5-8 10.2-8 14a8 8 0 0 0 16 0c0-3.8-3-7.5-8-14z"/><path d="M24.5 31.5a3.5 3.5 0 0 0 3.5 3.5"/>',
  outfall: '<path d="M16 23h13v10H16z"/><path d="M29 28h10"/><path d="M35 24l4 4-4 4"/>',
  farm: '<path d="M16 28c4-6 11-7 17-2l5-3v10l-5-3c-6 5-13 4-17-2z"/><circle cx="22.5" cy="27.5" r="1.3" fill="#fff" stroke="none"/>',
  water: '<path d="M15 24c2.5-2.5 5-2.5 7.5 0s5 2.5 7.5 0 5-2.5 7.5 0 3.5 1.8 3.5 1.8"/><path d="M15 32c2.5-2.5 5-2.5 7.5 0s5 2.5 7.5 0 5-2.5 7.5 0 3.5 1.8 3.5 1.8"/>',
  transport: '<path d="M15 33h26"/><path d="M18 33a10 10 0 0 1 20 0"/><path d="M18 25h20"/>',
  built: '<path d="M19 37V19h18v18"/><path d="M25 37v-5h6v5"/><path d="M24 24h2m4 0h2m-8 4h2m4 0h2"/>',
  company: '<path d="M18 37V21h11v16m0-11h9v11"/><path d="M22 25h3m-3 4h3m7 0h3"/>',
  context: '<circle cx="28" cy="28" r="7"/><circle cx="28" cy="28" r="2.2" fill="#fff" stroke="none"/>',
}

export function nearbyBadgeUri(group, color, size, isBadge) {
  if (!isBadge) {
    const dim = Math.max(20, size * 2)
    const c = dim / 2
    const r = Math.max(6, c - 4)
    return svgUri(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${dim}" height="${dim}" viewBox="0 0 ${dim} ${dim}">` +
      `<circle cx="${c}" cy="${c + 1}" r="${r + 2}" fill="#0f172a" fill-opacity="0.32"/>` +
      `<circle cx="${c}" cy="${c}" r="${r}" fill="${color}" stroke="#ffffff" stroke-width="3"/>` +
      '</svg>',
    )
  }
  const glyph = GROUP_GLYPHS[group] ?? GROUP_GLYPHS.context
  return svgUri(
    '<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 56 56">' +
    '<circle cx="28" cy="29.5" r="22.5" fill="#0f172a" fill-opacity="0.34"/>' +
    `<circle cx="28" cy="28" r="21" fill="${color}" stroke="#ffffff" stroke-width="3.6"/>` +
    '<path d="M14 21a16 16 0 0 1 28 0" fill="none" stroke="#ffffff" stroke-opacity="0.22" stroke-width="2.2" stroke-linecap="round"/>' +
    `<g fill="none" stroke="#ffffff" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round">${glyph}</g>` +
    '</svg>',
  )
}

export function anchorReticleUri(isReference = false) {
  const coreOpacity = isReference ? '0.88' : '1'
  return svgUri(
    '<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 72 72">' +
    '<circle cx="36" cy="36" r="30" fill="#e11d48" fill-opacity="0.18"/>' +
    '<circle cx="36" cy="36" r="20" fill="#0f172a" fill-opacity="0.28" stroke="#ffffff" stroke-width="2.6" stroke-opacity="0.92"/>' +
    '<path d="M36 9v7m0 40v7M9 36h7m40 0h7" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-opacity="0.88"/>' +
    `<circle cx="36" cy="36" r="9.5" fill="#e11d48" fill-opacity="${coreOpacity}" stroke="#ffffff" stroke-width="3"/>` +
    '</svg>',
  )
}

function estimateTextWidth(text) {
  let width = 0
  for (const ch of String(text ?? '')) {
    width += ch.codePointAt(0) > 0x2e80 ? 12.6 : 7.3
  }
  return Math.max(44, Math.min(280, Math.ceil(width)))
}

export function glassLabelPillUri(text, accentColor = '#38bdf8') {
  const safe = String(text ?? '').trim().slice(0, 28)
  const textW = estimateTextWidth(safe)
  const w = textW + 34
  const h = 30
  const totalH = h + 8
  const cx = Math.round(w / 2)
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 2}" height="${totalH * 2}" viewBox="0 0 ${w} ${totalH}">` +
    `<rect x="1" y="2" width="${w - 2}" height="${h - 2}" rx="8" fill="#020617" fill-opacity="0.32"/>` +
    `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="8" fill="#0f172a" fill-opacity="0.88" stroke="#ffffff" stroke-opacity="0.24" stroke-width="1"/>` +
    `<path d="M${cx - 5} ${h - 1}L${cx} ${h + 5}L${cx + 5} ${h - 1}Z" fill="#0f172a" fill-opacity="0.9"/>` +
    `<circle cx="12" cy="${Math.round(h / 2)}" r="3.6" fill="${accentColor}"/>` +
    `<text x="21" y="${Math.round(h / 2) + 4}" fill="#f8fafc" font-family="system-ui,-apple-system,'PingFang SC','Microsoft YaHei',sans-serif" font-size="12" font-weight="600">${escapeXml(safe)}</text>` +
    '</svg>'
  return { uri: svgUri(svg), width: w, height: totalH }
}

/** Catmull-Rom spline smoothing so sparse river reference vertices render as an organic curve. */
export function smoothPolylineCoords(pairs, subdivisions = 5) {
  if (!Array.isArray(pairs) || pairs.length < 3) return pairs ?? []
  const out = []
  const last = pairs.length - 1
  for (let i = 0; i < last; i += 1) {
    const p0 = pairs[Math.max(0, i - 1)]
    const p1 = pairs[i]
    const p2 = pairs[i + 1]
    const p3 = pairs[Math.min(last, i + 2)]
    for (let step = 0; step < subdivisions; step += 1) {
      const t = step / subdivisions
      const t2 = t * t
      const t3 = t2 * t
      const lon = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3)
      const lat = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
      out.push([lon, lat])
    }
  }
  out.push(pairs[last])
  return out
}
