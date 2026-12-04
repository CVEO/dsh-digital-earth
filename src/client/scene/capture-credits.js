// Cesium exposes frame credits via CreditDisplay but has no public enumeration
// API. Keep access to its version-specific frame buckets confined here.
export function paintFrameCredits(viewer, context, width, height) {
  const display = viewer?.creditDisplay ?? viewer?.cesiumWidget?.creditDisplay ?? viewer?.scene?.frameState?.creditDisplay
  const frame = display?._currentFrameCredits
  if (!frame) return false
  const names = new Set()
  const logos = new Map()
  const staticCredits = new Set([display._currentCesiumCredit, ...(display._staticCredits ?? [])])
  const credits = new Map([...staticCredits].map(credit => [credit, false]))
  let hasFrameSource = false
  for (const bucket of [frame.screenCredits, frame.lightboxCredits]) {
    for (const row of bucket?.values ?? []) credits.set(row.credit, row.count !== Number.MAX_VALUE && !staticCredits.has(row.credit))
  }
  for (const [credit, fromFrame] of credits) {
    const el = credit?.element
    if (!el) continue
    const images = [...el.querySelectorAll('img')]
    for (const img of images) {
      if (img.complete && img.naturalWidth && img.naturalHeight && (img.crossOrigin || new URL(img.src, document.baseURI).origin === location.origin || img.src.startsWith('data:'))) logos.set(img.currentSrc || img.src, img)
    }
    if (fromFrame && el.textContent.trim().replace(/(?:©|copyright|google(?: maps)?|20\d{2}|[\s.,·-])/gi, '')) hasFrameSource = true
    const labels = [el.textContent, ...images.map(img => img.alt || img.title)]
    const text = labels.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
    if (text) names.add(text)
  }
  if (!names.size && !logos.size) return false
  context.save()
  context.font = '12px sans-serif'
  const lines = ['']
  for (const word of [...names].join(' · ').split(' ')) {
    const i = lines.length - 1
    const next = lines[i] ? lines[i] + ' ' + word : word
    if (lines[i] && context.measureText(next).width > width - 12) lines.push(word)
    else lines[i] = next
  }
  const top = height - lines.length * 15 - 4
  context.fillStyle = 'rgba(0,0,0,.8)'
  context.fillRect(0, top, width, height - top)
  context.fillStyle = 'white'
  context.textBaseline = 'top'
  lines.forEach((line, i) => context.fillText(line, 6, top + 2 + i * 15, width - 12))
  let y = top
  let googleLogo = false
  for (const img of logos.values()) {
    const google = /google/i.test([img.alt, img.title, img.src].join(' '))
    const padding = google ? 10 : 4
    const scale = Math.min((google ? 18 : 24) / img.naturalHeight, (width - 2 * padding) / img.naturalWidth)
    const w = img.naturalWidth * scale, h = img.naturalHeight * scale
    y -= h + 2 * padding
    context.fillRect(0, y, w + 2 * padding, h + 2 * padding)
    context.drawImage(img, padding, y + padding, w, h)
    if (google) googleLogo = true
  }
  context.restore()
  return googleLogo && hasFrameSource
}
