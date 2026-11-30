'use client'

import { Button } from '@helvetly/ui/components/button'
import { FieldError, InlineError } from '@helvetly/ui/components/inline-error'
import { Input } from '@helvetly/ui/components/input'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@helvetly/ui/components/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { Settings2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { apiFieldErrors } from '@/components/section-form'
import { errorMessage } from '@/lib/api'
import { translate } from '@/lib/i18n'
import {
  DEFAULT_TYPE_CODES,
  exampleNumber,
  TYPE_CODE_KINDS,
  today,
  typeCodeErrors,
  useSaveInvoiceSettings,
  type NumberFormat,
  type TypeCodeKind,
  type TypeCodes,
} from '@/lib/invoices'

/** The cog beside Document type: what {TYPE} prints per kind, each with the number it would make today.
 * Saved on its own; issued numbers keep their codes. */
export function TypeCodesEditor({ format, saved }: { format: NumberFormat; saved?: TypeCodes }) {
  const save = useSaveInvoiceSettings()
  const [open, setOpen] = useState(false)
  const [codes, setCodes] = useState<TypeCodes>({ ...DEFAULT_TYPE_CODES, ...saved })
  const [serverErrors, setServerErrors] = useState<Partial<Record<TypeCodeKind, string>>>({})
  const [failed, setFailed] = useState<string | null>(null)
  const errors = { ...serverErrors, ...typeCodeErrors(codes) }
  const sample = format.includes('{TYPE}') ? format : '{YYYY}/{TYPE}/{NNN}'
  const date = today()

  const onOpenChange = (next: boolean) => {
    if (next) {
      setCodes({ ...DEFAULT_TYPE_CODES, ...saved })
      setServerErrors({})
      setFailed(null)
    }
    setOpen(next)
  }
  const submit = () => {
    if (Object.keys(typeCodeErrors(codes)).length > 0) return
    save.mutate(
      { type_codes: codes },
      {
        onSuccess: () => {
          setOpen(false)
          toast.success(translate('typeCodesSaved'))
        },
        onError: (error) => {
          const fields = apiFieldErrors(error)
          const byKind = Object.fromEntries(
            TYPE_CODE_KINDS.flatMap(({ kind }) => {
              const message = fields?.[`type_codes.${kind}`]
              return message ? [[kind, message]] : []
            }),
          )
          setServerErrors(byKind)
          setFailed(Object.keys(byKind).length > 0 ? null : errorMessage(error))
        },
      },
    )
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="icon-xs"
              aria-label={translate('typeCodes')}
            >
              <Settings2 />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{translate('typeCodes')}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="grid w-[min(380px,calc(100vw-2rem))] gap-3">
        <PopoverHeader>
          <PopoverTitle>{translate('typeCodes')}</PopoverTitle>
          <PopoverDescription>{translate('typeCodesHelp')}</PopoverDescription>
        </PopoverHeader>
        <form
          className="grid gap-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <ul className="grid gap-2">
            {TYPE_CODE_KINDS.map(({ kind, label }) => {
              const error = errors[kind]
              const id = `type-code-${kind}`
              return (
                <li
                  key={kind}
                  className="grid grid-cols-[minmax(0,1fr)_5.5rem] items-center gap-x-3"
                >
                  <div className="min-w-0">
                    <label htmlFor={id} className="block truncate text-body-sm">
                      {label()}
                    </label>
                    <span className="font-code block truncate text-xs text-muted-foreground">
                      {exampleNumber(sample, date, 1, kind, codes)}
                    </span>
                  </div>
                  <Input
                    id={id}
                    className="font-code uppercase"
                    value={codes[kind]}
                    maxLength={6}
                    spellCheck={false}
                    autoComplete="off"
                    aria-invalid={Boolean(error) || undefined}
                    aria-describedby={error ? `${id}-error` : undefined}
                    onChange={(event) => {
                      const code = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')
                      setCodes((current) => ({ ...current, [kind]: code }))
                      setServerErrors((current) => ({ ...current, [kind]: undefined }))
                    }}
                  />
                  {error && (
                    <FieldError id={`${id}-error`} role="alert" className="col-span-2">
                      {error}
                    </FieldError>
                  )}
                </li>
              )
            })}
          </ul>
          {failed && <InlineError>{failed}</InlineError>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              {translate('cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={save.isPending}>
              {save.isPending ? translate('saving') : translate('save').trim()}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}
