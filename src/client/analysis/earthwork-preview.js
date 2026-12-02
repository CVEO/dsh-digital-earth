export const EARTHWORK_COLORS = { cut: '#de7742', fill: '#309bd1', level: '#88b78f', missing: '#71747e' }

function clip(vertices, side) {
  const output = []
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i], b = vertices[(i+1) % vertices.length]
    if (a.delta * side >= 0) output.push(a)
    if (a.delta * b.delta < 0) {
      const f = a.delta / (a.delta-b.delta)
      output.push({ x: a.x + f*(b.x-a.x), y: a.y + f*(b.y-a.y), delta: 0 })
    }
  }
  return output
}

// The same TIN supplies the quantities and the preview. Split crossing faces
// exactly on the design plane, and keep unsampled triangles visibly distinct.
export function earthworkZones(mesh, heights, design, draw) {
  for (const ids of mesh.faces) {
    const vertices = ids.map(i => ({ ...mesh.points[i], delta: heights[i] - design }))
    if (ids.some(i => !Number.isFinite(heights[i]))) draw('missing', vertices)
    else if (design === undefined || vertices.every(p => p.delta === 0)) draw('level', vertices)
    else if (vertices.every(p => p.delta >= 0)) draw('cut', vertices)
    else if (vertices.every(p => p.delta <= 0)) draw('fill', vertices)
    else {
      draw('cut', clip(vertices, 1))
      draw('fill', clip(vertices, -1))
    }
  }
}

export function earthworkPreview(C, mesh, heights, design) {
  if (typeof document === 'undefined') return null
  const rectangle = C.Rectangle.fromCartographicArray(mesh.cartos)
  const canvas = document.createElement('canvas')
  canvas.width = 768
  canvas.height = 768
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const points = mesh.cartos.map(p => {
    const dx = C.Math.zeroToTwoPi(p.longitude - rectangle.west)
    return { x: dx / rectangle.width * canvas.width, y: (rectangle.north-p.latitude)/rectangle.height * canvas.height }
  })
  earthworkZones({ points, faces: mesh.faces }, heights, design, (zone, vertices) => {
    ctx.fillStyle = EARTHWORK_COLORS[zone]
    ctx.beginPath()
    ctx.moveTo(vertices[0].x, vertices[0].y)
    for (const vertex of vertices.slice(1)) ctx.lineTo(vertex.x, vertex.y)
    ctx.closePath()
    ctx.fill()
  })
  return { coordinates: rectangle, material: new C.ImageMaterialProperty({ image: canvas, transparent: true, color: C.Color.WHITE.withAlpha(0.65) }),
    classificationType: C.ClassificationType.TERRAIN }
}
