import type { ReactNode } from 'react'

/** A settings section: its title and one line of help on the left, its card on the right; stacked on phones. */
export function SettingsRow({
  id,
  title,
  help,
  children,
}: {
  id: string
  title: string
  help: string
  children: ReactNode
}) {
  return (
    <section
      aria-labelledby={id}
      className="grid gap-3 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-10"
    >
      <div className="grid content-start gap-1 lg:pt-6">
        <h2 id={id} className="text-title-sm font-medium">
          {title}
        </h2>
        <p className="text-body-sm text-pretty text-muted-foreground">{help}</p>
      </div>
      {children}
    </section>
  )
}
