import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { LogoCropDialog, pickProblem } from './logo-crop'
import { WorkspaceMark } from './workspace-mark'

const png = (width: number, height: number, bytes = 24, type = 'image/png') => {
  const data = new Uint8Array(bytes)
  const view = new DataView(data.buffer)
  view.setUint32(0, 0x89504e47)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return new File([data], 'logo.png', { type })
}

const svg = (text: string) => new File([text], 'logo.svg', { type: 'image/svg+xml' })

describe('pickProblem', () => {
  test('lets a PNG of a sensible size through', async () =>
    expect(await pickProblem(png(800, 300))).toBeNull())

  test('goes by the bytes: a PNG called a WebP is a PNG, a WebP called a PNG is a WebP', async () => {
    expect(await pickProblem(png(100, 100, 24, 'image/webp'))).toBeNull()
    const webp = new Uint8Array(40)
    webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c])
    webp.set([0x2f, 0x63, 0xc0, 0x18, 0], 20)
    expect(await pickProblem(new File([webp], 'logo.png', { type: 'image/png' }))).toBeNull()
  })

  test('refuses what is over 2 MB before reading it, and what is no picture at all', async () => {
    expect(await pickProblem(png(100, 100, 3 * 1024 * 1024))).toMatch(/2 MB/)
    expect(await pickProblem(new File(['%PDF-1.7'], 'logo.png', { type: 'image/png' }))).toMatch(
      /PNG, JPG, WebP, SVG or GIF/,
    )
  })

  test('refuses a picture without a readable size, an enormous one, and an SVG without dimensions', async () => {
    expect(await pickProblem(png(0, 0))).toMatch(/could not be read/)
    expect(await pickProblem(png(9000, 9000))).toMatch(/40 million pixels/)
    expect(await pickProblem(svg('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toMatch(/viewBox/)
    expect(
      await pickProblem(svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 30"/>')),
    ).toBeNull()
  })
})

describe('WorkspaceMark', () => {
  test('shows the initial without a logo', () => {
    const { container } = render(<WorkspaceMark name="Muster GmbH" />)
    expect(container).toHaveTextContent('M')
    expect(container.querySelector('img')).toBeNull()
  })

  test('shows the logo, and the initial again when it cannot load', () => {
    const { container } = render(
      <WorkspaceMark name="Muster GmbH" logoUrl="/api/v1/workspace/logo?v=1" />,
    )
    const img = container.querySelector('img')
    expect(img).not.toBeNull()
    expect(container).not.toHaveTextContent('M')
    if (img) fireEvent.error(img)
    expect(container.querySelector('img')).toBeNull()
    expect(container).toHaveTextContent('M')
  })
})

const picture = () => screen.findByTestId('logo-stage').then((stage) => stage.querySelector('img'))
const frameKeys = () => screen.getByRole('button', { name: /^Logo frame/ })
/** The frame's place on the stage, in percent. */
const frameBox = () => {
  const style = screen.getByTestId('logo-frame').style
  return {
    left: parseFloat(style.left),
    top: parseFloat(style.top),
    width: parseFloat(style.width),
    height: parseFloat(style.height),
  }
}
const gridLines = () => screen.getByTestId('logo-frame').querySelectorAll('[data-grid] > span')

const open = (file: File, origin?: 'file' | 'vector') => {
  const onSave = vi.fn<(logo: Blob) => void>()
  render(
    <LogoCropDialog
      kind="document"
      file={file}
      origin={origin}
      url="blob:logo"
      saving={false}
      progress={null}
      error=""
      onCancel={vi.fn<() => void>()}
      onSave={onSave}
    />,
  )
  return onSave
}

describe('LogoCropDialog, document logo', () => {
  test('a picture framed whole, its shape within range, is saved as the very file picked', async () => {
    const file = png(1000, 400)
    const onSave = open(file)
    await picture()
    expect(frameBox()).toEqual({ left: 0, top: 0, width: 100, height: 100 })
    expect(screen.getByRole('button', { name: 'Fit the whole picture' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Fit width' })).toBeEnabled()
    expect(screen.getByText('On your invoice: 45 × 18 mm')).toBeInTheDocument()
    expect(screen.getByText(/Square logos print 18 × 18 mm/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Use this logo' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(file))
  })

  test.each([
    [160, 64],
    [264, 106],
  ])(
    'a %i × %i PNG of the field shape does not bypass the 150 dpi floor',
    async (width, height) => {
      const onSave = open(png(width, height))
      await picture()
      await userEvent.click(screen.getByRole('button', { name: 'Use this logo' }))
      expect((await screen.findByRole('alert')).textContent).toMatch(/crop is too small/)
      expect(onSave).not.toHaveBeenCalled()
    },
  )

  test('a 270 × 108 PNG, the least that keeps 150 dpi, is still saved as the very file picked', async () => {
    const file = png(270, 108)
    const onSave = open(file)
    await picture()
    await userEvent.click(screen.getByRole('button', { name: 'Use this logo' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(file))
  })

  test('fit width frames the full 75 × 18 mm, and the whole picture comes back', async () => {
    open(png(1000, 400))
    await picture()
    await userEvent.click(screen.getByRole('button', { name: 'Fit width' }))
    expect(screen.getByText('On your invoice: 75 × 18 mm')).toBeInTheDocument()
    expect(frameBox().width).toBe(100)
    expect(frameBox().height).toBeCloseTo(60, 5)
    expect(screen.getByRole('button', { name: 'Fit width' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Fit the whole picture' }))
    expect(screen.getByText('On your invoice: 45 × 18 mm')).toBeInTheDocument()
  })

  test('a low-resolution refusal is cleared by correcting the crop, and the same dialog then saves', async () => {
    const file = png(1000, 400)
    const onSave = open(file)
    await picture()
    // Zoomed to the smallest frame, a few pixels over 18 mm is below 150 dpi.
    for (let press = 0; press < 40; press += 1) fireEvent.keyDown(frameKeys(), { key: '+' })
    await userEvent.click(screen.getByRole('button', { name: 'Use this logo' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/crop is too small/)
    expect(screen.getByRole('button', { name: 'Use this logo' })).toBeDisabled()
    expect(onSave).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Fit the whole picture' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Use this logo' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(file))
  })

  test('zooming back out also clears the refusal, and a still-too-small crop is refused again on save', async () => {
    const onSave = open(png(1000, 400))
    await picture()
    for (let press = 0; press < 40; press += 1) fireEvent.keyDown(frameKeys(), { key: '+' })
    await userEvent.click(screen.getByRole('button', { name: 'Use this logo' }))
    await screen.findByRole('alert')
    fireEvent.keyDown(frameKeys(), { key: '-' })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Use this logo' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/crop is too small/)
    expect(onSave).not.toHaveBeenCalled()
  })

  test('a JPEG of the field shape is never saved as picked: its EXIF turn only survives decoding', async () => {
    const decode = vi.fn<() => Promise<ImageBitmap>>().mockRejectedValue(new Error('decoded'))
    vi.stubGlobal('createImageBitmap', decode)
    try {
      const file = png(1000, 400, 24, 'image/jpeg')
      const onSave = open(file)
      await picture()
      await userEvent.click(screen.getByRole('button', { name: 'Use this logo' }))
      await waitFor(() => expect(decode).toHaveBeenCalledWith(file))
      expect(onSave).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('a JPEG labelled as a PNG is still decoded, since the bytes decide', async () => {
    const decode = vi.fn<() => Promise<ImageBitmap>>().mockRejectedValue(new Error('decoded'))
    vi.stubGlobal('createImageBitmap', decode)
    try {
      // A JPEG start, then a start-of-frame header saying 1000 × 400.
      const bytes = new Uint8Array([
        0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x01, 0x90, 0x03, 0xe8, 3, 0, 0, 0, 0, 0,
      ])
      const file = new File([bytes], 'logo.png', { type: 'image/png' })
      const onSave = open(file)
      await picture()
      await userEvent.click(screen.getByRole('button', { name: 'Use this logo' }))
      await waitFor(() => expect(decode).toHaveBeenCalledWith(file))
      expect(onSave).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('a portrait picture starts whole in a square frame, moves and resizes with the keys, and fits again', async () => {
    open(png(300, 400))
    const img = (await picture())?.parentElement
    // The stage is square: the 300 × 400 picture is 75 % of it wide, centred, and the frame is all of it.
    expect(parseFloat(img?.style.left ?? '')).toBeCloseTo(12.5, 5)
    expect(frameBox()).toEqual({ left: 0, top: 0, width: 100, height: 100 })
    expect(screen.getByText('On your invoice: 18 × 18 mm')).toBeInTheDocument()

    fireEvent.keyDown(frameKeys(), { key: '+' })
    const zoomed = frameBox()
    expect(zoomed.width).toBeLessThan(100)
    fireEvent.keyDown(frameKeys(), { key: 'ArrowLeft' })
    expect(frameBox().left).toBeLessThan(zoomed.left)
    // Shift and the arrows resize: wider is a wider print, up to 75 mm.
    for (let press = 0; press < 5; press += 1)
      fireEvent.keyDown(frameKeys(), { key: 'ArrowRight', shiftKey: true })
    expect(frameBox().width).toBeGreaterThan(zoomed.width)
    expect(screen.queryByText('On your invoice: 18 × 18 mm')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Fit the whole picture' }))
    expect(frameBox()).toEqual({ left: 0, top: 0, width: 100, height: 100 })
  })

  test('dragging a side handle resizes the frame, with the grid shown while dragging', async () => {
    open(png(1600, 1000))
    await picture()
    const stage = screen.getByTestId('logo-stage')
    stage.getBoundingClientRect = () => DOMRect.fromRect({ width: 320, height: 200 })
    await userEvent.click(screen.getByRole('button', { name: 'Fit width' }))
    const fitted = frameBox()
    const left = stage.querySelector<HTMLElement>('[data-handle="-1,0"]')
    if (!left) throw new Error('no handle')
    left.setPointerCapture = vi.fn<(id: number) => void>()
    fireEvent.pointerDown(left, { clientX: 0, clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(left, { clientX: 32, clientY: 100, pointerId: 1 })
    expect(gridLines()).toHaveLength(4)
    fireEvent.pointerUp(left, { pointerId: 1 })
    expect(gridLines()).toHaveLength(0)
    // 10 % narrower on the left, so below 75 : 18 the height stays.
    expect(frameBox().left).toBeCloseTo(fitted.left + 10, 5)
    expect(frameBox().height).toBeCloseTo(fitted.height, 5)
  })

  test('an SVG is fit-only: no handles, only the fit buttons change the frame', async () => {
    open(png(1000, 400), 'vector')
    await picture()
    expect(screen.getByTestId('logo-stage').querySelector('[data-handle]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Logo frame' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Fit width' }))
    expect(screen.getByText('On your invoice: 75 × 18 mm')).toBeInTheDocument()
  })

  test('once decoded, the picture’s own size wins over the header (an EXIF-turned JPEG is wider in the header than on screen)', async () => {
    // The header says 600 × 400; the browser decodes it turned, 400 × 600.
    open(png(600, 400))
    const img = await picture()
    const box = img?.parentElement
    // As the header says, 3 : 2 fills its own stage.
    expect(parseFloat(box?.style.width ?? '')).toBeCloseTo(100, 5)
    if (img) {
      Object.defineProperty(img, 'naturalWidth', { value: 400 })
      Object.defineProperty(img, 'naturalHeight', { value: 600 })
      // jsdom lays nothing out: the height the filled box gives it in a browser
      Object.defineProperty(img, 'height', { value: 288 })
      fireEvent.load(img)
    }
    // Turned, the stage is square and the picture two thirds of it wide.
    await waitFor(() => expect(parseFloat(box?.style.width ?? '')).toBeCloseTo(66.667, 2))
    expect(box?.style.height).toBe('100%')
    expect(parseFloat(box?.style.left ?? '')).toBeCloseTo(16.667, 2)
  })

  test('an unreadable picture says so', async () => {
    open(png(300, 400))
    const img = await picture()
    if (img) fireEvent.error(img)
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be read/)
  })
})
