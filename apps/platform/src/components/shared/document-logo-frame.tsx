'use client'
import { cn } from '@helvetly/ui/lib/utils'
import Image from 'next/image'
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

import { translate } from '@/lib/i18n'
import {
  DOCUMENT_LOGO_BOX_MM,
  documentPrintSize,
  documentStage,
  moveCrop,
  resizeCrop,
  scaleCrop,
  type CropHandle,
  type DocumentCrop,
} from '@/lib/logo-crop'

// One arrow press moves the frame by this share of the stage's longest side; with Shift it resizes instead.
const KEY_STEP = 0.02
const ZOOM_KEY_FACTOR = 1.1
// The PDFs' A4 page and the left and top margins the logo is drawn at (apps/api/internal/invoicepdf).
const PAGE_MM = 210
const MARGIN_MM = { left: 20, top: 15 }
// The part of the page the preview shows, from its top edge.
const SHOWN_MM = 80
/** A length across the page as a share of the paper's width. */
const mm = (value: number) => `${(value / PAGE_MM) * 100}%`
/** A length down the page as a share of the part shown. */
const mmDown = (value: number) => `${(value / SHOWN_MM) * 100}%`

/** The width : height of the PDFs' widest logo box: the shape a saved logo's thumbnail is shown in. */
export const LOGO_BOX_ASPECT = DOCUMENT_LOGO_BOX_MM.width / DOCUMENT_LOGO_BOX_MM.height

/** A transparent logo shows on a checkerboard, so its edges and any transparent padding are visible. */
export const CHECKER =
  'bg-white bg-[conic-gradient(rgb(229_229_229)_25%,transparent_0_50%,rgb(229_229_229)_0_75%,transparent_0)] bg-[length:12px_12px]'

type Size = { width: number; height: number }
type Box = { x: number; y: number; width: number; height: number }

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

const HANDLES: { handle: CropHandle; className: string }[] = [
  { handle: { x: -1, y: 0 }, className: 'top-1/2 left-0 cursor-ew-resize' },
  { handle: { x: 1, y: 0 }, className: 'top-1/2 left-full cursor-ew-resize' },
  { handle: { x: 0, y: -1 }, className: 'top-0 left-1/2 cursor-ns-resize' },
  { handle: { x: 0, y: 1 }, className: 'top-full left-1/2 cursor-ns-resize' },
  { handle: { x: -1, y: -1 }, className: 'top-0 left-0 cursor-nwse-resize' },
  { handle: { x: 1, y: 1 }, className: 'top-full left-full cursor-nwse-resize' },
  { handle: { x: 1, y: -1 }, className: 'top-0 left-full cursor-nesw-resize' },
  { handle: { x: -1, y: 1 }, className: 'top-full left-0 cursor-nesw-resize' },
]

/**
 * The document logo's crop frame over the whole picture: the stage is the picture (with transparent room when its
 * shape is outside 1 : 1 – 75 : 18) on a checkerboard, the part outside the frame dimmed. Drag the frame to move it,
 * its side and corner handles to resize it (its shape stays between 1 : 1 and 75 : 18), with a rule-of-thirds grid
 * while dragging. The keyboard moves it with the arrows, resizes it with Shift and the arrows, and zooms with `+`
 * and `-`. `fitOnly` (an SVG) shows the frame without handles: only the fit buttons change it.
 */
export function DocumentLogoFrame({
  url,
  natural,
  crop,
  disabled,
  fitOnly,
  onChange,
  onDecoded,
  onError,
}: {
  url: string
  natural: Size
  crop: DocumentCrop
  disabled?: boolean
  fitOnly?: boolean
  onChange: (crop: DocumentCrop) => void
  /** The picture's own size once decoded, with any EXIF turn applied (a JPEG's header size does not have it). */
  onDecoded: (size: Size) => void
  onError: () => void
}) {
  const stageBox = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; crop: DocumentCrop; handle: CropHandle | null }>(null)
  const [dragging, setDragging] = useState(false)
  const stage = documentStage(natural)
  const locked = disabled || fitOnly

  const press = (event: PointerEvent<HTMLDivElement>, handle: CropHandle | null) => {
    if (locked) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: event.clientX, y: event.clientY, crop, handle }
    setDragging(true)
  }
  const track = (event: PointerEvent) => {
    const start = drag.current
    const box = stageBox.current?.getBoundingClientRect()
    if (!start || !box?.width) return
    const dx = ((event.clientX - start.x) / box.width) * stage.width
    const dy = ((event.clientY - start.y) / box.height) * stage.height
    onChange(
      start.handle
        ? resizeCrop(start.crop, start.handle, dx, dy, natural)
        : moveCrop(start.crop, dx, dy, natural),
    )
  }
  const release = () => {
    drag.current = null
    setDragging(false)
  }
  const key = (event: KeyboardEvent) => {
    const step = Math.max(stage.width, stage.height) * KEY_STEP
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }
    const arrow = arrows[event.key]
    if (arrow && event.shiftKey)
      onChange(resizeCrop(crop, { x: arrow[0] ? 1 : 0, y: arrow[1] ? 1 : 0 }, ...arrow, natural))
    else if (arrow) onChange(moveCrop(crop, arrow[0], arrow[1], natural))
    else if (event.key === '+' || event.key === '=')
      onChange(scaleCrop(crop, 1 / ZOOM_KEY_FACTOR, natural))
    else if (event.key === '-') onChange(scaleCrop(crop, ZOOM_KEY_FACTOR, natural))
    else return
    event.preventDefault()
  }
  const place = within(crop, stage)
  const pointer = { onPointerMove: track, onPointerUp: release, onPointerCancel: release }

  return (
    <div className="flex h-64 items-center justify-center rounded-lg bg-muted px-5 py-4 select-none">
      <div
        ref={stageBox}
        data-testid="logo-stage"
        // Fits the panel at the stage's own shape; the handles may stand past its edge.
        style={{
          aspectRatio: stage.width / stage.height,
          width: `min(100%, ${13 * (stage.width / stage.height)}rem)`,
        }}
        className="relative touch-none"
      >
        <div className={cn('absolute inset-0 overflow-hidden', CHECKER)}>
          <PlacedPicture
            url={url}
            natural={natural}
            area={stage}
            onDecoded={onDecoded}
            onError={onError}
          />
          {/* Dims the stage outside the frame, clipped to the stage. */}
          <span
            aria-hidden
            className="pointer-events-none absolute outline-[100vmax] outline-black/50 outline-solid"
            style={place}
          />
        </div>
        <div
          data-testid="logo-frame"
          onPointerDown={(event) => press(event, null)}
          {...pointer}
          style={place}
          className={cn(
            'absolute border border-white shadow-[0_0_0_1px_rgb(0_0_0/0.35)]',
            locked ? 'cursor-default' : 'cursor-move',
          )}
        >
          <button
            type="button"
            disabled={disabled}
            aria-label={translate(fitOnly ? 'logoFrameFitOnlyLabel' : 'logoFrameLabel')}
            onKeyDown={fitOnly ? undefined : key}
            className="absolute inset-0 outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
          />
          {dragging && (
            <span aria-hidden data-grid className="pointer-events-none absolute inset-0">
              <span className="absolute inset-y-0 left-1/3 w-px bg-white/70" />
              <span className="absolute inset-y-0 left-2/3 w-px bg-white/70" />
              <span className="absolute inset-x-0 top-1/3 h-px bg-white/70" />
              <span className="absolute inset-x-0 top-2/3 h-px bg-white/70" />
            </span>
          )}
          {!locked &&
            HANDLES.map(({ handle, className }) => (
              // A 24 px target around a small visible knob; side handles are bars along their side.
              <div
                key={`${handle.x},${handle.y}`}
                aria-hidden
                data-handle={`${handle.x},${handle.y}`}
                onPointerDown={(event) => press(event, handle)}
                {...pointer}
                className={cn(
                  'absolute flex size-6 -translate-1/2 touch-none items-center justify-center',
                  className,
                )}
              >
                <span
                  className={cn(
                    'block rounded-full bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.4)]',
                    handle.x && handle.y ? 'size-2.5' : handle.x ? 'h-4 w-1.5' : 'h-1.5 w-4',
                  )}
                />
              </div>
            ))}
        </div>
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
  const printed = documentPrintSize(crop.width / crop.height)
  const line = 'block h-[3px] rounded-full bg-black/10'
  return (
    <figure className="grid gap-2">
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
            aspectRatio: crop.width / crop.height,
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
      <figcaption className="grid gap-0.5 text-body-sm text-muted-foreground">
        <span className="font-medium text-foreground">
          {translate('logoOnInvoicePreview', {
            width: Math.round(printed.width),
            height: Math.round(printed.height),
          })}
        </span>
        <span>{translate('logoPrintSizeHint')}</span>
      </figcaption>
    </figure>
  )
}
