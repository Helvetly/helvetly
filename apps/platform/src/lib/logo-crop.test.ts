import {
  documentCanvas,
  documentDpi,
  documentPrintSize,
  documentStage,
  DOCUMENT_LOGO_BOX_MM,
  DOCUMENT_MAX_RATIO,
  fitWidthCrop,
  imageSize,
  isWholePicture,
  moveCrop,
  normalizeLogo,
  renderDocumentLogo,
  resizeCrop,
  sameCrop,
  scaleCrop,
  sizeProblem,
  sniffFormat,
  svgSize,
  trimBox,
  wholeCrop,
  workspaceCropTooSmall,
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

test.each([
  ['in range, as it is', { width: 1000, height: 400 }, { x: 0, y: 0, width: 1000, height: 400 }],
  [
    'portrait, in a square with room left and right',
    { width: 300, height: 400 },
    { x: -50, y: 0, width: 400, height: 400 },
  ],
  [
    'wider than 75 : 18, with room above and below',
    { width: 2000, height: 100 },
    { x: 0, y: -190, width: 2000, height: 480 },
  ],
  ['square', { width: 500, height: 500 }, { x: 0, y: 0, width: 500, height: 500 }],
] as const)('the whole picture, %s', (_, natural, crop) => {
  expect(sameCrop(wholeCrop(natural), crop)).toBe(true)
  expect(documentStage(natural)).toEqual(wholeCrop(natural))
})

test.each([
  [
    'a wide picture keeps its height and loses its sides',
    { width: 2000, height: 100 },
    { x: 791.67, y: 0, width: 416.67, height: 100 },
  ],
  [
    'a screenshot keeps its width, a strip from the middle',
    { width: 1600, height: 1000 },
    { x: 0, y: 308, width: 1600, height: 384 },
  ],
  [
    'a square keeps its width',
    { width: 500, height: 500 },
    { x: 0, y: 190, width: 500, height: 120 },
  ],
] as const)('fit width fills the whole 75 × 18 mm: %s', (_, natural, crop) => {
  const fitted = fitWidthCrop(natural)
  expect(sameCrop(fitted, crop)).toBe(true)
  expect(ratio(fitted)).toBeCloseTo(DOCUMENT_MAX_RATIO, 10)
  expect(documentPrintSize(ratio(fitted))).toEqual({ width: 75, height: 18 })
})

describe('moving and resizing the frame', () => {
  const natural = { width: 1600, height: 1000 }
  const start = { x: 400, y: 400, width: 400, height: 200 }

  test('moving never leaves the stage', () => {
    expect(moveCrop(start, 100, -50, natural)).toEqual({ ...start, x: 500, y: 350 })
    expect(moveCrop(start, -9999, 9999, natural)).toEqual({ ...start, x: 0, y: 800 })
  })

  test('a side handle changes the shape within 1 : 1 – 75 : 18', () => {
    // 2 : 1 to 3 : 1, the right side follows the pointer.
    expect(resizeCrop(start, { x: 1, y: 0 }, 200, 0, natural)).toEqual({ ...start, width: 600 })
    // Past 75 : 18 the height grows around the middle instead.
    const wide = resizeCrop(start, { x: 1, y: 0 }, 600, 0, natural)
    expect(wide.width).toBe(1000)
    expect(ratio(wide)).toBeCloseTo(DOCUMENT_MAX_RATIO, 10)
    expect(wide.y + wide.height / 2).toBeCloseTo(500, 10)
    // Narrower than square the height shrinks with it.
    const narrow = resizeCrop(start, { x: -1, y: 0 }, 300, 0, natural)
    expect(narrow).toMatchObject({ x: 700, width: 100, height: 100 })
    // The top handle: taller, the width follows past square.
    const tall = resizeCrop(start, { x: 0, y: -1 }, 0, -300, natural)
    expect(ratio(tall)).toBe(1)
    expect(tall).toMatchObject({ y: 100, height: 500, width: 500 })
  })

  test('a corner cuts back the dimension that went past the shape, at the dragged corner', () => {
    const corner = resizeCrop(start, { x: 1, y: 1 }, 800, -150, natural)
    expect(corner.height).toBe(50)
    expect(ratio(corner)).toBeCloseTo(DOCUMENT_MAX_RATIO, 10)
    expect(corner.x).toBe(400)
    const flipped = resizeCrop(start, { x: -1, y: -1 }, 300, -200, natural)
    expect(ratio(flipped)).toBe(1)
    expect(flipped.x + flipped.width).toBe(800)
    expect(flipped.y + flipped.height).toBe(600)
  })

  test('it never leaves the stage nor gets smaller than 2 % of it', () => {
    const big = resizeCrop(start, { x: 1, y: 1 }, 9999, 9999, natural)
    expect(big.x + big.width).toBeLessThanOrEqual(1600)
    expect(big.y + big.height).toBeLessThanOrEqual(1000)
    const tiny = resizeCrop(start, { x: 1, y: 1 }, -9999, -9999, natural)
    expect(tiny.width).toBeCloseTo(32, 10)
    expect(tiny.height).toBeCloseTo(32, 10)
    // The tall stage of a portrait picture: the frame can take the transparent room beside it.
    const portrait = { width: 300, height: 400 }
    expect(resizeCrop(wholeCrop(portrait), { x: -1, y: 0 }, -500, 0, portrait).x).toBe(-50)
  })

  test('zooming keeps the shape, around the middle, inside the stage', () => {
    const smaller = scaleCrop(start, 0.5, natural)
    expect(smaller).toEqual({ x: 500, y: 450, width: 200, height: 100 })
    const larger = scaleCrop(start, 99, natural)
    expect(ratio(larger)).toBeCloseTo(2, 10)
    expect(larger).toMatchObject({ x: 0, width: 1600, height: 800 })
  })
})

test('only the picture framed exactly, its shape within range, is sent as it was picked', () => {
  expect(
    isWholePicture({ width: 1000, height: 400 }, wholeCrop({ width: 1000, height: 400 })),
  ).toBe(true)
  expect(isWholePicture({ width: 500, height: 500 }, wholeCrop({ width: 500, height: 500 }))).toBe(
    true,
  )
  expect(
    isWholePicture({ width: 1000, height: 200 }, wholeCrop({ width: 1000, height: 200 })),
  ).toBe(false)
  expect(isWholePicture({ width: 300, height: 400 }, wholeCrop({ width: 300, height: 400 }))).toBe(
    false,
  )
  expect(
    isWholePicture({ width: 1000, height: 400 }, { x: 0, y: 0, width: 900, height: 400 }),
  ).toBe(false)
})

test("the field holds the frame at its resolution, 108 – 640 px high, within the API's 64 – 4000 px", () => {
  expect(documentCanvas({ x: 0, y: 0, width: 1000, height: 400 })).toEqual({
    width: 1000,
    height: 400,
  })
  expect(documentCanvas({ x: -50, y: 0, width: 400, height: 400 })).toEqual({
    width: 400,
    height: 400,
  })
  expect(documentCanvas({ x: 0, y: 0, width: 8000, height: 6000 })).toEqual({
    width: 853,
    height: 640,
  })
  expect(documentCanvas({ x: 0, y: 0, width: 20, height: 10 })).toEqual({ width: 216, height: 108 })
  expect(documentCanvas(fitWidthCrop({ width: 4000, height: 4000 }))).toEqual({
    width: 2667,
    height: 640,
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

  test('draws the whole picture, uniformly, on an unfilled canvas of the nearest shape and encodes PNG', async () => {
    const blob = await renderDocumentLogo(
      {} as CanvasImageSource,
      { width: 300, height: 400 },
      wholeCrop({ width: 300, height: 400 }),
    )
    expect(blob?.type).toBe('image/png')
    // 400 × 400, the 300 × 400 picture centred at its own size; no white fill, so transparency stays.
    expect(draws).toEqual([[400, 400, 50, 0, 300, 400]])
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
      [1000, 400],
      [750, 300],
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

const dpi = (width: number, height: number) => documentDpi(wholeCrop({ width, height }))

test('a document logo needs 150 dpi at the 18 mm it is printed high', () => {
  // 2.5 : 1 prints 45 × 18 mm: 400 px high is 564 dpi; 18 mm need 107 px.
  expect(dpi(1000, 400)).toBeCloseTo(564.4, 1)
  expect(dpi(266, 107)).toBeGreaterThanOrEqual(150)
  expect(dpi(260, 104)).toBeLessThan(150)
  expect(dpi(107, 107)).toBeGreaterThanOrEqual(150)
  // A 5 : 1 wordmark fills the 75 mm in a 75 : 18 frame with room above and below: it needs 443 px across.
  expect(dpi(444, 89)).toBeGreaterThanOrEqual(150)
  expect(dpi(440, 88)).toBeLessThan(150)
  expect(dpi(270, 27)).toBeCloseTo(91.4, 1)
  // A small part of a picture spreads the same pixels over the same paper.
  expect(documentDpi({ x: 0, y: 0, width: 250, height: 100 })).toBeCloseTo(141.1, 1)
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

/** A width × height picture of `fill`, with `paint` drawn over the pixels it covers. */
const pixels = (
  width: number,
  height: number,
  fill: number[],
  paint: { x: number; y: number; width: number; height: number; color: number[] }[] = [],
) => {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const spot = paint.findLast(
        (p) => x >= p.x && x < p.x + p.width && y >= p.y && y < p.y + p.height,
      )
      data.set(spot?.color ?? fill, (y * width + x) * 4)
    }
  return { data, width, height }
}
const white = [255, 255, 255, 255]
const clear = [0, 0, 0, 0]
const ink = [20, 40, 160, 255]

describe('trimBox', () => {
  test("cuts an even white margin, as an SVG's background rectangle leaves", () => {
    const picture = pixels(50, 20, white, [{ x: 6, y: 4, width: 30, height: 9, color: ink }])
    expect(trimBox(picture)).toEqual({ x: 6, y: 4, width: 30, height: 9 })
  })

  test('cuts a transparent margin whatever colour its clear pixels carry', () => {
    const picture = pixels(40, 30, clear, [
      { x: 0, y: 0, width: 40, height: 3, color: [255, 0, 0, 5] },
      { x: 10, y: 12, width: 5, height: 5, color: ink },
    ])
    expect(trimBox(picture)).toEqual({ x: 10, y: 12, width: 5, height: 5 })
  })

  test('a slightly uneven margin is still margin; a faint mark is not', () => {
    const off = [245, 250, 255, 255]
    const picture = pixels(30, 30, white, [
      { x: 0, y: 0, width: 30, height: 5, color: off },
      { x: 12, y: 10, width: 4, height: 4, color: [200, 200, 200, 255] },
    ])
    expect(trimBox(picture)).toEqual({ x: 12, y: 10, width: 4, height: 4 })
  })

  test.each([
    [
      'corners that differ',
      pixels(20, 20, white, [{ x: 19, y: 19, width: 1, height: 1, color: ink }]),
    ],
    ['nothing but margin', pixels(20, 20, white)],
    ['no margin at all', pixels(20, 20, ink)],
  ])('keeps the whole picture with %s', (_, picture) =>
    expect(trimBox(picture)).toEqual({ x: 0, y: 0, width: 20, height: 20 }),
  )
})

describe('normalizeLogo with trim', () => {
  let picture: ReturnType<typeof pixels>
  const draws: number[][] = []
  beforeEach(() => {
    draws.length = 0
    vi.stubGlobal(
      'createImageBitmap',
      vi
        .fn<() => Promise<unknown>>()
        .mockImplementation(() =>
          Promise.resolve({ width: picture.width, height: picture.height, close: () => undefined }),
        ),
    )
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      return {
        drawImage: (_: unknown, ...at: number[]) => draws.push([this.width, this.height, ...at]),
        getImageData: () => picture,
      } as unknown as CanvasRenderingContext2D
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type) =>
      done(new Blob(['png'], { type })),
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  test('a PNG without an even margin is handed back as it is', async () => {
    picture = pixels(40, 10, ink)
    const file = new File([png(40, 10)], 'a.png', { type: 'image/png' })
    expect(await normalizeLogo(file, 'png', { width: 40, height: 10 }, true)).toEqual({
      file,
      vector: false,
    })
  })

  test('a JPEG with a white margin becomes a PNG of the mark alone', async () => {
    picture = pixels(60, 20, white, [{ x: 5, y: 3, width: 50, height: 10, color: ink }])
    const file = new File([jpeg(60, 20)], 'logo.jpg', { type: 'image/jpeg' })
    const made = await normalizeLogo(file, 'jpeg', { width: 60, height: 20 }, true)
    expect(made.file).not.toBe(file)
    expect(made.file.name).toBe('logo.png')
    expect(draws.at(-1)).toEqual([50, 10, -5, -3, 60, 20])
  })

  test('a JPEG its EXIF turns is read with its sides swapped', async () => {
    picture = pixels(20, 60, ink)
    const file = new File([jpeg(60, 20)], 'logo.jpg', { type: 'image/jpeg' })
    expect((await normalizeLogo(file, 'jpeg', { width: 60, height: 20 }, true)).file).toBe(file)
  })
})

test('a frame prints in the PDF box as large as it fits, never stretched', () => {
  // 75 × 18 mm at most: every frame from 1 : 1 to 75 : 18 is 18 mm high.
  expect(documentPrintSize(75 / 18)).toEqual({ width: 75, height: 18 })
  expect(documentPrintSize(2.5)).toEqual({ width: 45, height: 18 })
  expect(documentPrintSize(1)).toEqual({ width: 18, height: 18 })
  expect(DOCUMENT_LOGO_BOX_MM.width / DOCUMENT_LOGO_BOX_MM.height).toBeCloseTo(4.17, 2)
})
