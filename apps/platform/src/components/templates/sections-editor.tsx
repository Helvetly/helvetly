'use client'
import { Button } from '@helvetly/ui/components/button'
import { Callout } from '@helvetly/ui/components/callout'
import { FormField } from '@helvetly/ui/components/form-field'
import { Input } from '@helvetly/ui/components/input'
import { Textarea } from '@helvetly/ui/components/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { Plus, Trash2 } from 'lucide-react'
import { useEffect, useId, useMemo } from 'react'

import { translate } from '@/lib/i18n'
import type { ContractClause, ContractWarning } from '@/lib/templates'

/** A section as edited: its key keeps the row while headings and texts change. */
export type Keyed = ContractClause & { key: string }

let nextKey = 0
export const keyed = (clause: ContractClause): Keyed => ({ ...clause, key: `section-${nextKey++}` })

/** The text a person reviews: a title, an introduction and numbered sections. */
export type EditedText = { title: string; intro: string; clauses: Keyed[] }

/** The base64 PDF as a URL the viewer can load; revoked when it changes. */
export function usePdfUrl(base64: string | null) {
  const url = useMemo(() => {
    if (!base64) return null
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
    return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
  }, [base64])
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url])
  return url
}

/**
 * The AI's text as reviewed: what to check, the title, the introduction and each section, editable inline, sections
 * removed or added. Contracts from quotes and new documents with AI share it.
 */
export function SectionsEditor<T extends EditedText>({
  value,
  onChange,
  warnings,
  describe,
}: {
  value: T
  onChange: (next: T) => void
  warnings: ContractWarning[]
  describe: (warning: ContractWarning) => string
}) {
  const id = useId()
  const setClause = (index: number, clause: Keyed) =>
    onChange({ ...value, clauses: value.clauses.map((old, at) => (at === index ? clause : old)) })
  return (
    <>
      {warnings.length > 0 && (
        <Callout tone="warning" title={translate('checkTheseDetails')}>
          <ul className="grid gap-0.5">
            {warnings.map((warning) => (
              <li key={`${warning.kind}:${warning.clause}:${warning.text}`}>
                {warning.clause >= 0 &&
                  `${translate('sectionN', { number: warning.clause + 1 })}: `}
                {describe(warning)}
              </li>
            ))}
          </ul>
        </Callout>
      )}
      <FormField id={`${id}-title`} label={translate('title')} required>
        <Input
          id={`${id}-title`}
          value={value.title}
          maxLength={200}
          onChange={(event) => onChange({ ...value, title: event.target.value })}
        />
      </FormField>
      <FormField id={`${id}-intro`} label={translate('introduction')}>
        <Textarea
          id={`${id}-intro`}
          value={value.intro}
          rows={2}
          maxLength={4000}
          onChange={(event) => onChange({ ...value, intro: event.target.value })}
        />
      </FormField>
      <ol className="grid gap-4">
        {value.clauses.map((clause, index) => (
          <li
            key={clause.key}
            aria-label={translate('sectionN', { number: index + 1 })}
            className="grid gap-2 rounded-xl border p-3"
          >
            <div className="flex items-center gap-2">
              <span className="w-6 shrink-0 text-body-sm text-muted-foreground tabular-nums">
                {index + 1}.
              </span>
              <Input
                aria-label={translate('sectionHeading', { number: index + 1 })}
                value={clause.heading}
                maxLength={200}
                onChange={(event) => setClause(index, { ...clause, heading: event.target.value })}
              />
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={translate('removeSection')}
                    onClick={() =>
                      onChange({
                        ...value,
                        clauses: value.clauses.filter((_, at) => at !== index),
                      })
                    }
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{translate('removeSection')}</TooltipContent>
              </Tooltip>
            </div>
            <Textarea
              aria-label={translate('sectionText', { number: index + 1 })}
              value={clause.body}
              rows={4}
              maxLength={8000}
              onChange={(event) => setClause(index, { ...clause, body: event.target.value })}
            />
          </li>
        ))}
      </ol>
      <Button
        variant="outline"
        size="sm"
        className="w-fit gap-1.5"
        disabled={value.clauses.length >= 40}
        onClick={() =>
          onChange({ ...value, clauses: [...value.clauses, keyed({ heading: '', body: '' })] })
        }
      >
        <Plus className="size-3.5" />
        {translate('addSection')}
      </Button>
      <p className="text-caption text-muted-foreground">{translate('notLegalAdviceNote')}</p>
    </>
  )
}
