'use client'
import { cn } from '@helvetly/ui/lib/utils'
import Image from 'next/image'
import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'

import { translate } from '@/lib/i18n'
import {
  DOCUMENT_LOGO_BOX_MM,
  DOCUMENT_RATIO,
  documentZoom,
  panCrop,
  zoomCrop,
  type DocumentCrop,
} from '@/lib/logo-crop'

// One arrow press moves the picture by this share of the frame's width; + and − zoom by this factor.
const KEY_STEP = 0.05
const ZOOM_KEY_FACTOR = 1.1
// How much one pixel of wheel scroll zooms (a trackpad pinch arrives as a wheel with Ctrl).
const WHEEL_ZOOM = 0.002
// The PDFs' A4 page and the left and top margins the logo is drawn at (apps/api/internal/invoicepdf).
const PAGE_MM = 210
const MARGIN_MM = { left: 20, top: 15 }
// The part of the page the preview shows, from its top edge.
const SHOWN_MM = 80
/** A length across the page as a share of the paper's width. */
const mm = (value: number) => `${(value / PAGE_MM) * 100}%`
/** A length down the page as a share of the part shown. */
const mmDown = (value: number) => `${(value / SHOWN_MM) * 100}%`

/** The width : height of the PDFs' logo box: the shape a saved logo's thumbnail is shown in. */
export const LOGO_BOX_ASPECT = DOCUMENT_RATIO

/** A transparent logo shows on a checkerboard, so its edges and any transparent padding are visible. */
export const CHECKER =
  'bg-white bg-[conic-gradient(rgb(229_229_229)_25%,transparent_0_50%,rgb(229_229_229)_0_75%,transparent_0)] bg-[length:12px_12px]'

type Size = { width: number; height: number }
type Box = { x: number; y: number; width: number; height: number }
type Point = { x: number; y: number }

/** `inner` as percentages of `outer`, both in the picture's pixels. */
const within = (inner: Box, outer: Box) => ({
  left: `${((inner.x - outer.x) / outer.width) * 100}%`,
  top: `${((inner.y - outer.y) / outer.height) * 100}%`,
  width: `${(inner.width / outer.width) * 100}%`,
  height: `${(inner.height / outer.height) * 100}%`,
})

/** The picture placed in a box showing `area` of its pixels: the same maths as the saved file. */
function PlacedPicture({
  url,
  natural,
  area,
  onDecoded,
  onError,
}: {
  url: string
  natural: Size
  area: Box
  onDecoded?: (size: Size) => void
  onError?: () => void
}) {
  return (
    <span
      className="pointer-events-none"
      // Position inline with the rest of the placement: next/image's fill check reads it from the style.
      style={{ position: 'absolute', ...within({ x: 0, y: 0, ...natural }, area) }}
    >
      {/* The object URL is local, so nothing to optimise. */}
      <Image
        src={url}
        alt=""
        fill
        unoptimized
        sizes="40rem"
        draggable={false}
        onLoad={(event) => {
          const { naturalWidth: width, naturalHeight: height } = event.currentTarget
          if (width && height) onDecoded?.({ width, height })
        }}
        onError={onError}
        className="object-fill"
      />
    </span>
  )
}

/** A point on the screen as shares of the frame, for zooming around it. */
function shareOf(frame: HTMLElement | null, point: Point) {
  const box = frame?.getBoundingClientRect()
  if (!box?.width) return undefined
  return { x: (point.x - box.left) / box.width, y: (point.y - box.top) / box.height }
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

/**
 * The document logo's fixed 75 : 18 frame with the picture behind it: drag the picture to move it, zoom with the
 * wheel, a pinch or the slider beside it. The frame shows the part that prints on a checkerboard (transparent where
 * the picture is not), the rest of the picture dimmed around it. The keyboard moves the picture with the arrows and
 * zooms with `+` and `-`.
 */
export function DocumentLogoFrame({
  url,
  natural,
  crop,
  disabled,
  onChange,
  onDecoded,
  onError,
}: {
  url: string
  natural: Size
  crop: DocumentCrop
  disabled?: boolean
  onChange: (crop: DocumentCrop) => void
  /** The picture's own size once decoded, with any EXIF turn applied (a JPEG's header size does not have it). */
  onDecoded: (size: Size) => void
  onError: () => void
}) {
  const view = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  // The pointers down on the picture, and the frame and pointers when the gesture (or its second finger) began.
  const pointers = useRef(new Map<number, Point>())
  const gesture = useRef<{ crop: DocumentCrop; points: Point[] } | null>(null)
  const latest = useRef({ crop, natural, onChange, disabled })
  useEffect(() => {
    latest.current = { crop, natural, onChange, disabled }
  })

  // The wheel needs a listener that may prevent scrolling the dialog, which React's passive onWheel cannot.
  useEffect(() => {
    const element = view.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      const now = latest.current
      if (now.disabled) return
      event.preventDefault()
      const zoom = documentZoom(now.natural, now.crop) * Math.exp(-event.deltaY * WHEEL_ZOOM)
      const focus = shareOf(frame.current, { x: event.clientX, y: event.clientY })
      now.onChange(zoomCrop(now.crop, zoom, now.natural, focus))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])

  const begin = () => {
    gesture.current = { crop, points: [...pointers.current.values()] }
  }
  const press = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled) return
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    begin()
  }
  const track = (event: PointerEvent) => {
    if (!pointers.current.has(event.pointerId)) return
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const start = gesture.current
    const box = frame.current?.getBoundingClientRect()
    if (!start || !box?.width) return
    const [a, b] = [...pointers.current.values()]
    const [startA, startB] = start.points
    if (!a || !startA) return
    // Picture pixels per screen pixel in the frame.
    const scale = start.crop.width / box.width
    if (b && startB) {
      const zoom = documentZoom(natural, start.crop) * (distance(a, b) / distance(startA, startB))
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const startMiddle = { x: (startA.x + startB.x) / 2, y: (startA.y + startB.y) / 2 }
      const zoomed = zoomCrop(start.crop, zoom, natural, shareOf(frame.current, startMiddle))
      const moved = zoomed.width / box.width
      onChange(
        panCrop(
          zoomed,
          (startMiddle.x - middle.x) * moved,
          (startMiddle.y - middle.y) * moved,
          natural,
        ),
      )
    } else
      onChange(panCrop(start.crop, (startA.x - a.x) * scale, (startA.y - a.y) * scale, natural))
  }
  const release = (event: PointerEvent) => {
    pointers.current.delete(event.pointerId)
    // The finger left behind carries on from here, so the picture does not jump.
    if (pointers.current.size) begin()
    else gesture.current = null
  }
  const key = (event: KeyboardEvent) => {
    const step = crop.width * KEY_STEP
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    }
    const arrow = arrows[event.key]
    const zoom = documentZoom(natural, crop)
    if (arrow) onChange(panCrop(crop, arrow[0], arrow[1], natural))
    else if (event.key === '+' || event.key === '=')
      onChange(zoomCrop(crop, zoom * ZOOM_KEY_FACTOR, natural))
    else if (event.key === '-') onChange(zoomCrop(crop, zoom / ZOOM_KEY_FACTOR, natural))
    else return
    event.preventDefault()
  }

  return (
    <div
      ref={view}
      data-testid="logo-stage"
      onPointerDown={press}
      onPointerMove={track}
      onPointerUp={release}
      onPointerCancel={release}
      className={cn(
        'relative h-48 touch-none overflow-hidden rounded-lg bg-muted select-none sm:h-56',
        disabled ? 'cursor-default' : 'cursor-grab active:cursor-grabbing',
      )}
    >
      <div
        ref={frame}
        data-testid="logo-frame"
        style={{ aspectRatio: DOCUMENT_RATIO }}
        className={cn('absolute inset-x-4 top-1/2 -translate-y-1/2 sm:inset-x-8', CHECKER)}
      >
        <PlacedPicture
          url={url}
          natural={natural}
          area={crop}
          onDecoded={onDecoded}
          onError={onError}
        />
        {/* Dims the picture around the frame; the view clips it. */}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 border border-white outline-[100vmax] outline-black/50 outline-solid"
        />
        <button
          type="button"
          disabled={disabled}
          aria-label={translate('logoFrameLabel')}
          onKeyDown={key}
          className="absolute inset-0 cursor-[inherit] outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
        />
      </div>
    </div>
  )
}

/**
 * The top of an invoice at its real proportions: the logo top left at exactly the size the PDF prints it, beside
 * placeholder lines for the seller's details, with the title and the client's address below. Paper is always white.
 */
export function DocumentLogoPreview({
  url,
  natural,
  crop,
}: {
  url: string
  natural: Size
  crop: DocumentCrop
}) {
  const printed = DOCUMENT_LOGO_BOX_MM
  const line = 'block h-[3px] rounded-full bg-black/10'
  return (
    <figure className="mx-auto grid w-full max-w-72 gap-2 md:max-w-none">
      <div
        aria-hidden
        className="relative aspect-[210/80] overflow-hidden rounded-md bg-white shadow-xs ring-1 ring-border"
      >
        <span
          data-testid="printed-logo"
          className="absolute overflow-hidden"
          style={{
            left: mm(MARGIN_MM.left),
            top: mmDown(MARGIN_MM.top),
            width: mm(printed.width),
            aspectRatio: DOCUMENT_RATIO,
          }}
        >
          <PlacedPicture url={url} natural={natural} area={crop} />
        </span>
        {/* The seller's name and address, right-aligned at the right margin. */}
        <span
          className="absolute grid w-[24%] justify-items-end gap-[4px]"
          style={{ right: mm(20), top: mmDown(MARGIN_MM.top) }}
        >
          <span className={cn(line, 'w-4/5 bg-black/25')} />
          <span className={cn(line, 'w-3/5')} />
          <span className={cn(line, 'w-1/2')} />
          <span className={cn(line, 'w-2/3')} />
        </span>
        {/* The client's address, then the title and the first lines of the invoice. */}
        <span
          className="absolute grid w-[28%] gap-[4px]"
          style={{ left: mm(MARGIN_MM.left), top: mmDown(45) }}
        >
          <span className={cn(line, 'w-3/4 bg-black/20')} />
          <span className={cn(line, 'w-1/2')} />
          <span className={cn(line, 'w-2/3')} />
        </span>
        <span
          className="absolute grid gap-[4px]"
          style={{ left: mm(MARGIN_MM.left), right: mm(20), top: mmDown(63) }}
        >
          <span className="block h-[5px] w-1/4 rounded-full bg-black/35" />
          <span className={cn(line, 'w-full')} />
          <span className={cn(line, 'w-11/12')} />
        </span>
      </div>
      <figcaption className="text-body-sm font-medium text-foreground">
        {translate('logoOnInvoicePreview', printed)}
      </figcaption>
    </figure>
  )
}
