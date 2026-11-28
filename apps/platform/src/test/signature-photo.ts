/** A photo-like signature: a dark scribble on slightly grey paper, as a PNG file. */
export async function signaturePhoto(type = 'image/png') {
  const canvas = document.createElement('canvas')
  canvas.width = 600
  canvas.height = 300
  const context = canvas.getContext('2d')
  if (!context) throw new Error('no 2D canvas')
  context.fillStyle = 'gainsboro'
  context.fillRect(0, 0, 600, 300)
  context.strokeStyle = 'midnightblue'
  context.lineWidth = 6
  context.beginPath()
  context.moveTo(80, 200)
  context.bezierCurveTo(160, 40, 220, 260, 300, 140)
  context.bezierCurveTo(360, 60, 420, 240, 520, 120)
  context.stroke()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type))
  if (!blob) throw new Error('no PNG')
  return new File([blob], 'signature.png', { type })
}
