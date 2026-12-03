import { TooltipProvider } from '@helvetly/ui/components/tooltip'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { DOCUMENT_RATIO as R } from '@/lib/logo-crop'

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
/** The picture's place in the fixed frame, in percent of the frame. */
const pictureBox = () => {
  const style = screen.getByTestId('logo-frame').querySelector('img')?.parentElement?.style
  return {
    left: parseFloat(style?.left ?? ''),
    top: parseFloat(style?.top ?? ''),
    width: parseFloat(style?.width ?? ''),
    height: parseFloat(style?.height ?? ''),
  }
}
/** The zoom the slider shows: it runs on a log scale, in hundredths. */
const zoomValue = () =>
  Math.exp(Number(screen.getByRole('slider', { name: 'Zoom' }).getAttribute('aria-valuenow')) / 100)

const open = (file: File, origin?: 'file' | 'vector') => {
  const onSave = vi.fn<(logo: Blob) => void>()
  render(
    <TooltipProvider>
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
      />
    </TooltipProvider>,
  )
  return onSave
}

describe('LogoCropDialog, document logo', () => {
  test('a picture of the box’s shape fills the frame and is saved as the very file picked', async () => {
    const file = png(800, 164)
    const onSave = open(file)
    await picture()
    const placed = pictureBox()
    expect(
      [placed.left, placed.top, placed.width, placed.height].map((side) => Math.round(side) + 0),
    ).toEqual([0, 0, 100, 100])
    expect(screen.getByRole('button', { name: 'Fit the whole picture' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Fit width' })).not.toBeInTheDocument()
    expect(screen.getByTestId('logo-stage').querySelector('[data-handle]')).toBeNull()
    expect(screen.getByText('On your invoice: 80 × 16.4 mm')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Use this logo' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(file))
  })

  test.each([
    [160, 64],
    [468, 96],
  ])('a %i × %i PNG does not bypass the 150 dpi floor', async (width, height) => {
    const onSave = open(png(width, height))
    await picture()
    await userEvent.click(screen.getByRole('button', { name: 'Use this logo' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/crop is too small/)
    expect(onSave).not.toHaveBeenCalled()
  })

  test('a 473 × 97 PNG, the least that keeps 150 dpi, is still saved as the very file picked', async () => {
    const file = png(473, 97)
    const onSave = open(file)
    await picture()
    await userEvent.click(screen.getByRole('button', { name: 'Use this logo' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(file))
  })

  test('a small picture opens zoomed in only as far as 150 dpi allows, and saves as it opens', async () => {
    const decode = vi.fn<() => Promise<ImageBitmap>>().mockRejectedValue(new Error('decoded'))
    vi.stubGlobal('createImageBitmap', decode)
    try {
      // Filled, the frame would be 82 px high (127 dpi); it opens 96.85 px high instead, the most the + button allows.
      const onSave = open(png(400, 120))
      await picture()
      expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled()
      await userEvent.click(screen.getByRole('button', { name: 'Use this logo' }))
      await waitFor(() => expect(decode).toHaveBeenCalled())
      expect(screen.queryByText(/crop is too small/)).not.toBeInTheDocument()
      expect(onSave).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('a picture below 150 dpi even whole is refused; any change clears the refusal until the next save', async () => {
    const onSave = open(png(200, 80))
    await picture()
    await userEvent.click(screen.getByRole('button', { name: 'Use this logo' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/crop is too small/)
    expect(screen.getByRole('button', { name: 'Use this logo' })).toBeDisabled()
    fireEvent.keyDown(frameKeys(), { key: 'ArrowLeft' })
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

  test('a square picture starts filling the frame; keys, buttons and the slider zoom and move it; fit shows it whole', async () => {
    open(png(500, 500))
    await picture()
    // A strip 500 wide from the middle: the picture is the frame's width and R times its height.
    expect(pictureBox().width).toBeCloseTo(100, 5)
    expect(pictureBox().height).toBeCloseTo(R * 100, 2)
    expect(pictureBox().top).toBeCloseTo(-((R - 1) / 2) * 100, 2)
    const filled = zoomValue()

    fireEvent.keyDown(frameKeys(), { key: '+' })
    expect(zoomValue()).toBeGreaterThan(filled)
    expect(pictureBox().width).toBeGreaterThan(100)
    const zoomed = pictureBox()
    fireEvent.keyDown(frameKeys(), { key: 'ArrowLeft' })
    expect(pictureBox().left).toBeLessThan(zoomed.left)

    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(zoomValue()).toBeLessThan(filled * 1.1)
    // Zoomed in to the 150 dpi floor (500 / 96.85 px of its height), the + button stops.
    for (let press = 0; press < 5; press += 1)
      await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'Fit the whole picture' }))
    expect(zoomValue()).toBe(1)
    // Below the whole picture it still zooms out, leaving transparent room around it.
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeEnabled()
    // The whole square at the frame's left, the room on its right transparent.
    expect(pictureBox()).toMatchObject({ left: 0, top: 0, height: 100 })
    expect(pictureBox().width).toBeCloseTo(100 / R, 5)
    expect(screen.getByText('On your invoice: 80 × 16.4 mm')).toBeInTheDocument()
  })

  test('dragging the picture moves it past the frame, and the wheel zooms it, never off the picture', async () => {
    open(png(1600, 1000))
    await picture()
    const stage = screen.getByTestId('logo-stage')
    const frame = screen.getByTestId('logo-frame')
    frame.getBoundingClientRect = () => DOMRect.fromRect({ width: 320, height: 320 / R })
    stage.setPointerCapture = vi.fn<(id: number) => void>()
    // Filled: a 1600 × 328 strip at y 336; 20 screen px down is 100 picture px.
    fireEvent.pointerDown(stage, { clientX: 100, clientY: 30, pointerId: 1 })
    fireEvent.pointerMove(stage, { clientX: 100, clientY: 50, pointerId: 1 })
    fireEvent.pointerUp(stage, { pointerId: 1 })
    expect(pictureBox().top).toBeCloseTo((-(500 - 800 / R - 100) / (1600 / R)) * 100, 3)
    // Far down past the frame: the picture follows until only a tenth of the frame's height still shows it.
    fireEvent.pointerDown(stage, { clientX: 100, clientY: 0, pointerId: 2 })
    fireEvent.pointerMove(stage, { clientX: 100, clientY: 900, pointerId: 2 })
    fireEvent.pointerUp(stage, { pointerId: 2 })
    expect(pictureBox().top).toBeCloseTo(90, 6)

    const before = zoomValue()
    fireEvent.wheel(stage, { deltaY: -100, clientX: 160, clientY: 38 })
    expect(zoomValue()).toBeGreaterThan(before)
  })

  test('an SVG is zoomed and moved like any picture', async () => {
    open(png(1000, 400), 'vector')
    await picture()
    expect(screen.getByRole('slider', { name: 'Zoom' })).toBeEnabled()
    fireEvent.keyDown(frameKeys(), { key: '-' })
    expect(screen.getByText('On your invoice: 80 × 16.4 mm')).toBeInTheDocument()
  })

  test('once decoded, the picture’s own size wins over the header (an EXIF-turned JPEG is wider in the header than on screen)', async () => {
    // The header says 600 × 400; the browser decodes it turned, 400 × 600.
    open(png(600, 400))
    const img = await picture()
    const box = img?.parentElement
    // As the header says, a strip 600 wide: the picture is 400 / (600 / R) of the frame high.
    expect(parseFloat(box?.style.height ?? '')).toBeCloseTo((400 / (600 / R)) * 100, 2)
    if (img) {
      Object.defineProperty(img, 'naturalWidth', { value: 400 })
      Object.defineProperty(img, 'naturalHeight', { value: 600 })
      // jsdom lays nothing out: the height the filled box gives it in a browser
      Object.defineProperty(img, 'height', { value: 288 })
      fireEvent.load(img)
    }
    // Turned, 400 × 600: filled would be below 150 dpi, so it opens with the frame 96.85 px high.
    const floor = (150 * 16.4) / 25.4
    await waitFor(() =>
      expect(parseFloat(box?.style.height ?? '')).toBeCloseTo((600 / floor) * 100, 2),
    )
  })

  test('an unreadable picture says so', async () => {
    open(png(300, 400))
    const img = await picture()
    if (img) fireEvent.error(img)
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be read/)
  })
})
