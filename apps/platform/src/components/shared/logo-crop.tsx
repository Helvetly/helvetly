'use client'
import { numberLocale } from '@helvetly/i18n'
import { Button } from '@helvetly/ui/components/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@helvetly/ui/components/dialog'
import { InlineError } from '@helvetly/ui/components/inline-error'
import { Slider } from '@helvetly/ui/components/slider'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import type { CropArea } from '@helvetly/ui/lib/photo'
import { cn } from '@helvetly/ui/lib/utils'
import { LoaderCircle, Maximize2, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import Cropper from 'react-easy-crop'

import { errorMessage } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { LOGO_MAX_BYTES, logoProblem } from '@/lib/invoices'
import {
  belowPrintFloor,
  cropWorkspaceLogo,
  documentZoom,
  documentZoomRange,
  imageSize,
  isWholePicture,
  LOGO_MAX_SIDE,
  LOGO_MIN_SIDE,
  normalizeLogo,
  renderDocumentLogo,
  sizeProblem,
  sameCrop,
  sniffFormat,
  startCrop,
  svgSize,
  wholeCrop,
  workspaceCropTooSmall,
  zoomCrop,
  type DocumentCrop,
  type LogoFormat,
} from '@/lib/logo-crop'

import { DocumentLogoFrame, DocumentLogoPreview } from './document-logo-frame'

const MIN_ZOOM = 1
const MAX_ZOOM = 4
const ZOOM_STEP = 0.1
// The − and + buttons zoom the document logo by this factor.
const DOCUMENT_ZOOM_FACTOR = 1.25
// The document zoom read out, 100 % being the whole picture fitted.
const zoomPercent = new Intl.NumberFormat(numberLocale, {
  style: 'percent',
  maximumFractionDigits: 0,
})
/** A zoom's place on the slider's log scale, in whole steps (aria-valuenow takes no exponent notation). */
const track = (zoom: number) => Math.round(Math.log(zoom) * 100)

/** Whether the bytes, not the claimed type, are a PNG: the server and the PDF library go by bytes too. */
async function isPngBytes(file: Blob) {
  const head = new DataView(await file.slice(0, 4).arrayBuffer())
  return head.byteLength === 4 && head.getUint32(0) === 0x89504e47
}

export type LogoKind = 'workspace' | 'document'

/**
 * Why a picked file cannot be cropped into a logo (translated), or what it is: the bytes decide the format, and the
 * pixel size comes from its header (an SVG's from what it declares), before anything is decoded.
 */
async function inspect(
  file: File,
): Promise<{ problem: string } | { format: LogoFormat; size: { width: number; height: number } }> {
  const big = logoProblem(file)
  if (big) return { problem: big }
  const format = await sniffFormat(file)
  if (!format) return { problem: translate('useAPNGOrJPEGImage') }
  if (format === 'svg') {
    const size = svgSize(await file.text())
    return size ? { format, size } : { problem: translate('logoSvgDimensionsInvalid') }
  }
  const size = await imageSize(file)
  if (!size || sizeProblem(size.width, size.height) === 'unreadable')
    return { problem: translate('logoUnreadable') }
  if (sizeProblem(size.width, size.height) === 'too-large')
    return { problem: translate('logoTooManyPixels') }
  return { format, size }
}

/** Why a picked file cannot be a logo (translated), or null. */
export async function pickProblem(file: File) {
  const found = await inspect(file)
  return 'problem' in found ? found.problem : null
}

type Picked = { file: File; url: string; origin: Origin }
/** Where the picture comes from: as picked (PNG, JPEG), a static PNG made from a WebP or GIF, or one drawn from an SVG. */
type Origin = 'file' | 'raster' | 'vector'

/** The file to crop (a WebP, GIF or SVG already turned into a PNG) or why there is none. */
export async function prepareLogo(file: File): Promise<{ problem: string } | Omit<Picked, 'url'>> {
  const found = await inspect(file)
  if ('problem' in found) return found
  try {
    const made = await normalizeLogo(file, found.format, found.size)
    const origin = made.vector ? 'vector' : made.file === file ? 'file' : 'raster'
    return { file: made.file, origin }
  } catch {
    return { problem: translate('logoUnreadable') }
  }
}

/**
 * Picks a logo, checks it, frames it in the dialog and uploads the result with `send`; `pickError` is what is wrong
 * with the file picked (shown by the caller next to its picker), `dialog` is what to render. Nothing is sent until
 * the dialog is confirmed.
 */
export function useLogoCrop({
  kind,
  send,
  progress,
  onSaved,
}: {
  kind: LogoKind
  send: (
    file: File,
    handlers: { onSuccess: () => void; onError: (failure: unknown) => void },
  ) => void
  progress: number | null
  onSaved: () => void
}): { pick: (file: File | undefined) => void; pickError: string; dialog: ReactNode } {
  const [picked, setPicked] = useState<Picked | null>(null)
  // Only the latest pick counts: an earlier file may finish being read after a later one was chosen.
  const latest = useRef(0)
  const [pickError, setPickError] = useState('')
  const [uploadError, setUploadError] = useState('')
  const [saving, setSaving] = useState(false)
  // The object URL is made when a file is picked and freed when the dialog closes or the page goes.
  const current = useRef(picked)
  useEffect(() => {
    current.current = picked
  }, [picked])
  useEffect(
    () => () => {
      if (current.current) URL.revokeObjectURL(current.current.url)
    },
    [],
  )

  const pick = (file: File | undefined) => {
    if (!file) return
    const turn = (latest.current += 1)
    void prepareLogo(file).then((prepared) => {
      if (turn !== latest.current) return
      setUploadError('')
      if ('problem' in prepared) setPickError(prepared.problem)
      else {
        setPickError('')
        setPicked({ ...prepared, url: URL.createObjectURL(prepared.file) })
      }
    })
  }
  const close = () => {
    if (picked) URL.revokeObjectURL(picked.url)
    setPicked(null)
    setUploadError('')
  }
  const dialog = picked && (
    <LogoCropDialog
      kind={kind}
      file={picked.file}
      origin={picked.origin}
      url={picked.url}
      saving={saving}
      progress={progress}
      error={uploadError}
      onCancel={close}
      onSave={(logo) => {
        setSaving(true)
        setUploadError('')
        send(new File([logo], picked.file.name, { type: logo.type }), {
          onSuccess: () => {
            setSaving(false)
            close()
            onSaved()
          },
          onError: (failure) => {
            setSaving(false)
            setUploadError(errorMessage(failure))
          },
        })
      }}
    />
  )
  return { pick, pickError, dialog: dialog || null }
}

/**
 * Frames a picked logo before it is saved. The workspace's mark is a square: drag (or arrow keys) and zoom to choose it,
 * saved as a 512 px PNG that keeps its transparency. The document logo is the part inside a fixed 75 : 18 frame (the
 * PDF's whole 75 × 18 mm box): it starts filled by the picture, which is dragged and zoomed behind it, "Fit the whole
 * picture" shows all of it with transparent room, and it is never stretched. Cancelling sends nothing; a failed upload
 * keeps the dialog open so saving again retries it.
 */
export function LogoCropDialog({
  kind,
  file,
  origin = 'file',
  url,
  saving,
  progress,
  error,
  onCancel,
  onSave,
}: {
  kind: LogoKind
  file: File
  /** Where the picture comes from; only a `file` as picked may be sent unchanged (default: as picked). */
  origin?: Origin
  /** An object URL of `file`, owned by the caller. */
  url: string
  saving: boolean
  /** The upload's progress (0–1) while it runs. */
  progress: number | null
  error: string
  onCancel: () => void
  onSave: (logo: Blob) => void
}) {
  const [position, setPosition] = useState({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(MIN_ZOOM)
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null)
  const [area, setArea] = useState<{ percent: CropArea; pixels: CropArea } | null>(null)
  // The frame belongs to the size it was drawn on: a corrected size (an EXIF turn) starts again from the whole picture.
  const [framed, setFramed] = useState<{
    natural: { width: number; height: number }
    crop: DocumentCrop
  } | null>(null)
  const crop = natural && (framed?.natural === natural ? framed.crop : startCrop(natural))
  const [problem, setProblem] = useState('')
  // The resolution refusal is about the current placement, so moving or zooming clears it; the next save checks again.
  const [lowResolution, setLowResolution] = useState('')
  const [encoding, setEncoding] = useState(false)
  const busy = saving || encoding
  const shown = problem || lowResolution || error
  const isDocument = kind === 'document'
  const ready = isDocument ? !!natural : !!area

  // The document logo starts from the file's header size (so nothing waits), and the picture itself corrects it once it
  // decodes: a JPEG turned by its EXIF orientation is decoded with the sides swapped, which the header does not say.
  // The workspace cropper reports its own size once loaded.
  useEffect(() => {
    if (isDocument) void imageSize(file).then((size) => size && setNatural(size))
  }, [isDocument, file])

  const placeDocument = (next: DocumentCrop) => {
    if (natural) setFramed({ natural, crop: next })
    setLowResolution('')
  }
  const zoomTo = (next: number) => {
    setLowResolution('')
    setZoom(next)
  }

  const save = async () => {
    if (!ready || !natural || !crop || busy) return
    setEncoding(true)
    setProblem('')
    try {
      // New uploads keep the printing floor whatever their format, so an untouched PNG does not bypass it either.
      // An SVG is already a fixed raster by now (2048 px on its long side), so it is held to the same floor.
      if (isDocument && belowPrintFloor(crop)) {
        setLowResolution(translate('logoRasterResolutionTooLow'))
        return
      }
      // A PNG already of the box's shape, framed whole, is sent as picked: the same bytes, so a duplicate is found.
      // A JPEG never is, whatever its name or type says: its EXIF turn (the PDF library ignores it) is only applied by decoding and re-encoding it.
      if (
        isDocument &&
        origin === 'file' &&
        file.size <= LOGO_MAX_BYTES &&
        file.type === 'image/png' &&
        Math.max(natural.width, natural.height) <= LOGO_MAX_SIDE &&
        Math.min(natural.width, natural.height) >= LOGO_MIN_SIDE &&
        isWholePicture(natural, crop) &&
        (await isPngBytes(file))
      ) {
        onSave(file)
        return
      }
      const bitmap = await createImageBitmap(file)
      const decoded = { width: bitmap.width, height: bitmap.height }
      // Saved before the picture showed its turned size (EXIF): the frame was drawn on the header's, so take it whole.
      const sameSize = decoded.width === natural.width && decoded.height === natural.height
      try {
        if (!isDocument && area && workspaceCropTooSmall(area.pixels)) {
          setLowResolution(translate('logoRasterResolutionTooLow'))
          return
        }
        const logo =
          !isDocument && area
            ? await cropWorkspaceLogo(bitmap, area.pixels)
            : await renderDocumentLogo(bitmap, decoded, sameSize ? crop : startCrop(decoded))
        if (logo) onSave(logo)
        else setProblem(translate('theLogoCanBeAtMost2MB'))
      } finally {
        bitmap.close()
      }
    } catch (failure) {
      setProblem(errorMessage(failure))
    } finally {
      setEncoding(false)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onCancel()}>
      <DialogContent
        className={cn(
          'max-h-[calc(100dvh-2rem)] overflow-y-auto',
          isDocument ? 'sm:max-w-[min(48rem,calc(100%-2rem))]' : 'sm:max-w-lg',
        )}
      >
        <DialogHeader>
          <DialogTitle>{translate('adjustLogo')}</DialogTitle>
          <DialogDescription>
            {translate(isDocument ? 'logoCropDescription' : 'dragTheLogoToPlaceItAndZoom')}
          </DialogDescription>
        </DialogHeader>
        {isDocument ? (
          natural &&
          crop && (
            <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,1fr)_16rem] md:items-center">
              <div className="grid min-w-0 gap-3">
                <DocumentLogoFrame
                  url={url}
                  natural={natural}
                  crop={crop}
                  disabled={busy}
                  onChange={placeDocument}
                  onDecoded={(size) =>
                    setNatural((current) =>
                      current?.width === size.width && current.height === size.height
                        ? current
                        : size,
                    )
                  }
                  onError={() => setProblem(translate('logoUnreadable'))}
                />
                <DocumentZoom
                  natural={natural}
                  crop={crop}
                  disabled={busy}
                  onChange={placeDocument}
                />
              </div>
              <DocumentLogoPreview url={url} natural={natural} crop={crop} />
            </div>
          )
        ) : (
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_7rem]">
            <div className="relative h-72 overflow-hidden rounded-lg bg-muted">
              <Cropper
                image={url}
                crop={position}
                zoom={zoom}
                minZoom={MIN_ZOOM}
                maxZoom={MAX_ZOOM}
                aspect={1}
                showGrid={false}
                objectFit="cover"
                onCropChange={(next) => {
                  setPosition(next)
                  setLowResolution('')
                }}
                onZoomChange={zoomTo}
                onMediaLoaded={(media) =>
                  setNatural({ width: media.naturalWidth, height: media.naturalHeight })
                }
                onCropComplete={(percent, pixels) => setArea({ percent, pixels })}
                mediaProps={{
                  onError: () => setProblem(translate('logoUnreadable')),
                }}
                cropperProps={{
                  role: 'group',
                  'aria-label': translate('cropAreaDragOrUseTheArrowKeysTo'),
                }}
                classes={{ cropAreaClassName: 'focus-visible:ring-3 focus-visible:ring-ring/50' }}
              />
            </div>
            <figure className="flex items-center gap-3 sm:flex-col sm:items-start sm:pt-2">
              <CropPreview url={url} area={area?.percent} className="size-16 rounded-xl" />
              <CropPreview url={url} area={area?.percent} className="size-8 rounded-lg" />
              <figcaption className="text-body-sm text-muted-foreground">
                {translate('preview')}
              </figcaption>
            </figure>
          </div>
        )}
        {!isDocument && (
          <div className="flex items-center gap-3">
            <ZoomOut aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <Slider
              aria-label={translate('zoom')}
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={ZOOM_STEP}
              value={[zoom]}
              onValueChange={([next]) => next !== undefined && zoomTo(next)}
              disabled={busy}
            />
            <ZoomIn aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </div>
        )}
        {progress !== null && (
          <span className="block h-1 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-primary transition-[width] duration-200"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </span>
        )}
        {shown && (
          <InlineError>
            {error && !problem ? `${translate('logoCouldNotBeUploaded')} ${error}` : shown}
          </InlineError>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
            {translate('cancel')}
          </Button>
          <Button
            type="button"
            disabled={!ready || busy || !!problem || !!lowResolution}
            onClick={() => void save()}
          >
            {busy && (
              <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />
            )}
            {busy ? translate('saving') : error ? translate('retry') : translate('useThisLogo')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The document logo's zoom: − and + buttons around a slider, and "Fit the whole picture". */
function DocumentZoom({
  natural,
  crop,
  disabled,
  onChange,
}: {
  natural: { width: number; height: number }
  crop: DocumentCrop
  disabled: boolean
  onChange: (crop: DocumentCrop) => void
}) {
  const range = documentZoomRange(natural)
  const zoom = documentZoom(natural, crop)
  const fixed = disabled || range.max <= range.min
  const to = (next: number) => onChange(zoomCrop(crop, next, natural))
  const step = (label: string, icon: ReactNode, next: number, off: boolean) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          disabled={fixed || off}
          onClick={() => to(next)}
        >
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex min-w-48 flex-1 items-center gap-1">
        {step(
          translate('zoomOut'),
          <ZoomOut />,
          zoom / DOCUMENT_ZOOM_FACTOR,
          zoom <= range.min + 1e-6,
        )}
        {/* On a log scale, so zooming out (0.2) gets as much of the track as zooming in (up to 10). */}
        <Slider
          aria-label={translate('zoom')}
          aria-valuetext={zoomPercent.format(zoom)}
          min={track(range.min)}
          max={track(range.max)}
          value={[track(zoom)]}
          onValueChange={([next]) => next !== undefined && to(Math.exp(next / 100))}
          disabled={fixed}
          className="mx-1"
        />
        {step(
          translate('zoomIn'),
          <ZoomIn />,
          zoom * DOCUMENT_ZOOM_FACTOR,
          zoom >= range.max - 1e-6,
        )}
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || sameCrop(crop, wholeCrop(natural))}
        onClick={() => onChange(wholeCrop(natural))}
      >
        <Maximize2 />
        {translate('fitWholePicture')}
      </Button>
    </div>
  )
}

/** The workspace crop as it will be saved: on white, so a transparent logo shows as it will in the switcher. */
function CropPreview({
  url,
  area,
  className,
}: {
  url: string
  area: CropArea | undefined
  className: string
}) {
  return (
    <div
      aria-hidden
      className={cn(
        'relative aspect-square shrink-0 overflow-hidden bg-white ring-1 ring-border',
        className,
      )}
    >
      {area && (
        <div
          className="absolute bg-size-[100%_100%]"
          style={{
            backgroundImage: `url(${JSON.stringify(url)})`,
            width: `${10000 / area.width}%`,
            height: `${10000 / area.height}%`,
            left: `${(-100 * area.x) / area.width}%`,
            top: `${(-100 * area.y) / area.height}%`,
          }}
        />
      )}
    </div>
  )
}
