'use client'
import { cn } from '@helvetly/ui/lib/utils'
import Image from 'next/image'
import { useState } from 'react'

import { initialsOf } from '@/components/initials'

/**
 * A workspace's mark: its own logo when it has one, else the initial on a dark tile. The initial also stands in
 * when the image cannot load. The tile keeps its size either way, so nothing around it moves.
 */
export function WorkspaceMark({
  name,
  logoUrl,
  className,
}: {
  name: string
  logoUrl?: string | null
  className?: string
}) {
  // A new URL (a replaced logo) gets a fresh try.
  const [failed, setFailed] = useState<string | null>(null)
  const logo = logoUrl && failed !== logoUrl ? logoUrl : null
  return (
    <span
      aria-hidden
      // The letter keeps its colour on the tile: menu items recolour a child on hover.
      className={cn(
        // `--mark-r` is the frame's radius; the logo's is 1px less, so the corners stay concentric around the gap.
        'relative flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-(--mark-r) text-body font-semibold [--mark-r:var(--radius-lg)]',
        logo
          ? // The gap is the muted surface, so a logo on white still reads as framed.
            'bg-muted p-px ring-1 ring-black/10 dark:ring-white/15'
          : 'bg-primary text-primary-foreground! shadow-elevation-1',
        className,
      )}
    >
      {logo ? (
        // Sized by the frame's padding box, not "fill": a "fill" image in an absolutely placed box rendered 0 px high.
        <Image
          src={logo}
          alt=""
          width={64}
          height={64}
          unoptimized
          className="size-full rounded-[calc(var(--mark-r)-1px)] object-cover"
          onError={() => setFailed(logo)}
        />
      ) : (
        initialsOf(name).slice(0, 1) || '?'
      )}
    </span>
  )
}
