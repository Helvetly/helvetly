import type { CropArea } from '@helvetly/ui/lib/photo'

// The two logos a workspace has. The workspace's own mark is a fixed square PNG that keeps its transparency; the
// document logo is a PNG of the part the person frames (between 1 : 1 and 75 : 18, so 18 mm high and 18 – 75 mm wide
// in the PDF), with any even margin around the picture trimmed first and the whole picture framed at first, so the
// preview is the file is the printed logo. PNG, JPEG, WebP, GIF (its first frame) and SVG can be
// picked; the last three are first turned into a static PNG here (normalizeLogo), so the editor, the preview and the
// saved file share one frozen picture. The API checks the bytes again (PNG or JPEG, at most 2 MiB, the short
// side at least 64 px and the long side at most 4000 px), so this only makes a pick fit and says why when it cannot.

export const WORKSPACE_LOGO_SIDE = 512
export const LOGO_MIN_SIDE = 64
export const LOGO_MAX_SIDE = 4000
export const LOGO_MAX_BYTES = 2 * 1024 * 1024
/** The most pixels a pick may have before the browser decodes it: a small file can still be a huge picture. */
export const LOGO_MAX_PIXELS = 40_000_000

export type LogoProblem = 'unreadable' | 'too-large' | 'too-small'

/**
 * The smallest crop of the picked picture a workspace mark is made from: the API's own floor. A mark is saved at
 * 512 px, so a smaller source is only upscaled; that is soft, not wrong, and only a tiny crop is refused.
 */
export const WORKSPACE_MIN_CROP = LOGO_MIN_SIDE
/** The least detail the printed document logo may have, at the size it occupies on the paper. */
export const DOCUMENT_MIN_DPI = 150
/** The longest side a picture without a size of its own (SVG) is drawn at. */
export const VECTOR_SIDE = 2048

export type LogoFormat = 'png' | 'jpeg' | 'webp' | 'gif' | 'svg'

// An XML declaration, comments and a DOCTYPE without an internal subset (so no entities) may precede the root.
const SVG_START =
  /^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>[]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>/]/i

/** What the bytes are (never the name or the claimed type), or null when it is none of the pictures a logo can be. */
export async function sniffFormat(file: Blob): Promise<LogoFormat | null> {
  const bytes = new Uint8Array(await file.slice(0, 65_536).arrayBuffer())
  const view = new DataView(bytes.buffer)
  if (bytes.length >= 4 && view.getUint32(0) === 0x89504e47) return 'png'
  if (bytes.length >= 3 && view.getUint16(0) === 0xffd8 && bytes[2] === 0xff) return 'jpeg'
  if (bytes.length >= 6 && view.getUint32(0) === 0x47494638 && view.getUint8(5) === 0x61)
    return 'gif'
  if (bytes.length >= 12 && view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57454250)
    return 'webp'
  const text = new TextDecoder().decode(bytes).replace(/^\uFEFF/, '')
  return SVG_START.test(text) ? 'svg' : null
}

/**
 * The pixel size of a PNG, JPEG, GIF or WebP from its header alone (null for anything else, SVG included), so an
 * enormous picture is refused before it is decoded.
 */
export async function imageSize(file: Blob): Promise<{ width: number; height: number } | null> {
  const head = new DataView(await file.slice(0, 65_536).arrayBuffer())
  if (head.byteLength >= 24 && head.getUint32(0) === 0x89504e47)
    return { width: head.getUint32(16), height: head.getUint32(20) }
  // GIF: the logical screen, which every frame sits in.
  if (head.byteLength >= 10 && head.getUint32(0) === 0x47494638)
    return { width: head.getUint16(6, true), height: head.getUint16(8, true) }
  if (
    head.byteLength >= 30 &&
    head.getUint32(0) === 0x52494646 &&
    head.getUint32(8) === 0x57454250
  ) {
    const chunk = head.getUint32(12)
    const u24 = (at: number) => head.getUint16(at, true) + head.getUint8(at + 2) * 65_536
    if (chunk === 0x56503858) return { width: 1 + u24(24), height: 1 + u24(27) } // VP8X
    if (chunk === 0x56503820)
      return { width: head.getUint16(26, true) & 0x3fff, height: head.getUint16(28, true) & 0x3fff } // VP8
    if (chunk === 0x5650384c) {
      const bits = head.getUint32(21, true) // VP8L
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) }
    }
    return null
  }
  if (head.byteLength < 4 || head.getUint16(0) !== 0xffd8) return null
  for (let at = 2; at + 9 <= head.byteLength;) {
    if (head.getUint8(at) !== 0xff) return null
    const marker = head.getUint8(at + 1)
    // Start of frame (not the DHT, JPG or DAC markers that sit between them).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { height: head.getUint16(at + 5), width: head.getUint16(at + 7) }
    at += 2 + head.getUint16(at + 2)
  }
  return null
}

/** Why a picture of this size cannot be a logo as it is, or null. */
export function sizeProblem(width: number, height: number): LogoProblem | null {
  if (!width || !height) return 'unreadable'
  if (width * height > LOGO_MAX_PIXELS) return 'too-large'
  return null
}

/** The PDFs' logo box in mm (invoicepdf and engagementpdf logoMaxW, logoMaxH): the cropper and previews draw it. */
export const DOCUMENT_LOGO_BOX_MM = { width: 75, height: 18 }
// The narrowest and the widest frame: square (18 × 18 mm) up to the whole box (75 × 18 mm), so every frame prints 18 mm high.
export const DOCUMENT_MIN_RATIO = 1
export const DOCUMENT_MAX_RATIO = DOCUMENT_LOGO_BOX_MM.width / DOCUMENT_LOGO_BOX_MM.height
// A newly rendered document logo is at most 640 px high (2667 px wide at 75 : 18, about 900 dpi), and at least the
// 150 dpi its 18 mm need (107 px), so its short side is always above the API's 64 px. Older and untouched PNGs may be
// bigger (up to LOGO_MAX_SIDE).
const DOCUMENT_MAX_HEIGHT = 640
const DOCUMENT_MIN_HEIGHT = 108
// The smallest frame side, as a share of the stage's longest side: small enough for a wordmark in a screenshot.
const MIN_CROP_SHARE = 0.02
// How far (per channel, of 255) a margin's pixel may be from the corner's colour and still be trimmed.
const TRIM_TOLERANCE = 16

type Size = { width: number; height: number }
/**
 * The part of the picture that is printed, in the picture's own pixels. It may reach past the picture's edges into
 * the stage (documentStage), which stays transparent: a tall or very wide picture is kept whole that way.
 */
export type DocumentCrop = { x: number; y: number; width: number; height: number }
/** Which edges a handle moves: -1 the left or top one, 1 the right or bottom one, 0 neither. */
export type CropHandle = { x: -1 | 0 | 1; y: -1 | 0 | 1 }

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const ratioOf = ({ width, height }: Size) => width / height
const keepRatio = (ratio: number) => clamp(ratio, DOCUMENT_MIN_RATIO, DOCUMENT_MAX_RATIO)

/**
 * "Fit the whole picture": all of it, in a frame of its own shape kept between 1 : 1 and 75 : 18, centred with
 * transparent room where its shape is outside that. This is also the stage the frame moves in.
 */
export function wholeCrop(natural: Size): DocumentCrop {
  const ratio = keepRatio(ratioOf(natural))
  const width = Math.max(natural.width, natural.height * ratio)
  const height = width / ratio
  return { x: (natural.width - width) / 2, y: (natural.height - height) / 2, width, height }
}
export const documentStage = wholeCrop

/** "Fit width": the full 75 × 18 mm box, the largest such part of the picture, centred. */
export function fitWidthCrop(natural: Size): DocumentCrop {
  const width = Math.min(natural.width, natural.height * DOCUMENT_MAX_RATIO)
  const height = width / DOCUMENT_MAX_RATIO
  return { x: (natural.width - width) / 2, y: (natural.height - height) / 2, width, height }
}

const minSide = (stage: Size) => Math.max(stage.width, stage.height) * MIN_CROP_SHARE

/** The frame moved by dx, dy picture pixels, never past the stage. */
export function moveCrop(crop: DocumentCrop, dx: number, dy: number, natural: Size): DocumentCrop {
  const stage = documentStage(natural)
  return {
    ...crop,
    x: clamp(crop.x + dx, stage.x, stage.x + stage.width - crop.width),
    y: clamp(crop.y + dy, stage.y, stage.y + stage.height - crop.height),
  }
}

/**
 * The frame with the edges `handle` names moved by dx, dy picture pixels, inside the stage and its shape kept between
 * 1 : 1 and 75 : 18. On a side handle the side follows the pointer and the other dimension gives way around the
 * middle; on a corner the dimension that went past the shape is cut back at the dragged corner.
 */
export function resizeCrop(
  start: DocumentCrop,
  handle: CropHandle,
  dx: number,
  dy: number,
  natural: Size,
): DocumentCrop {
  const stage = documentStage(natural)
  const min = minSide(stage)
  const [stageRight, stageBottom] = [stage.x + stage.width, stage.y + stage.height]
  let [left, top] = [start.x, start.y]
  let [right, bottom] = [start.x + start.width, start.y + start.height]
  if (handle.x < 0) left = clamp(left + dx, stage.x, right - min)
  if (handle.x > 0) right = clamp(right + dx, left + min, stageRight)
  if (handle.y < 0) top = clamp(top + dy, stage.y, bottom - min)
  if (handle.y > 0) bottom = clamp(bottom + dy, top + min, stageBottom)
  let [width, height] = [right - left, bottom - top]
  const ratio = keepRatio(width / height)
  if (ratio === width / height) return { x: left, y: top, width, height }
  // The stage's own shape is within the range, so a frame of any allowed shape fits in it at some size.
  if (handle.y === 0) {
    height = width / ratio
    if (height > stage.height) {
      height = stage.height
      width = height * ratio
      if (handle.x < 0) left = right - width
    }
    top = clamp(start.y + start.height / 2 - height / 2, stage.y, stageBottom - height)
  } else if (handle.x === 0) {
    width = height * ratio
    if (width > stage.width) {
      width = stage.width
      height = width / ratio
      if (handle.y < 0) top = bottom - height
    }
    left = clamp(start.x + start.width / 2 - width / 2, stage.x, stageRight - width)
  } else if (width / height > ratio) {
    width = height * ratio
    if (handle.x < 0) left = right - width
  } else {
    height = width / ratio
    if (handle.y < 0) top = bottom - height
  }
  return { x: left, y: top, width, height }
}

/** The frame scaled by `factor` around its middle (its shape kept), within the stage. */
export function scaleCrop(crop: DocumentCrop, factor: number, natural: Size): DocumentCrop {
  const stage = documentStage(natural)
  const ratio = ratioOf(crop)
  const height = clamp(
    crop.height * factor,
    minSide(stage),
    Math.min(stage.height, stage.width / ratio),
  )
  const width = height * ratio
  const sized = {
    x: crop.x + (crop.width - width) / 2,
    y: crop.y + (crop.height - height) / 2,
    width,
    height,
  }
  return moveCrop(sized, 0, 0, natural)
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.5
/** Whether two frames are the same to half a pixel. */
export const sameCrop = (a: DocumentCrop, b: DocumentCrop) =>
  near(a.x, b.x) && near(a.y, b.y) && near(a.width, b.width) && near(a.height, b.height)

/** Whether the frame is exactly the picture (so its shape is within range), so it is sent as picked. */
export const isWholePicture = (natural: Size, crop: DocumentCrop) =>
  sameCrop(crop, { x: 0, y: 0, ...natural })

/** The size in mm a frame of this width : height prints at where the text beside it leaves the widest box. */
export function documentPrintSize(ratio: number) {
  const { width, height } = DOCUMENT_LOGO_BOX_MM
  return { width: Math.min(width, height * ratio), height: Math.min(height, width / ratio) }
}

/** The dots per inch the picture's own pixels print at, in this frame at its largest printed size. */
export const documentDpi = (crop: DocumentCrop) =>
  (crop.height * 25.4) / documentPrintSize(ratioOf(crop)).height

/** The field the frame is saved in: its own resolution, 108 – 640 px high. */
export function documentCanvas(crop: DocumentCrop): Size {
  const height = Math.round(clamp(crop.height, DOCUMENT_MIN_HEIGHT, DOCUMENT_MAX_HEIGHT))
  return { width: Math.round(height * ratioOf(crop)), height }
}

/** Whether the part chosen (in the picture's own pixels) is too small for a workspace mark. */
export const workspaceCropTooSmall = (area: CropArea) =>
  Math.min(area.width, area.height) < WORKSPACE_MIN_CROP

const encode = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The logo could not be encoded.'))),
      type,
      quality,
    ),
  )

function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This browser cannot crop the logo.')
  context.imageSmoothingQuality = 'high'
  return { canvas, context }
}

/** The workspace's mark: the cropped square as a 512 × 512 PNG, transparent where the picture is. */
export async function cropWorkspaceLogo(source: CanvasImageSource, area: CropArea) {
  const { canvas, context } = canvasOf(WORKSPACE_LOGO_SIDE, WORKSPACE_LOGO_SIDE)
  context.drawImage(
    source,
    area.x,
    area.y,
    area.width,
    area.height,
    0,
    0,
    WORKSPACE_LOGO_SIDE,
    WORKSPACE_LOGO_SIDE,
  )
  return encode(canvas, 'image/png')
}

/**
 * The document logo: the frame's part of the picture as a PNG, transparent where the picture is (and in any room the
 * frame takes past its edges). The same frame gives the same bytes in one browser. A result over 2 MiB is retried at a
 * smaller field; null when even that does not fit.
 */
export async function renderDocumentLogo(
  source: CanvasImageSource,
  natural: Size,
  crop: DocumentCrop,
  shares: readonly number[] = [1, 0.75, 0.5],
): Promise<Blob | null> {
  const [share, ...smaller] = shares
  if (share === undefined) return null
  const height = Math.round(documentCanvas(crop).height * share)
  if (height < DOCUMENT_MIN_HEIGHT) return null
  const field = { width: Math.round(height * ratioOf(crop)), height }
  const { canvas, context } = canvasOf(field.width, field.height)
  const scale = field.height / crop.height
  context.drawImage(
    source,
    (0 - crop.x) * scale,
    (0 - crop.y) * scale,
    natural.width * scale,
    natural.height * scale,
  )
  const blob = await encode(canvas, 'image/png')
  // One size after another, never several at once: each canvas can be large.
  return blob.size <= LOGO_MAX_BYTES ? blob : renderDocumentLogo(source, natural, crop, smaller)
}

const finitePositive = (w: number, h: number) =>
  Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0

/** The width and height an SVG declares (plain or px numbers, else its viewBox), or null when it has none to trust. */
export function svgSize(text: string): Size | null {
  // Parsed as data only: never inserted into the page, so nothing in it runs or loads.
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
  const root = doc.documentElement
  if (root.localName !== 'svg' || doc.getElementsByTagName('parsererror').length) return null
  const length = (name: string) => {
    const match = /^\s*(\d*\.?\d+(?:e[+-]?\d+)?)\s*(?:px)?\s*$/i.exec(root.getAttribute(name) ?? '')
    return match?.[1] ? Number(match[1]) : 0
  }
  const [width, height] = [length('width'), length('height')]
  if (finitePositive(width, height)) return { width, height }
  const box = (root.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  const [, , w = 0, h = 0] = box
  return box.length === 4 && finitePositive(w, h) ? { width: w, height: h } : null
}

type Box = { x: number; y: number; width: number; height: number }

/**
 * The part of the pixels inside an even margin: the run of rows and columns at the edges that are all the corners'
 * colour (or all transparent, when the corners are), within TRIM_TOLERANCE. The whole picture when its four corners
 * differ or it is nothing but margin.
 */
export function trimBox({
  data,
  width,
  height,
}: Pick<ImageData, 'data' | 'width' | 'height'>): Box {
  const whole = { x: 0, y: 0, width, height }
  const value = (i: number) => data[i] ?? 0
  const [r, g, b, a] = [value(0), value(1), value(2), value(3)]
  const clear = a <= TRIM_TOLERANCE
  const margin = (i: number) =>
    clear
      ? value(i + 3) <= TRIM_TOLERANCE
      : Math.abs(value(i) - r) <= TRIM_TOLERANCE &&
        Math.abs(value(i + 1) - g) <= TRIM_TOLERANCE &&
        Math.abs(value(i + 2) - b) <= TRIM_TOLERANCE &&
        Math.abs(value(i + 3) - a) <= TRIM_TOLERANCE
  const at = (x: number, y: number) => (y * width + x) * 4
  if (![at(width - 1, 0), at(0, height - 1), at(width - 1, height - 1)].every(margin)) return whole
  let [top, bottom, left, right] = [height, -1, width, -1]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (!margin(at(x, y))) {
        top = Math.min(top, y)
        bottom = y
        left = Math.min(left, x)
        right = Math.max(right, x)
      }
  return bottom < 0 ? whole : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }
}

const pngFile = async (canvas: HTMLCanvasElement, name: string) =>
  new File([await encode(canvas, 'image/png')], name.replace(/\.[^./\\]*$/, '') + '.png', {
    type: 'image/png',
  })

/**
 * A WebP, GIF or SVG as a static PNG (transparency kept); PNG and JPEG are returned as they are unless `trim` takes
 * something off them. A GIF or an animated WebP gives its first frame, as createImageBitmap does for a Blob; an SVG is
 * drawn once as an image (a context in which scripts and external loads are off) at VECTOR_SIDE on its longest side.
 * `trim` (the document logo) cuts an even margin off (trimBox); an SVG's mark is drawn again at VECTOR_SIDE then.
 * `vector` says the picture has no pixels of its own, so no resolution is lacking. The caller has checked the header
 * size against LOGO_MAX_PIXELS.
 */
export async function normalizeLogo(
  file: File,
  format: LogoFormat,
  size: Size,
  trim = false,
): Promise<{ file: File; vector: boolean }> {
  const asPicked = format === 'png' || format === 'jpeg'
  if (asPicked && !trim) return { file, vector: false }
  const vector = format === 'svg'
  const { source, width, height, done } = vector
    ? await drawnSvg(file, size)
    : await decoded(file, format, size)
  try {
    const { canvas, context } = canvasOf(width, height)
    context.drawImage(source, 0, 0, width, height)
    const box = trim
      ? trimBox(context.getImageData(0, 0, width, height))
      : { x: 0, y: 0, width, height }
    if (box.width === width && box.height === height) {
      return { file: asPicked ? file : await pngFile(canvas, file.name), vector }
    }
    // shortcut: an SVG's mark is redrawn at most 4 × larger, enough unless its margin is over three quarters of it.
    const scale = vector ? Math.min(VECTOR_SIDE / Math.max(box.width, box.height), 4) : 1
    const cut = canvasOf(Math.round(box.width * scale), Math.round(box.height * scale))
    cut.context.drawImage(source, -box.x * scale, -box.y * scale, width * scale, height * scale)
    return { file: await pngFile(cut.canvas, file.name), vector }
  } finally {
    done()
  }
}

/** A raster pick decoded (its first frame), once the decoder agrees with the header size the pick was admitted by. */
async function decoded(file: File, format: LogoFormat, size: Size) {
  const bitmap = await createImageBitmap(file)
  const { width, height } = bitmap
  // A JPEG turned by its EXIF orientation decodes with its sides swapped.
  const turned = format === 'jpeg' && width === size.height && height === size.width
  if (sizeProblem(width, height) || (!turned && (width !== size.width || height !== size.height))) {
    bitmap.close()
    throw new Error('The logo is not the size its header says.')
  }
  return { source: bitmap, width, height, done: () => bitmap.close() }
}

/** An SVG as an image VECTOR_SIDE on its longest side. */
async function drawnSvg(file: File, size: Size) {
  const scale = VECTOR_SIDE / Math.max(size.width, size.height)
  const width = Math.max(1, Math.round(size.width * scale))
  const height = Math.max(1, Math.round(size.height * scale))
  const url = URL.createObjectURL(new Blob([file], { type: 'image/svg+xml' }))
  const done = () => URL.revokeObjectURL(url)
  const image = new Image(width, height)
  image.src = url
  try {
    await image.decode()
  } catch (failure) {
    done()
    throw failure
  }
  // The URL lives until the drawing is done: a trimmed mark is drawn again at another size.
  return { source: image, width, height, done }
}
