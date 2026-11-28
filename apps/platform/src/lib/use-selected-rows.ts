import { useMemo, useState, type SetStateAction } from 'react'

/** Keep the records behind a cross-page selection so bulk actions can use their status and ID. */
export function useSelectedRows<T extends { id: string }>(rows: readonly T[]) {
  const [saved, setSaved] = useState<ReadonlyMap<string, T>>(() => new Map())
  const visible = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows])
  const selected = useMemo(() => new Set(saved.keys()), [saved])

  // Remember a refreshed status when its page is visited and later left again.
  const latest = useMemo(() => {
    let updated: Map<string, T> | undefined
    for (const [id, savedRow] of saved) {
      const row = visible.get(id)
      if (row && row !== savedRow) {
        updated ??= new Map(saved)
        updated.set(id, row)
      }
    }
    return updated ?? saved
  }, [saved, visible])
  if (latest !== saved) setSaved(latest)

  const setSelected = (change: SetStateAction<ReadonlySet<string>>) => {
    setSaved((current) => {
      const ids = typeof change === 'function' ? change(new Set(current.keys())) : change
      const next = new Map<string, T>()
      for (const id of ids) {
        const row = visible.get(id) ?? current.get(id)
        if (row) next.set(id, row)
      }
      return next
    })
  }
  const toggleRow = (id: string) =>
    setSelected((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  return { selected, selectedRows: [...latest.values()], setSelected, toggleRow }
}
