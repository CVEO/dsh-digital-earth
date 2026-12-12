// Draw a Cesium imagery tile north-up at native resolution. The bundled
// ImageryProvider.loadImage requests flipY for GPU-bound ImageBitmaps only.
export function drawRasterTile(context, image, left, top) {
  if (typeof ImageBitmap === 'undefined' || !(image instanceof ImageBitmap)) {
    context.drawImage(image, left, top)
    return
  }
  context.save()
  try {
    context.translate(left, top + image.height)
    context.scale(1, -1)
    context.drawImage(image, 0, 0)
  } finally {
    context.restore()
  }
}
