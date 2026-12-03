import {
  belowPrintFloor,
  coverCrop,
  documentCanvas,
  documentDpi,
  documentZoom,
  documentZoomRange,
  DOCUMENT_LOGO_BOX_MM,
  DOCUMENT_RATIO,
  imageSize,
  isWholePicture,
  normalizeLogo,
  panCrop,
  placeCrop,
  renderDocumentLogo,
  sameCrop,
  sizeProblem,
  sniffFormat,
  startCrop,
  svgSize,
  wholeCrop,
  workspaceCropTooSmall,
  zoomCrop,
} from './logo-crop'

const png = (width: number, height: number) => {
  const bytes = new Uint8Array(24)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x89504e47)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return new Blob([bytes], { type: 'image/png' })
}

/** SOI, an APP0 segment, then a baseline start-of-frame. */
const jpeg = (width: number, height: number) => {
  const bytes = new Uint8Array(2 + 18 + 11)
  const view = new DataView(bytes.buffer)
  view.setUint16(0, 0xffd8)
  view.setUint16(2, 0xffe0)
  view.setUint16(4, 16)
  view.setUint16(20, 0xffc0)
  view.setUint16(22, 11)
  view.setUint16(25, height)
  view.setUint16(27, width)
  return new Blob([bytes], { type: 'image/jpeg' })
}

test('reads the size of a PNG or JPEG from its header, and nothing else', async () => {
  expect(await imageSize(png(4000, 1500))).toEqual({ width: 4000, height: 1500 })
  expect(await imageSize(jpeg(800, 300))).toEqual({ width: 800, height: 300 })
  expect(await imageSize(new Blob(['<svg/>']))).toBeNull()
  expect(await imageSize(new Blob([]))).toBeNull()
})

test.each([
  [0, 100, 'unreadable'],
  [100, 100, null],
  [7000, 5000, null],
  [9000, 9000, 'too-large'],
] as const)('a %i × %i picture: %s', (width, height, problem) =>
  expect(sizeProblem(width, height)).toBe(problem),
)

const ratio = (crop: { width: number; height: number }) => crop.width / crop.height
/** The box's shape: 80 × 16.4 mm. */
const R = DOCUMENT_RATIO

test('the box is the shape of the reference 697 × 143 wordmark, to half a pixel at 2048 px', () => {
  expect(DOCUMENT_LOGO_BOX_MM).toEqual({ width: 80, height: 16.4 })
  expect(Math.abs(2048 / R - 2048 / (697 / 143))).toBeLessThan(0.5)
})

test.each([
  [
    'already the box’s shape, as it is',
    { width: 800, height: 164 },
    { x: 0, y: 0, width: 800, height: 164 },
  ],
  [
    'a square, at the left with room on its right',
    { width: 500, height: 500 },
    { x: 0, y: 0, width: 500 * R, height: 500 },
  ],
  [
    'wider than the box, with room above and below',
    { width: 2000, height: 100 },
    { x: 0, y: 50 - 1000 / R, width: 2000, height: 2000 / R },
  ],
] as const)('the whole picture, %s, always the box’s shape', (_, natural, crop) => {
  const whole = wholeCrop(natural)
  expect(sameCrop(whole, crop)).toBe(true)
  expect(ratio(whole)).toBeCloseTo(R, 10)
  expect(documentZoom(natural, whole)).toBe(1)
})

test.each([
  [
    'a wide picture keeps its height and loses its sides',
    { width: 2000, height: 100 },
    { x: 1000 - 50 * R, y: 0, width: 100 * R, height: 100 },
  ],
  [
    'a screenshot keeps its width, a strip from the middle',
    { width: 1600, height: 1000 },
    { x: 0, y: 500 - 800 / R, width: 1600, height: 1600 / R },
  ],
] as const)('the starting frame is filled by the picture: %s', (_, natural, crop) => {
  const filled = coverCrop(natural)
  expect(sameCrop(filled, crop)).toBe(true)
  expect(ratio(filled)).toBeCloseTo(R, 10)
  // Inside the picture, so the saved logo has no empty room and fills the whole box.
  expect(placeCrop(filled, natural)).toEqual(filled)
})

describe('zooming and dragging', () => {
  const natural = { width: 1600, height: 1000 }
  // 150 dpi over 16.4 mm needs 96.85 px of the frame's height.
  const floor = (150 * 16.4) / 25.4

  test('the zoom spans a fifth of the whole picture to the 150 dpi floor, at most 10, at least the filled frame', () => {
    expect(documentZoomRange(natural).max).toBe(10)
    expect(documentZoomRange({ width: 800, height: 500 }).max).toBeCloseTo(500 / floor, 6)
    // Below the floor even whole: nothing to zoom, and saving refuses it.
    expect(documentZoomRange({ width: 200, height: 80 }).max).toBe(1)
  })

  test('a pick opens filled by the picture, or a small one zoomed in only as far as 150 dpi allows', () => {
    expect(startCrop(natural)).toEqual(coverCrop(natural))
    const square = { width: 300, height: 300 }
    const start = startCrop(square)
    expect(start.height).toBeCloseTo(floor, 6)
    expect(start.y + start.height / 2).toBeCloseTo(150, 6)
    expect(belowPrintFloor(start)).toBe(false)
    expect(belowPrintFloor({ ...start, height: floor - 0.01 })).toBe(true)
    // Below the floor even whole: it opens whole, around the middle.
    expect(startCrop({ width: 200, height: 80 }).width).toBeCloseTo(80 * R, 6)
  })

  test('zooming in keeps the middle and the shape, never past the range', () => {
    const start = coverCrop(natural)
    const zoomed = zoomCrop(start, 4, natural)
    expect(ratio(zoomed)).toBeCloseTo(R, 10)
    // The whole frame is 1000 × R px wide.
    expect(zoomed.width).toBeCloseTo((1000 * R) / 4, 6)
    expect(zoomed.x + zoomed.width / 2).toBeCloseTo(800, 6)
    expect(zoomed.y + zoomed.height / 2).toBeCloseTo(500, 6)
    expect(zoomCrop(start, 99, natural).width).toBeCloseTo((1000 * R) / 10, 6)
    // At zoom 1 the whole picture shows, still around the middle; "Fit the whole picture" puts it left.
    const out = zoomCrop(start, 1, natural)
    expect(out.width).toBeCloseTo(wholeCrop(natural).width, 6)
    expect(out.x + out.width / 2).toBeCloseTo(800, 6)
  })

  test('zooming around a point keeps that point where it is', () => {
    const start = { x: 200, y: 400, width: 1200, height: 1200 / R }
    const zoomed = zoomCrop(start, documentZoom(natural, start) * 2, natural, { x: 0, y: 0 })
    expect(zoomed).toMatchObject({ x: 200, y: 400 })
    expect(zoomed.width).toBeCloseTo(600, 6)
  })

  test('the picture moves freely past every edge of the frame, until a tenth still overlaps', () => {
    // A frame lower than the picture and narrower: it used to be held inside the picture on both axes.
    const start = { x: 400, y: 400, width: 800, height: 164 }
    expect(panCrop(start, 100, -50, natural)).toEqual({ ...start, x: 500, y: 350 })
    // Past the picture's left and top, and its right and bottom: the room there is transparent.
    expect(panCrop(start, -500, -450, natural)).toEqual({ ...start, x: -100, y: -50 })
    expect(panCrop(start, 500, 500, natural)).toEqual({ ...start, x: 900, y: 900 })
    // Never off it: a tenth of the smaller of frame and picture stays over the other.
    expect(panCrop(start, -9999, 9999, natural)).toEqual({ ...start, x: 80 - 800, y: 1000 - 16.4 })
    expect(panCrop(start, 9999, -9999, natural)).toEqual({ ...start, x: 1600 - 80, y: 16.4 - 164 })
  })

  test('a picture that touches the frame (fitted whole, or filling it) still moves every way', () => {
    for (const picture of [{ width: 500, height: 500 }, { width: 2000, height: 410 }, natural]) {
      for (const crop of [wholeCrop(picture), coverCrop(picture)]) {
        for (const [dx, dy] of [
          [-10, 0],
          [10, 0],
          [0, -10],
          [0, 10],
        ] as const) {
          const moved = panCrop(crop, dx, dy, picture)
          expect(moved.x - crop.x).toBeCloseTo(dx, 6)
          expect(moved.y - crop.y).toBeCloseTo(dy, 6)
        }
      }
    }
  })

  test('zooming out shrinks the picture below the frame that holds it, down to a fifth, room on every side', () => {
    const whole = wholeCrop(natural)
    expect(documentZoomRange(natural).min).toBe(0.2)
    const out = zoomCrop(whole, 0.5, natural)
    expect(out.width).toBeCloseTo(whole.width * 2, 6)
    expect(out.height).toBeCloseTo(natural.height * 2, 6)
    // Around the middle: the picture sits in the frame with transparent room above, below and to each side.
    expect(out.x).toBeLessThan(0)
    expect(out.y).toBeLessThan(0)
    expect(out.x + out.width).toBeGreaterThan(natural.width)
    expect(out.y + out.height).toBeGreaterThan(natural.height)
    expect(zoomCrop(whole, 0.01, natural).width).toBeCloseTo(whole.width * 5, 6)
    // Zoomed out, the resolution only rises.
    expect(belowPrintFloor(out)).toBe(false)
  })
})

test('only a picture of the box’s shape framed exactly is sent as it was picked', () => {
  expect(isWholePicture({ width: 800, height: 164 }, coverCrop({ width: 800, height: 164 }))).toBe(
    true,
  )
  // The reference wordmark as its SVG is drawn: 2048 × 420.
  expect(
    isWholePicture({ width: 2048, height: 420 }, coverCrop({ width: 2048, height: 420 })),
  ).toBe(true)
  expect(isWholePicture({ width: 500, height: 500 }, wholeCrop({ width: 500, height: 500 }))).toBe(
    false,
  )
  expect(
    isWholePicture({ width: 1000, height: 400 }, coverCrop({ width: 1000, height: 400 })),
  ).toBe(false)
})

test("the field holds the frame at its resolution, 108 – 640 px high, within the API's 64 – 4000 px", () => {
  expect(documentCanvas({ x: 0, y: 0, width: 800, height: 164 })).toEqual({
    width: 800,
    height: 164,
  })
  expect(documentCanvas({ x: 0, y: 0, width: 8000 * R, height: 8000 })).toEqual({
    width: Math.round(640 * R),
    height: 640,
  })
  expect(documentCanvas({ x: 0, y: 0, width: 20 * R, height: 20 })).toEqual({
    width: Math.round(108 * R),
    height: 108,
  })
})

describe('renderDocumentLogo', () => {
  const draws: number[][] = []
  const fills = vi.fn<() => void>()
  let sizes: number[] = []

  beforeEach(() => {
    draws.length = 0
    sizes = []
    fills.mockClear()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return {
        drawImage: (_: unknown, ...at: number[]) => draws.push([this.width, this.height, ...at]),
        fillRect: fills,
      } as unknown as CanvasRenderingContext2D
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
      this: HTMLCanvasElement,
      done,
      type,
    ) {
      done(new Blob([new Uint8Array(sizes.shift() ?? 10)], { type }))
    })
  })
  afterEach(() => vi.restoreAllMocks())

  test('a frame past the picture on every side draws it inside, the room around left transparent', async () => {
    // Zoomed out to a half around the middle of a 1600 × 1000 picture: the frame reaches past all four edges.
    const natural = { width: 1600, height: 1000 }
    const crop = zoomCrop(wholeCrop(natural), 0.5, natural)
    await renderDocumentLogo({} as CanvasImageSource, natural, crop)
    const [[width = 0, height = 0, x = 0, y = 0, w = 0, h = 0]] = draws as [number[]]
    expect(height).toBe(640)
    // Smaller than the canvas, and with room on each side of it.
    expect(x).toBeGreaterThan(0)
    expect(y).toBeGreaterThan(0)
    expect(x + w).toBeLessThan(width)
    expect(y + h).toBeLessThan(height)
    expect(w / h).toBeCloseTo(1.6, 2)
    expect(fills).not.toHaveBeenCalled()
  })

  test('draws the whole picture, uniformly, on an unfilled canvas of the nearest shape and encodes PNG', async () => {
    const blob = await renderDocumentLogo(
      {} as CanvasImageSource,
      { width: 300, height: 400 },
      wholeCrop({ width: 300, height: 400 }),
    )
    expect(blob?.type).toBe('image/png')
    // 400 high at the box's shape, the 300 × 400 picture at its left at its own size; no white fill, so transparency stays.
    expect(draws).toEqual([[Math.round(400 * R), 400, 0, 0, 300, 400]])
    expect(fills).not.toHaveBeenCalled()
  })

  test('the same framing gives the same canvas and placement every time', async () => {
    const crop = { x: 100, y: 20, width: 300, height: 150 }
    await renderDocumentLogo({} as CanvasImageSource, { width: 640, height: 300 }, crop)
    await renderDocumentLogo({} as CanvasImageSource, { width: 640, height: 300 }, crop)
    expect(draws[0]).toEqual(draws[1])
  })

  test('a wordmark cut out of a larger picture is drawn shifted and unscaled, at 75 : 18', async () => {
    const crop = { x: 200, y: 300, width: 750, height: 180 }
    await renderDocumentLogo({} as CanvasImageSource, { width: 1600, height: 1000 }, crop)
    expect(draws).toEqual([[750, 180, -200, -300, 1600, 1000]])
  })

  test('an oversize result is retried on a smaller field, and gives up with null', async () => {
    const whole = wholeCrop({ width: 1000, height: 400 })
    const big = 3 * 1024 * 1024
    sizes = [big, 10]
    await renderDocumentLogo({} as CanvasImageSource, { width: 1000, height: 400 }, whole)
    expect(draws.map(([width, height]) => [width, height])).toEqual([
      [Math.round(400 * R), 400],
      [Math.round(300 * R), 300],
    ])
    draws.length = 0
    sizes = [big, big, big]
    expect(
      await renderDocumentLogo({} as CanvasImageSource, { width: 1000, height: 400 }, whole),
    ).toBeNull()
    expect(draws).toHaveLength(3)
  })
})

const bytes = (values: number[], length = 64) => {
  const data = new Uint8Array(length)
  data.set(values)
  return new Blob([data])
}
const ascii = (text: string) => [...text].map((letter) => letter.charCodeAt(0))

const gif = (width: number, height: number) =>
  bytes([...ascii('GIF89a'), width & 255, width >> 8, height & 255, height >> 8])

/** RIFF, size, WEBP, then the chunk named `chunk` with its payload from byte 20. */
const webp = (chunk: string, payload: number[]) =>
  bytes([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'), ...ascii(chunk), 0, 0, 0, 0, ...payload])

describe('what the bytes are', () => {
  test.each([
    ['png', png(10, 10)],
    ['jpeg', jpeg(10, 10)],
    ['gif', gif(10, 10)],
    ['webp', webp('VP8X', [])],
    ['svg', new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'])],
    [
      'svg',
      new Blob(['\uFEFF<?xml version="1.0"?>\n<!-- c -->\n<!DOCTYPE svg>\n<svg width="1"/>']),
    ],
    [null, new Blob(['<html><svg/></html>'])],
    [null, new Blob(['<!DOCTYPE svg [<!ENTITY a "b">]><svg/>'])],
    [null, new Blob(['RIFF....AVI '])],
    [null, new Blob([])],
  ] as const)('%s', async (format, blob) => expect(await sniffFormat(blob)).toBe(format))

  test('a name or type cannot make a picture of something else', async () => {
    expect(await sniffFormat(new File(['hello'], 'logo.png', { type: 'image/png' }))).toBeNull()
    expect(await sniffFormat(new File([png(5, 5)], 'logo.svg', { type: 'image/svg+xml' }))).toBe(
      'png',
    )
  })
})

test('reads the size of a GIF screen and of each kind of WebP from the header', async () => {
  expect(await imageSize(gif(300, 120))).toEqual({ width: 300, height: 120 })
  // VP8X: 24-bit canvas width − 1 and height − 1 from byte 24.
  const x = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  const vp8x = [...x.slice(0, 4), 0x2b, 0x01, 0, 0x63, 0, 0]
  expect(await imageSize(webp('VP8X', vp8x))).toEqual({ width: 300, height: 100 })
  // VP8 lossy: 14-bit sizes from byte 26, after the start code.
  const vp8 = [0, 0, 0, 0x9d, 0x01, 0x2a, 0x2c, 0x01, 0x64, 0]
  expect(await imageSize(webp('VP8 ', vp8))).toEqual({ width: 300, height: 100 })
  // VP8L lossless: signature, then 14 + 14 bits (each minus one).
  const bits = (299 | (99 << 14)) >>> 0
  const vp8l = [0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >> 24) & 255]
  expect(await imageSize(webp('VP8L', vp8l))).toEqual({ width: 300, height: 100 })
  expect(await imageSize(webp('ALPH', []))).toBeNull()
})

describe('svgSize', () => {
  test.each([
    [
      '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"/>',
      { width: 120, height: 40 },
    ],
    [
      '<svg xmlns="http://www.w3.org/2000/svg" width="12.5px" height="5"/>',
      { width: 12.5, height: 5 },
    ],
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"/>',
      { width: 300, height: 100 },
    ],
    // Relative lengths say nothing: the viewBox does.
    [
      '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0,0 20 10"/>',
      { width: 20, height: 10 },
    ],
    ['<svg xmlns="http://www.w3.org/2000/svg" width="0" height="10"/>', null],
    ['<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%"/>', null],
    ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 -4 10"/>', null],
    ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1e999 10"/>', null],
    ['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><g></svg>', null],
    ['<svg width="10" height="10" onload="alert(1)"', null],
    ['<html xmlns="http://www.w3.org/1999/xhtml"/>', null],
  ] as const)('%s', (text, size) => expect(svgSize(text)).toEqual(size))

  test('parsing it runs nothing and fetches nothing', () => {
    const fetched = vi.spyOn(globalThis, 'fetch')
    Object.assign(globalThis, { svgRan: false })
    const text =
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10" height="10" onload="globalThis.svgRan = true"><script>globalThis.svgRan = true</script><image xlink:href="https://example.com/x.png"/><foreignObject><iframe src="https://example.com"/></foreignObject></svg>'
    expect(svgSize(text)).toEqual({ width: 10, height: 10 })
    expect(Reflect.get(globalThis, 'svgRan')).toBe(false)
    expect(fetched).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })
})

test('a document logo needs 150 dpi at the 16.4 mm it is printed high', () => {
  // 16.4 mm need 96.85 px of the frame's height.
  expect(documentDpi({ x: 0, y: 0, width: 97 * R, height: 97 })).toBeGreaterThanOrEqual(150)
  expect(documentDpi({ x: 0, y: 0, width: 96 * R, height: 96 })).toBeLessThan(150)
  expect(documentDpi({ x: 0, y: 0, width: 2048, height: 420 })).toBeCloseTo(650.5, 1)
})

describe('normalizeLogo', () => {
  test('hands a PNG or JPEG back as it is', async () => {
    const file = new File([png(10, 10)], 'a.png', { type: 'image/png' })
    expect(await normalizeLogo(file, 'png', { width: 10, height: 10 })).toEqual({
      file,
      vector: false,
    })
  })

  test.each([
    ['oversized', { width: 8000, height: 6000 }, { width: 8000, height: 6000 }],
    ['empty', { width: 0, height: 0 }, { width: 0, height: 0 }],
    ['not the size the header said', { width: 31, height: 12 }, { width: 30, height: 12 }],
  ])(
    'a decoded GIF that is %s is refused before any canvas, and its bitmap is closed',
    async (_, got, said) => {
      const close = vi.fn<() => void>()
      vi.stubGlobal(
        'createImageBitmap',
        vi.fn<() => Promise<unknown>>().mockResolvedValue({ ...got, close }),
      )
      const canvases = vi.spyOn(document, 'createElement')
      try {
        await expect(
          normalizeLogo(new File([gif(said.width, said.height)], 'a.gif'), 'gif', said),
        ).rejects.toThrow(/size its header says/)
        expect(close).toHaveBeenCalledOnce()
        expect(canvases).not.toHaveBeenCalledWith('canvas')
      } finally {
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
      }
    },
  )

  test('a GIF or WebP becomes a PNG of the first frame the browser decodes, at its own size', async () => {
    const close = vi.fn<() => void>()
    const decode = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValue({ width: 30, height: 12, close })
    vi.stubGlobal('createImageBitmap', decode)
    const draws: number[][] = []
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return {
        drawImage: (_: unknown, ...at: number[]) => draws.push([this.width, this.height, ...at]),
      } as unknown as CanvasRenderingContext2D
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type) =>
      done(new Blob(['png'], { type })),
    )
    try {
      const file = new File([gif(30, 12)], 'logo.final.gif', { type: 'image/gif' })
      const made = await normalizeLogo(file, 'gif', { width: 30, height: 12 })
      expect(made.vector).toBe(false)
      expect(made.file.name).toBe('logo.final.png')
      expect(made.file.type).toBe('image/png')
      expect(decode).toHaveBeenCalledWith(file)
      expect(draws).toEqual([[30, 12, 0, 0, 30, 12]])
      expect(close).toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
  })
})

const area = (width: number, height: number) => ({ x: 0, y: 0, width, height })

describe('workspaceCropTooSmall', () => {
  it.each([
    [400, 400],
    [512, 512],
    [128, 128],
    [1200, 200],
    [64, 64],
  ])('accepts a %i × %i crop', (width, height) => {
    expect(workspaceCropTooSmall(area(width, height))).toBe(false)
  })
  it.each([
    [63, 63],
    [2048, 51],
    [40, 400],
  ])('refuses a %i × %i crop', (width, height) => {
    expect(workspaceCropTooSmall(area(width, height))).toBe(true)
  })
})
