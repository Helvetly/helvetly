import type { CropArea } from '@helvetly/ui/lib/photo'

// The two logos a workspace has. The workspace's own mark is a fixed square PNG that keeps its transparency; the
// document logo is a PNG of the part the person frames in a frame of the PDF logo box's fixed shape
// (DOCUMENT_LOGO_BOX_MM), so the preview is the file is the printed logo. PNG, JPEG, WebP, GIF (its first frame) and SVG can be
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
export const DOCUMENT_LOGO_BOX_MM = { width: 80, height: 16.4 }
/** The frame's one shape: the whole box (4.88 : 1, a 697 × 143 wordmark exactly), so a saved logo fills it. */
export const DOCUMENT_RATIO = DOCUMENT_LOGO_BOX_MM.width / DOCUMENT_LOGO_BOX_MM.height
// A newly rendered document logo is at most 640 px high (3122 px wide, about 990 dpi), and at least the 150 dpi its
// 16.4 mm need (97 px), so its short side is always above the API's 64 px. Older and untouched PNGs may be bigger.
const DOCUMENT_MAX_HEIGHT = 640
const DOCUMENT_MIN_HEIGHT = 108
// The frame's height in picture pixels at which it prints at DOCUMENT_MIN_DPI: zooming in stops there.
const MIN_PRINT_HEIGHT = (DOCUMENT_MIN_DPI * DOCUMENT_LOGO_BOX_MM.height) / 25.4
const MAX_ZOOM = 10
// Zoomed out, the whole picture shrinks to this share of the frame that just holds it, so it can sit anywhere with room.
const MIN_ZOOM = 0.2

type Size = { width: number; height: number }
/**
 * The part of the picture that is printed, in the picture's own pixels, always DOCUMENT_RATIO. It may reach past the
 * picture's edges, which stays transparent: zoomed out, the whole picture fits in it.
 */
export type DocumentCrop = { x: number; y: number; width: number; height: number }

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const ratioOf = ({ width, height }: Size) => width / height
const ofWidth = (width: number) => ({ width, height: width / DOCUMENT_RATIO })

/** "Fit the whole picture": the smallest frame that holds all of it, the picture at its left and middle. */
export function wholeCrop(natural: Size): DocumentCrop {
  const size = ofWidth(Math.max(natural.width, natural.height * DOCUMENT_RATIO))
  return { x: 0, y: (natural.height - size.height) / 2, ...size }
}

/** The frame a pick starts with: the largest one the picture fills, centred, so the logo fills the whole box. */
export function coverCrop(natural: Size): DocumentCrop {
  const size = ofWidth(Math.min(natural.width, natural.height * DOCUMENT_RATIO))
  return { x: (natural.width - size.width) / 2, y: (natural.height - size.height) / 2, ...size }
}

/** The zoom of a frame: 1 shows the whole picture, more shows a smaller part of it larger. */
export const documentZoom = (natural: Size, crop: DocumentCrop) =>
  wholeCrop(natural).width / crop.width

/**
 * The zooms the slider spans: from a fifth of the whole picture (zooming out only adds transparent room, so the
 * resolution only rises) to the 150 dpi floor, at most 10 (no further than the whole picture when even that is below
 * the floor: it is refused on saving).
 */
export function documentZoomRange(natural: Size) {
  const floor = wholeCrop(natural).height / MIN_PRINT_HEIGHT
  return { min: MIN_ZOOM, max: Math.max(1, Math.min(floor, MAX_ZOOM)) }
}

/**
 * The frame a pick starts with: filled by the picture (coverCrop), unless that is below the 150 dpi floor; then as far
 * in as the floor allows, so a small picture can be saved as it opens.
 */
export function startCrop(natural: Size): DocumentCrop {
  const cover = coverCrop(natural)
  const zoom = documentZoom(natural, cover)
  const max = documentZoomRange(natural).max
  return zoom <= max ? cover : zoomCrop(cover, max, natural)
}

// The picture moves freely past the frame's edges on every side (the room is transparent), until only a tenth of the
// smaller of the two still overlaps, so a drag can never lose the picture.
const axis = (at: number, size: number, whole: number) => {
  const keep = Math.min(size, whole) / 10
  return clamp(at, keep - size, whole - keep)
}

/** The frame kept over the picture, per axis: free to reach past its edges, never off it. */
export function placeCrop(crop: DocumentCrop, natural: Size): DocumentCrop {
  return {
    ...crop,
    x: axis(crop.x, crop.width, natural.width),
    y: axis(crop.y, crop.height, natural.height),
  }
}

/** The frame moved by dx, dy picture pixels (dragging the picture moves it the other way). */
export const panCrop = (crop: DocumentCrop, dx: number, dy: number, natural: Size) =>
  placeCrop({ ...crop, x: crop.x + dx, y: crop.y + dy }, natural)

/**
 * The frame at `zoom` (within documentZoomRange), the point at `focus` (shares of the frame, the middle by default:
 * under the pointer for the wheel and a pinch) staying where it is.
 */
export function zoomCrop(
  crop: DocumentCrop,
  zoom: number,
  natural: Size,
  focus = { x: 0.5, y: 0.5 },
): DocumentCrop {
  const range = documentZoomRange(natural)
  const size = ofWidth(wholeCrop(natural).width / clamp(zoom, range.min, range.max))
  const x = crop.x + crop.width * focus.x - size.width * focus.x
  const y = crop.y + crop.height * focus.y - size.height * focus.y
  return placeCrop({ x, y, ...size }, natural)
}

// A pixel: an SVG drawn at VECTOR_SIDE rounds its short side, so its whole picture and its filled frame differ by less.
const near = (a: number, b: number) => Math.abs(a - b) < 1
/** Whether two frames are the same to a pixel. */
export const sameCrop = (a: DocumentCrop, b: DocumentCrop) =>
  near(a.x, b.x) && near(a.y, b.y) && near(a.width, b.width) && near(a.height, b.height)

/** Whether the frame is exactly the picture (a picture already of the box's shape), so it is sent as picked. */
export const isWholePicture = (natural: Size, crop: DocumentCrop) =>
  sameCrop(crop, { x: 0, y: 0, ...natural })

/** The dots per inch the picture's own pixels print at in this frame. */
export const documentDpi = (crop: DocumentCrop) =>
  (crop.height * 25.4) / DOCUMENT_LOGO_BOX_MM.height

/** Whether the frame prints below DOCUMENT_MIN_DPI (a frame zoomed exactly to the floor is not, whatever the rounding). */
export const belowPrintFloor = (crop: DocumentCrop) => documentDpi(crop) < DOCUMENT_MIN_DPI - 1e-6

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

const pngFile = async (canvas: HTMLCanvasElement, name: string) =>
  new File([await encode(canvas, 'image/png')], name.replace(/\.[^./\\]*$/, '') + '.png', {
    type: 'image/png',
  })

/**
 * A WebP, GIF or SVG as a static PNG (transparency kept); PNG and JPEG are returned as they are. A GIF or an animated
 * WebP gives its first frame, as createImageBitmap does for a Blob; an SVG is drawn once as an image (a context in which
 * scripts and external loads are off) at VECTOR_SIDE on its longest side, its own canvas kept whole. `vector` says the
 * picture has no pixels of its own, so no resolution is lacking. The caller has checked the header size against
 * LOGO_MAX_PIXELS.
 */
export async function normalizeLogo(
  file: File,
  format: LogoFormat,
  size: Size,
): Promise<{ file: File; vector: boolean }> {
  if (format === 'png' || format === 'jpeg') return { file, vector: false }
  const vector = format === 'svg'
  const { source, width, height, done } = vector
    ? await drawnSvg(file, size)
    : await decoded(file, format, size)
  try {
    const { canvas, context } = canvasOf(width, height)
    context.drawImage(source, 0, 0, width, height)
    return { file: await pngFile(canvas, file.name), vector }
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
  return { source: image, width, height, done }
}
