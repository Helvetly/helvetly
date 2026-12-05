'use client'
import { Button } from '@helvetly/ui/components/button'
import { Combobox } from '@helvetly/ui/components/combobox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@helvetly/ui/components/dialog'
import { FormField } from '@helvetly/ui/components/form-field'
import { InlineError } from '@helvetly/ui/components/inline-error'
import { Segmented } from '@helvetly/ui/components/segmented'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { useState } from 'react'

import { deductionCategoryOptions, isDeductionCategory } from '@/lib/deduction-categories'
import { useSaveExpense, type Expense, type ExpenseKind } from '@/lib/expenses'
import { translate } from '@/lib/i18n'
import { useInvoiceSettings, today as workspaceToday } from '@/lib/invoices'
import { useSession } from '@/lib/queries'

import { ExpenseCategoryField } from './expense-category-field'
import { toInput, valuesFromExpense, withKind } from './expense-form-model'

/**
 * Business expense or private deduction, switched in one place in the drawer. Only a draft switches: a booked
 * expense is in the books. The switch asks only for what the other kind needs (its category); the API moves the
 * receipts between Expenses and Tax Documents in the same save.
 */
export function ExpenseKindToggle({ expense }: { expense: Expense }) {
  const [target, setTarget] = useState<ExpenseKind | null>(null)
  const draft = expense.status === 'draft'
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={draft ? undefined : 0} className="inline-flex">
            <Segmented
              size="sm"
              label={translate('expenseKind')}
              value={expense.kind}
              disabled={!draft}
              options={[
                { value: 'business', label: translate('kindBusiness') },
                { value: 'private', label: translate('kindPrivate') },
              ]}
              onChange={(kind) => kind !== expense.kind && setTarget(kind)}
            />
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-72">
          {draft ? translate('expenseKindTip') : translate('expenseKindLocked')}
        </TooltipContent>
      </Tooltip>
      {target && <KindDialog expense={expense} kind={target} onClose={() => setTarget(null)} />}
    </>
  )
}

function KindDialog({
  expense,
  kind,
  onClose,
}: {
  expense: Expense
  kind: ExpenseKind
  onClose: () => void
}) {
  const settings = useInvoiceSettings().data
  const userId = useSession().data?.user.id
  const save = useSaveExpense()
  const [category, setCategory] = useState('')
  const [missing, setMissing] = useState(false)
  const toPrivate = kind === 'private'
  const year = (expense.document_date ?? workspaceToday()).slice(0, 4)
  const vatRate = (settings?.vat_registered ?? true) ? (settings?.default_vat_rate ?? '8.1') : '0'

  const submit = () => {
    if (!category) {
      setMissing(true)
      return
    }
    const values = withKind(valuesFromExpense(expense), kind, vatRate)
    const input = toInput(
      toPrivate
        ? { ...values, deduction_category: isDeductionCategory(category) ? category : '' }
        : { ...values, category_id: category },
      { userId, baseCurrency: expense.base.currency, booked: false },
    )
    save.mutate({ id: expense.id, input }, { onSuccess: onClose })
  }

  const field = 'expense-kind-category'
  const error =
    missing && !category
      ? translate(toPrivate ? 'chooseADeductionCategory' : 'chooseACategory')
      : undefined
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {toPrivate ? translate('makePrivateTitle') : translate('makeBusinessTitle')}
          </DialogTitle>
          <DialogDescription>
            {toPrivate
              ? translate('makePrivateText', { year })
              : translate('makeBusinessText', { year })}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <FormField
            id={field}
            label={toPrivate ? translate('deductionCategory') : translate('category')}
            error={error}
            required
          >
            {toPrivate ? (
              <Combobox
                id={field}
                value={category}
                options={deductionCategoryOptions(settings?.seller?.country)}
                placeholder={translate('chooseACategory')}
                invalid={Boolean(error)}
                onChange={setCategory}
              />
            ) : (
              <ExpenseCategoryField
                id={field}
                value={category}
                invalid={Boolean(error)}
                onChange={setCategory}
              />
            )}
          </FormField>
          {save.error && <InlineError>{save.error.message}</InlineError>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
              {translate('cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {toPrivate ? translate('makePrivate') : translate('makeBusiness')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
