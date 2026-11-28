'use client'
import { describedBy, FormField } from '@helvetly/ui/components/form-field'
import { cn } from '@helvetly/ui/lib/utils'
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'

import { api } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { ibanInfo } from '@/lib/invoices'

export type BankValues = { iban: string; bank_name: string; bic: string }
type BankDetails = Pick<BankValues, 'bank_name' | 'bic'>
const detailFields = ['bank_name', 'bic'] as const
const swissBban = /^(\d{5})[A-Z0-9]{12}$/
// SWIFT IBAN Registry: the first group is the national bank identifier.
const bankCodeByCountry: Partial<Record<string, RegExp>> = {
  BE: /^(\d{3})\d{9}$/,
  CH: swissBban,
  CZ: /^(\d{4})\d{16}$/,
  DE: /^(\d{8})\d{10}$/,
  ES: /^(\d{4})\d{16}$/,
  FR: /^(\d{5})\d{5}[A-Z0-9]{11}\d{2}$/,
  LI: swissBban,
  MT: /^([A-Z]{4})\d{5}[A-Z0-9]{18}$/,
  SI: /^(\d{5})\d{10}$/,
  SK: /^(\d{4})\d{16}$/,
}

/**
 * IBAN over the whole row, bank name and BIC side by side: the company's bank details in onboarding and
 * Settings → Documents. Fragments of FormFields, so a settings section's grid places them (`width`) and
 * a plain two-column grid does too (the IBAN spans it).
 */
export function BankFields({
  idPrefix,
  values,
  errors,
  required,
  disabled,
  inputClassName,
  ibanStatus,
  onChange,
}: {
  idPrefix: string
  values: BankValues
  errors: Partial<Record<keyof BankValues, string>>
  required?: boolean
  disabled?: boolean
  inputClassName: string
  /** Live feedback under the IBAN; when given (even empty) its line is always reserved. */
  ibanStatus?: ReactNode
  onChange: (patch: Partial<BankValues>) => void
}) {
  const [editedIban, setEditedIban] = useState(false)
  const [detected, setDetected] = useState<{ key: string; values: Partial<BankDetails> }>()
  const iban = values.iban.replace(/\s/g, '').toUpperCase()
  const country = iban.slice(0, 2)
  const bankCode = bankCodeByCountry[country]?.exec(iban.slice(4))?.[1]
  const lookupKey = bankCode && ibanInfo(iban).valid ? country + bankCode : ''
  const showDetection =
    detected?.key === lookupKey &&
    detailFields.some((field) => values[field] && values[field] === detected.values[field])

  const applyDetection = useEffectEvent((key: string, bank: BankDetails) => {
    if (key !== lookupKey || disabled) return
    const patch: Partial<BankDetails> = {}
    for (const field of detailFields) {
      if (values[field] !== '' && values[field] !== detected?.values[field]) continue
      const value = field === 'bank_name' && bank[field].length > 100 ? '' : bank[field]
      if (values[field] !== value) patch[field] = value
    }
    if (Object.keys(patch).length) {
      onChange(patch)
      setDetected({ key, values: { ...detected?.values, ...patch } })
    } else if (detected) {
      setDetected({ ...detected, key })
    }
  })

  useEffect(() => {
    if (!editedIban || disabled || !lookupKey) return
    const controller = new AbortController()
    void api.lookupBank(lookupKey.slice(0, 2), lookupKey.slice(2), controller.signal).then(
      ({ data }) => {
        if (data && !controller.signal.aborted) applyDetection(lookupKey, data)
      },
      () => {
        // A failed lookup leaves the fields available for manual entry.
      },
    )
    return () => controller.abort()
  }, [disabled, editedIban, lookupKey])

  const editDetails = (field: keyof BankDetails, value: string) => {
    setDetected(
      (current) => current && { ...current, values: { ...current.values, [field]: undefined } },
    )
    onChange({ [field]: value })
  }

  const id = (field: keyof BankValues) => `${idPrefix}-${field}`
  const code = cn(inputClassName, 'font-code tracking-wide')
  return (
    <>
      <FormField
        id={id('iban')}
        label="IBAN"
        required={required}
        error={errors.iban}
        tip={translate('ibanTip')}
        mark={
          <output htmlFor={id('iban')} className="text-xs font-normal text-muted-foreground">
            {showDetection && translate('detectedFromIban')}
          </output>
        }
        // The line is kept while empty, so the IBAN's status appearing never moves the fields below it.
        status={ibanStatus !== undefined && <span className="block min-h-4">{ibanStatus}</span>}
        width="full"
        className="sm:col-span-2"
      >
        <input
          {...describedBy(id('iban'), errors.iban)}
          className={code}
          value={values.iban}
          maxLength={42}
          placeholder="CH58 0900 0000 0001 2345 6"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          onChange={(event) => {
            setEditedIban(true)
            onChange({ iban: event.target.value.toUpperCase() })
          }}
          onBlur={(event) => {
            const info = ibanInfo(event.target.value)
            if (info.valid) onChange({ iban: info.formatted })
          }}
        />
      </FormField>
      <FormField
        id={id('bank_name')}
        label={translate('bankName')}
        error={errors.bank_name}
        tip={translate('bankNameTip')}
        width="md"
      >
        <input
          {...describedBy(id('bank_name'), errors.bank_name)}
          className={inputClassName}
          value={values.bank_name}
          maxLength={100}
          placeholder="PostFinance AG"
          autoComplete="off"
          disabled={disabled}
          onChange={(event) => editDetails('bank_name', event.target.value)}
        />
      </FormField>
      <FormField
        id={id('bic')}
        label="BIC / SWIFT"
        error={errors.bic}
        tip={translate('bicTip')}
        width="md"
      >
        <input
          {...describedBy(id('bic'), errors.bic)}
          className={code}
          value={values.bic}
          maxLength={14}
          placeholder="POFICHBEXXX"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          onChange={(event) => editDetails('bic', event.target.value.toUpperCase())}
        />
      </FormField>
    </>
  )
}
