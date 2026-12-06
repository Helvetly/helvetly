'use client'
import { localizedHref } from '@helvetly/i18n'
import type { Action, ActionGroup, ActionMenuSpec } from '@helvetly/ui/components/action-menu'
import { Button } from '@helvetly/ui/components/button'
import { Checkbox } from '@helvetly/ui/components/checkbox'
import { ConfirmDialog } from '@helvetly/ui/components/confirm-dialog'
import { DataTable, listTable, type DataColumn } from '@helvetly/ui/components/data-table'
import { usePageSize } from '@helvetly/ui/lib/table-storage'
import { cn } from '@helvetly/ui/lib/utils'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Ban,
  BookCheck,
  CircleCheck,
  CircleDashed,
  Copy,
  Download,
  FileUp,
  HandCoins,
  PanelRightOpen,
  Paperclip,
  Pencil,
  ReceiptText,
  SearchX,
  Tags,
  Trash2,
  Layers,
  ScanSearch,
  Clock,
  Landmark,
  UserRound,
  type LucideIcon,
} from 'lucide-react'
import { usePathname, useSearchParams } from 'next/navigation'
import { type ComponentProps, memo, type ReactNode, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'

import { ApprovalInbox } from '@/components/approvals/approval-inbox'
import {
  useExportAction,
  FeatureLockNotice,
  lockedAction,
  unlessLocked,
  useFeatureLock,
} from '@/components/billing/feature-lock'
import { toastError } from '@/components/billing/upgrade-prompt'
import { CURRENCY_OPTIONS } from '@/components/clients/fields'
import { activeFilters, ListFilters } from '@/components/data/list-filters'
import { ListSearch, ListToolbar } from '@/components/data/list-toolbar'
import { LoadProblem } from '@/components/data/load-problem'
import {
  PageContextMenu,
  RowContextMenu,
  RowMenuButton,
  type RowMenuSpec,
} from '@/components/data/menus'
import { BulkBar, LoadingRows, State } from '@/components/data/table-page'
import { ExpenseCategoriesSheet } from '@/components/expenses/expense-categories-sheet'
import { handOffImport } from '@/components/import/hand-off'
import { useImportDrawer } from '@/components/import/import-button'
import { ImportDrawer } from '@/components/import/import-drawer'
import { DropOverlay, EmptyImportActions, useImportDrop } from '@/components/import/page-drop'
import { PageHeader } from '@/components/shell/page-header'
import { SwissScopeNotice } from '@/components/swiss-scope-notice'
import { isApprovalRequired, toastApprovalRequired } from '@/lib/approvals'
import { deductionCategoryLabel } from '@/lib/deduction-categories'
import { categoryLabel } from '@/lib/expense-categories'
import {
  canManageExpenses,
  expensesApi,
  exportIdsUrl,
  exportUrl,
  listParamsToQuery,
  expenseListQuery,
  parseListParams,
  useBulkExpenses,
  useDeleteExpense,
  useExpenseAction,
  useExpenseCategories,
  useExpenseList,
  useExpenseSummary,
  type BulkAction,
  type Expense,
  type ListParams,
  type SortField,
  type View,
  expenseQuery,
} from '@/lib/expenses'
import { translate } from '@/lib/i18n'
import { formatDay, formatMoney } from '@/lib/invoices'
import { oneValue, type QueryField } from '@/lib/list-query'
import { useCan } from '@/lib/permissions'
import { privateFileUploads } from '@/lib/private-file'
import { usePrefetch, useSession } from '@/lib/queries'
import { setUrlQuery } from '@/lib/url-query'
import { useListPageBounds } from '@/lib/use-list-page-bounds'
import { useStableCallback } from '@/lib/use-stable-callback'

import { ExpenseBadge } from './expense-bits'
import { ExpenseDetail, VoidDialog, type ExpenseCommand } from './expense-detail'
import { ExpenseForm } from './expense-form'
import { ExpenseKpis } from './expense-kpis'
import { PrivateDeductionsSheet } from './private-deductions-sheet'

const VIEWS: { label: string; icon: LucideIcon; view: View }[] = [
  { label: translate('all'), icon: Layers, view: 'all' },
  { label: translate('toReview'), icon: ScanSearch, view: 'review' },
  { label: translate('unpaid'), icon: Clock, view: 'unpaid' },
  { label: translate('toReimburse'), icon: HandCoins, view: 'reimburse' },
  { label: translate('void2'), icon: Ban, view: 'void' },
  { label: translate('privateLabel'), icon: UserRound, view: 'private' },
]

/** Which list sort each sortable column asks for. */
const SORTS: Partial<Record<string, SortField>> = {
  number: 'number',
  supplier: 'supplier',
  date: 'document_date',
  total: 'total',
}

const BULK_DONE: Record<BulkAction, string> = {
  book: 'booked',
  mark_paid: translate('markedPaid'),
  mark_unpaid: translate('markedUnpaid'),
  mark_reimbursed: translate('markedReimbursed'),
  delete: 'deleted',
}

/** The expenses list: server-side search, filters, sort and paging, all kept in the URL. */
export function ExpensesPage() {
  const pathname = usePathname()
  const query = useSearchParams()
  const [pageSize, setPageSize] = usePageSize('expenses')
  const params = { ...parseListParams(query), pageSize }
  const openId = query.get('id')
  const session = useSession().data
  const privateWorkspace = session?.workspace.require_private_document_uploads === true
  const canManage = canManageExpenses(session?.role)
  const canWrite = useCan('write:expenses')
  const lock = useFeatureLock('expenses')
  const importLock = useFeatureLock('ai_import')
  // a plan without expenses keeps the ones there are readable, but adds none
  const canAdd = canWrite && !lock

  const [search, setSearch] = useState(params.search)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [form, setForm] = useState<{ expense?: Expense } | null>(null)
  const [deleting, setDeleting] = useState<{ ids: string[]; expense?: Expense } | null>(null)
  const [voiding, setVoiding] = useState<Expense | null>(null)
  const [deductions, setDeductions] = useState(false)

  const list = useExpenseList(params)
  const queryFields = useQueryFields()
  const prefetch = usePrefetch(expenseQuery)
  const summary = useExpenseSummary()
  // The plain first page (shared with the list's own query when nothing is filtered).
  const unfiltered = useQuery(expenseListQuery(parseListParams(new URLSearchParams())))
  const bulk = useBulkExpenses()
  const remove = useDeleteExpense()
  const queryClient = useQueryClient()
  const book = useExpenseAction((id: string) => expensesApi.book(id))
  const duplicate = useExpenseAction((id: string) => expensesApi.duplicate(id))
  const voidIt = useExpenseAction(({ id, reason }: { id: string; reason: string }) =>
    expensesApi.void(id, reason),
  )

  const navigate = (next: URLSearchParams) => {
    setUrlQuery(pathname, next)
  }
  const update = (change: Partial<ListParams>) =>
    navigate(listParamsToQuery({ ...params, page: 1, ...change }, query))
  const openExpense = (id: string | null) => {
    const next = new URLSearchParams(query)
    if (id) next.set('id', id)
    else next.delete('id')
    navigate(next)
  }

  useEffect(() => {
    if (search === params.search) return
    const timer = setTimeout(() => update({ search }), 300)
    return () => clearTimeout(timer)
  })

  // "New expense" from Quick Actions arrives as ?new=1, which stays until the form closes.
  const isNew = query.get('new') === '1'
  const formState = form ?? (isNew ? {} : null)
  const closeForm = () => {
    setForm(null)
    if (!isNew) return
    const next = new URLSearchParams(query)
    next.delete('new')
    navigate(next)
  }

  const rows = list.data?.data ?? []
  useListPageBounds(params.page, list, (page) => update({ page }))
  const meta = list.data?.meta
  const filtered = Boolean(params.search) || activeFilters(queryFields, params) > 0
  // A workspace without expenses gets the welcome, not a band of zeros.
  const empty = rows.length === 0 && Boolean(list.data) && !filtered && params.view === 'all'
  // Whether the workspace has any expense at all, whatever is typed in the filters: the figures show only then, and
  // not while that is still unknown, so an empty workspace never sees a flash of zeros.
  const hasExpenses = (unfiltered.data?.data.length ?? 0) > 0
  const viewIndex = VIEWS.findIndex((entry) => entry.view === params.view)
  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.id))
  const toggleRow = (id: string) =>
    setSelected((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const command = (name: ExpenseCommand, expense: Expense) => {
    if (name === 'edit') setForm({ expense })
    if (name === 'delete') setDeleting({ ids: [expense.id], expense })
    if (name === 'void') setVoiding(expense)
    if (name === 'mark_paid' || name === 'mark_unpaid' || name === 'mark_reimbursed')
      runBulk(name, [expense.id])
    if (name === 'book')
      book.mutate(expense.id, {
        onSuccess: (saved) => toast.success(translate('expenseBooked', { number: saved.number })),
        onError: (error) =>
          isApprovalRequired(error)
            ? toastApprovalRequired(queryClient, expense.id, 'expenses')
            : toastError(error),
      })
    if (name === 'duplicate')
      duplicate.mutate(expense.id, {
        onSuccess: (copy) => {
          toast.success(translate('copiedAsDraft', { number: copy.number }))
          openExpense(copy.id)
        },
        onError: toastError,
      })
  }

  const runBulk = (action: BulkAction, ids = [...selected]) =>
    bulk.mutate(
      { ids, action },
      {
        onSuccess: ({ updated, skipped }) => {
          const noun = updated === 1 ? 'expense' : 'expenses'
          if (updated) toast.success(`${updated} ${noun} ${BULK_DONE[action]}.`)
          if (skipped.length)
            toast.warning(
              translate('skipped', {
                length: skipped.length,
                value2: [...new Set(skipped.map((skip) => skip.reason))].join(' '),
              }),
            )
          // Only what was acted on leaves the selection: a single row's action keeps the rest.
          setSelected((current) => new Set([...current].filter((id) => !ids.includes(id))))
          if (action === 'delete' && ids.includes(openId ?? '')) openExpense(null)
        },
        onError: toastError,
      },
    )

  const confirmDelete = (approved: boolean) => {
    const targets = deleting
    setDeleting(null)
    if (!approved || !targets) return
    if (targets.expense) {
      const target = targets.expense
      remove.mutate(target.id, {
        onSuccess: () => {
          toast.success(translate('draftDeleted', { number: target.number }))
          setSelected((current) => new Set([...current].filter((id) => id !== target.id)))
          if (target.id === openId) openExpense(null)
        },
        onError: toastError,
      })
    } else runBulk('delete', targets.ids)
  }

  // Receipts go through the AI import: read into drafts that are reviewed in its drawer, then land in "To review".
  const importDrawer = useImportDrawer()
  const [managingCategories, setManagingCategories] = useState(false)
  const importReceipts = privateWorkspace
    ? () => window.location.assign('/expenses/snapshot?import=1')
    : importDrawer.open
  // Dropping a file anywhere on the page reads it (not while a drawer is open).
  const dropping = useImportDrop('expenses', canAdd && !privateWorkspace && !formState && !openId)

  const exportLock = useFeatureLock('data_export')
  // Rows of another page can be selected too: their state is unknown, so their actions stay.
  const selectedRows = rows.filter((row) => selected.has(row.id))
  const unseen = selectedRows.length < selected.size
  // Private deductions are never booked or paid: only export and delete.
  const privateView = params.view === 'private'
  const some = (test: (expense: Expense) => boolean) =>
    !privateView && (unseen || selectedRows.some(test))
  const payment = { label: translate('payment'), icon: <CircleCheck /> }
  const selection = {
    count: selected.size,
    actions: [
      ...(some((expense) => expense.status === 'draft')
        ? [
            {
              label: translate('book2'),
              icon: <BookCheck />,
              onClick: () => runBulk('book'),
              write: true,
            },
          ]
        : []),
      ...(some((expense) => expense.status !== 'void' && expense.payment_status === 'unpaid')
        ? [
            {
              label: translate('markPaid2'),
              icon: <CircleCheck />,
              onClick: () => runBulk('mark_paid'),
              write: true,
              group: payment,
            },
          ]
        : []),
      ...(some((expense) => expense.status !== 'void' && expense.payment_status !== 'unpaid')
        ? [
            {
              label: translate('markUnpaid2'),
              icon: <CircleDashed />,
              onClick: () => runBulk('mark_unpaid'),
              write: true,
              group: payment,
            },
          ]
        : []),
      {
        label: translate('exportCSV'),
        icon: <Download />,
        onClick: unlessLocked(exportLock, () =>
          window.location.assign(exportIdsUrl([...selected])),
        ),
      },
      {
        label: translate('deleteDrafts'),
        icon: <Trash2 />,
        onClick: () => setDeleting({ ids: [...selected] }),
        destructive: true,
        write: true,
      },
    ],
  }
  const exportAction = useExportAction(
    `${translate('exportCSV')}${filtered || params.view !== 'all' ? translate('thisView') : ''}`,
    localizedHref(exportUrl(params)),
  )
  // Import receipts, Export CSV, then the categories after a separator.
  const pageItems: ActionMenuSpec['actions'] = [
    canAdd &&
      (!privateWorkspace || privateFileUploads) && {
        id: 'import',
        group: 'view',
        icon: <FileUp />,
        label: translate(privateWorkspace ? 'privateExpenseCSV' : 'importReceipts'),
        onSelect: importReceipts,
        ...(!privateWorkspace && lockedAction(importLock)),
      },
    exportAction,
    {
      id: 'tax-deductions',
      group: 'view',
      icon: <Landmark />,
      label: translate('taxDeductions'),
      onSelect: () => setDeductions(true),
    },
    canManage && {
      id: 'categories',
      group: 'edit',
      icon: <Tags />,
      label: translate('expenseCategories'),
      onSelect: () => setManagingCategories(true),
    },
  ]
  const access = useMemo(() => ({ canManage, canWrite }), [canManage, canWrite])
  const open = useStableCallback(openExpense)
  const toggle = useStableCallback(toggleRow)
  const run = useStableCallback(command)
  const act = useMemo<RowActions>(
    () => ({ open, toggle, prefetch, command: run }),
    [open, toggle, prefetch, run],
  )
  const columns = useMemo(() => expenseColumns(access, act), [access, act])

  return (
    <>
      <PageHeader
        tabs={VIEWS.map((entry) => entry.label)}
        tabIcons={VIEWS.map((entry) => entry.icon)}
        tabCounts={VIEWS.map((entry) =>
          entry.view !== 'all' && entry.view !== 'void' && entry.view !== 'private'
            ? summary.data?.views[entry.view]
            : undefined,
        )}
        savedViews={false}
        active={viewIndex}
        onSelect={(index) => update({ view: VIEWS[index]?.view ?? 'all' })}
        primary={canAdd ? translate('newExpense') : undefined}
        onPrimary={() => setForm({})}
        menu={pageItems}
      />
      <FeatureLockNotice
        lock={lock}
        kept={translate('expensesYouAlreadyHaveStayAvailableToRead')}
        className="mx-4 mt-4 sm:mx-6"
      />
      <SwissScopeNotice area="expenses" className="mx-4 mt-4 sm:mx-6" />
      <ApprovalInbox doc="expenses" onOpen={openExpense} />
      {!empty && hasExpenses && <ExpenseKpis />}
      {dropping && <DropOverlay title={translate('dropToReadTheseReceiptsIntoDraftExpenses')} />}
      <PageContextMenu
        title={translate('expenses')}
        primary={{ label: translate('newExpense'), onSelect: () => setForm({}) }}
        actions={pageItems}
        views={{
          tabs: VIEWS.map((entry) => entry.label),
          active: viewIndex,
          onSelect: (index) => update({ view: VIEWS[index]?.view ?? 'all' }),
        }}
        selectAll={
          rows.length && !allSelected
            ? { onSelect: () => setSelected(new Set(rows.map((row) => row.id))) }
            : undefined
        }
        onRefresh={() => void list.refetch()}
      >
        <div className="relative flex flex-1 flex-col">
          <ListToolbar>
            <ListFilters fields={queryFields} params={params} onChange={update} />
            <ListSearch
              label={translate('searchExpenses')}
              placeholder={translate('searchSupplierDescriptionReferenceOrNumber')}
              value={search}
              onChange={setSearch}
              query={{ fields: queryFields, params, onChange: update }}
            />
          </ListToolbar>

          {list.error ? (
            <LoadProblem
              error={list.error}
              what={translate('yourExpenses')}
              onRetry={() => void list.refetch()}
            />
          ) : !list.data ? (
            <LoadingRows />
          ) : rows.length === 0 ? (
            filtered ? (
              <State
                icon={<SearchX />}
                title={
                  params.search
                    ? translate('noExpensesMatch', { search: params.search })
                    : translate('noExpensesMatchTheseFilters')
                }
                text={translate('tryAnotherSearchOrClearTheFilters')}
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    className="cursor-pointer"
                    onClick={() => {
                      setSearch('')
                      update({ search: '', categories: [], from: '', to: '' })
                    }}
                  >
                    {translate('clearSearchAndFilters')}
                  </Button>
                }
              />
            ) : params.view !== 'all' ? (
              <State
                icon={<CircleCheck />}
                title={EMPTY_VIEW[params.view].title}
                text={EMPTY_VIEW[params.view].text}
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    className="cursor-pointer"
                    onClick={() => update({ view: 'all' })}
                  >
                    {translate('showAllExpenses')}
                  </Button>
                }
              />
            ) : (
              <div className="flex flex-1 items-center justify-center px-6 py-14">
                <div className="grid w-full max-w-md justify-items-center text-center">
                  <span className="mb-5 flex size-14 items-center justify-center rounded-2xl bg-card shadow-[0_10px_30px_-8px_rgb(0_0_0/0.18),0_2px_6px_rgb(0_0_0/0.06)] ring-1 ring-black/[0.04] dark:ring-foreground/10">
                    <ReceiptText className="size-6 stroke-[1.5]" />
                  </span>
                  <p className="text-[17px] font-medium tracking-[-0.01em]">
                    {translate('noExpensesYet')}
                  </p>
                  <p className="mt-1.5 text-sm text-pretty text-muted-foreground">
                    {translate('recordWhatTheBusinessSpendsWithTheReceiptThe')}
                  </p>
                  {canAdd && (
                    <div className="mt-5">
                      {privateWorkspace ? (
                        <div className="flex justify-center gap-2">
                          <Button size="sm" onClick={() => setForm({})}>
                            {translate('addExpense')}
                          </Button>
                          {privateFileUploads && (
                            <Button size="sm" variant="outline" onClick={importReceipts}>
                              {translate('privateExpenseCSV')}
                            </Button>
                          )}
                        </div>
                      ) : (
                        <EmptyImportActions
                          importLabel={translate('importReceipts')}
                          hint={translate('orDropAReceiptAnywhereOnThisPage')}
                          onImport={importReceipts}
                        >
                          <Button size="sm" className="cursor-pointer" onClick={() => setForm({})}>
                            {translate('addExpense')}
                          </Button>
                        </EmptyImportActions>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )
          ) : (
            <div
              className={cn(
                'transition-opacity duration-150',
                list.isPlaceholderData && 'opacity-60',
              )}
            >
              <DataTable
                id="expenses"
                className="hidden @4xl:table"
                columns={columns}
                data={rows}
                getRowId={(expense) => expense.id}
                sorting={{
                  column: Object.keys(SORTS).find((column) => SORTS[column] === params.sort),
                  desc: params.desc,
                  onSort: (column, desc) => {
                    const field = SORTS[column]
                    if (field) update({ sort: field, desc })
                  },
                }}
                selection={{
                  selected,
                  onChange: setSelected,
                  allLabel: translate('selectAllExpensesOnThisPage'),
                  rowLabel: (expense) => translate('selectExpense', { number: expense.number }),
                }}
                onRowClick={(expense) => act.open(expense.id)}
                rowProps={(expense) => ({ onPointerEnter: () => act.prefetch(expense.id) })}
                renderRow={(expense, tr) => (
                  <RowContextMenu
                    menu={expenseMenu(expense, access, () => act.open(expense.id), act.command)}
                    bulk={selected.has(expense.id) ? selection : undefined}
                  >
                    {tr}
                  </RowContextMenu>
                )}
                pagination={
                  meta && {
                    page: meta.page,
                    pageSize,
                    total: meta.total,
                    onChange: (page, size) => {
                      setPageSize(size)
                      update({ page })
                    },
                  }
                }
                footer={
                  <ul className={cn(listTable.list, '@4xl:hidden')}>
                    {rows.map((expense) => (
                      <ExpenseItem
                        key={expense.id}
                        expense={expense}
                        selected={selected.has(expense.id)}
                        bulk={selected.has(expense.id) ? selection : undefined}
                        access={access}
                        act={act}
                      />
                    ))}
                  </ul>
                }
              />
            </div>
          )}

          {selected.size > 0 && (
            <BulkBar
              count={selected.size}
              onClear={() => setSelected(new Set())}
              actions={selection.actions}
            />
          )}
        </div>
      </PageContextMenu>

      {openId && (
        <ExpenseDetail
          key={`detail:${openId}`}
          id={openId}
          canManage={canManage}
          onClose={() => openExpense(null)}
          onCommand={command}
        />
      )}
      {!privateWorkspace && importDrawer.isOpen && (
        <ImportDrawer kind="expenses" onClose={importDrawer.close} />
      )}
      {deductions && <PrivateDeductionsSheet onClose={() => setDeductions(false)} />}
      {managingCategories && (
        <ExpenseCategoriesSheet onClose={() => setManagingCategories(false)} />
      )}
      {formState && (
        <ExpenseForm
          key={`form:${formState.expense?.id ?? 'new'}`}
          expense={formState.expense}
          start={!formState.expense}
          onImport={(files) => {
            // One navigation: the form's ?new=1 goes as the import's ?import=1 comes.
            handOffImport('expenses', files)
            setForm(null)
            const next = new URLSearchParams(query)
            next.delete('new')
            next.set('import', '1')
            navigate(next)
          }}
          onClose={closeForm}
          onSaved={(expense, created) => {
            setForm(null)
            if (!created) return
            const next = new URLSearchParams(query)
            next.delete('new')
            next.set('id', expense.id)
            navigate(next)
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={
            deleting.expense
              ? translate('deleteDraft3', { value1: deleting.expense.number })
              : translate('deleteExpenses', { length: deleting.ids.length })
          }
          body={translate('onlyDraftsAreDeletedBookedExpensesAreKeptAnd')}
          confirmLabel={
            deleting.ids.length === 1
              ? translate('deleteDraft2')
              : translate('delete6', { length: deleting.ids.length })
          }
          tone="destructive"
          onDecide={confirmDelete}
        />
      )}
      {voiding && (
        <VoidDialog
          expense={voiding}
          pending={voidIt.isPending}
          onClose={() => setVoiding(null)}
          onVoid={(reason) =>
            voidIt.mutate(
              { id: voiding.id, reason },
              {
                onSuccess: (saved) => {
                  setVoiding(null)
                  toast.success(translate('expenseVoided', { number: saved.number }))
                },
                onError: toastError,
              },
            )
          }
        />
      )}
    </>
  )
}

const EMPTY_VIEW: Record<Exclude<View, 'all'>, { title: string; text: string }> = {
  review: {
    title: translate('nothingToReview'),
    text: translate('everyDraftIsBookedNewExpensesWaitHereUntil'),
  },
  unpaid: {
    title: translate('everythingIsPaid'),
    text: translate('supplierInvoicesYouStillOweShowUpHereWith'),
  },
  reimburse: {
    title: translate('nothingToPayBack'),
    text: translate('expensesAMemberPaidOutOfPocketWaitHere'),
  },
  void: {
    title: translate('nothingVoided'),
    text: translate('voidedExpensesStayOnRecordHereWithTheReason'),
  },
  private: {
    title: translate('noPrivateDeductionsYet'),
    text: translate('noPrivateDeductionsYetHint'),
  },
}

/** What a writer can do to an expense, for its row's menus and its drawer's "…". */
export function expenseActions(
  expense: Expense,
  canManage: boolean,
  onCommand: (command: ExpenseCommand, expense: Expense) => void,
): Action[] {
  const business = expense.kind === 'business'
  const live = expense.status !== 'void'
  const draft = expense.status === 'draft'
  // A private deduction is never booked, paid or voided: it is only edited, copied or deleted.
  const settles = business && live
  const canVoid = expense.status === 'booked' && canManage
  const action = (
    command: ExpenseCommand,
    group: ActionGroup,
    icon: ReactNode,
    label: string,
    more: Partial<Action> = {},
  ): Action => ({
    id: command,
    group,
    icon,
    label,
    onSelect: () => onCommand(command, expense),
    ...more,
  })
  const paid = expense.payment_status !== 'unpaid'
  return [
    business &&
      draft &&
      action('book', 'status', <BookCheck />, translate('book'), {
        tone: 'success',
        disabled: !expense.is_complete,
      }),
    settles &&
      (paid
        ? action('mark_unpaid', 'status', <CircleDashed />, translate('markUnpaid'))
        : action('mark_paid', 'status', <CircleCheck />, translate('markPaid'), {
            tone: 'success',
          })),
    settles &&
      expense.paid_by_member &&
      !expense.reimbursed_on &&
      action('mark_reimbursed', 'status', <HandCoins />, translate('markReimbursed'), {
        tone: 'success',
      }),
    canVoid && action('void', 'status', <Ban />, translate('void'), { tone: 'destructive' }),
    live && action('edit', 'edit', <Pencil />, translate('edit4')),
    action('duplicate', 'edit', <Copy />, translate('duplicate')),
    draft && action('delete', 'danger', <Trash2 />, translate('deleteDraft')),
  ].filter((entry): entry is Action => Boolean(entry))
}

/** An expense's actions, for its "…" button and its right-click menu. */
function expenseMenu(
  expense: Expense,
  can: { canManage: boolean; canWrite: boolean },
  onOpen: () => void,
  onCommand: (command: ExpenseCommand, expense: Expense) => void,
): RowMenuSpec {
  return {
    header: `#${expense.number} · ${expense.supplier_name ?? translate('noSupplier')}`,
    actions: [
      {
        id: 'open',
        group: 'view',
        icon: <PanelRightOpen />,
        label: translate('openDetails'),
        onSelect: onOpen,
      },
      ...(can.canWrite ? expenseActions(expense, can.canManage, onCommand) : []),
    ],
  }
}

/** The search's field terms: `category:`, and the receipt date's `from:` and `to:`. */
function useQueryFields(): QueryField<ListParams>[] {
  const categories = useExpenseCategories()
  return [
    {
      id: 'category',
      label: translate('category'),
      type: 'enum',
      values: categories.data?.map((category) => ({
        value: category.id,
        label: categoryLabel(category),
      })),
      placeholder: translate('anyCategory'),
      get: (params) => params.categories,
      set: (ids) => ({ categories: ids }),
    },
    {
      id: 'from',
      label: translate('from'),
      type: 'date',
      placeholder: translate('anyDate'),
      until: 'to',
      ...oneValue(
        (params) => params.from,
        (from) => ({ from: from ?? '' }),
      ),
    },
    {
      id: 'to',
      label: translate('to3'),
      type: 'date',
      ...oneValue(
        (params) => params.to,
        (to) => ({ to: to ?? '' }),
      ),
    },
    {
      id: 'currency',
      label: translate('currency'),
      type: 'enum',
      values: CURRENCY_OPTIONS,
      placeholder: translate('anyCurrency'),
      get: (params) => params.currencies,
      set: (currencies) => ({ currencies }),
    },
    {
      id: 'min',
      label: translate('minAmount'),
      type: 'number',
      placeholder: translate('minAmount'),
      until: 'max',
      ...oneValue(
        (params) => params.totalMin,
        (totalMin) => ({ totalMin }),
      ),
    },
    {
      id: 'max',
      label: translate('maxAmount'),
      type: 'number',
      ...oneValue(
        (params) => params.totalMax,
        (totalMax) => ({ totalMax }),
      ),
    },
    {
      id: 'receipt',
      label: translate('receipt'),
      type: 'enum',
      values: [
        { value: 'attached', label: translate('withReceipt') },
        { value: 'missing', label: translate('withoutReceipt') },
      ],
      placeholder: translate('anyReceipt'),
      ...oneValue(
        (params) => params.receipt,
        (receipt) => ({
          receipt: receipt === 'attached' || receipt === 'missing' ? receipt : null,
        }),
      ),
    },
  ]
}

type RowProps = {
  expense: Expense
  selected: boolean
  bulk: ComponentProps<typeof RowContextMenu>['bulk']
  access: { canManage: boolean; canWrite: boolean }
  act: RowActions
}

/** Stable across the page's renders, so opening a drawer re-renders no row. */
type RowActions = {
  open: (id: string) => void
  toggle: (id: string) => void
  prefetch: (id: string) => void
  command: (name: ExpenseCommand, expense: Expense) => void
}

function expenseColumns(access: RowProps['access'], act: RowActions): DataColumn<Expense>[] {
  return [
    {
      id: 'number',
      header: translate('no'),
      size: 72,
      minSize: 56,
      sortable: true,
      sortDescFirst: true,
      className: 'font-code text-muted-foreground',
      cell: (expense) => `#${expense.number}`,
    },
    {
      id: 'supplier',
      header: translate('supplier'),
      flex: true,
      sortable: true,
      cell: (expense) => (
        <span className="grid min-w-0 leading-tight">
          <span className="truncate" title={expense.supplier_name ?? undefined}>
            {expense.supplier_name ?? (
              <span className="text-muted-foreground">{translate('noSupplier')}</span>
            )}
          </span>
          {expense.description && (
            <span
              className="truncate text-caption text-muted-foreground"
              title={expense.description}
            >
              {expense.description}
            </span>
          )}
        </span>
      ),
    },
    {
      id: 'category',
      header: translate('category'),
      size: 200,
      minSize: 112,
      showFrom: 1100,
      cell: (expense) =>
        expense.deduction_category ? (
          <span className="truncate">{deductionCategoryLabel(expense.deduction_category)}</span>
        ) : expense.category ? (
          <span className="grid min-w-0 leading-tight">
            <span className="truncate" title={categoryLabel(expense.category)}>
              {categoryLabel(expense.category)}
            </span>
            <span className="text-caption text-muted-foreground tabular-nums">
              {expense.category.account_code}
            </span>
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      id: 'date',
      header: translate('date'),
      size: 124,
      minSize: 100,
      sortable: true,
      sortDescFirst: true,
      className: 'text-muted-foreground tabular-nums',
      cell: (expense) => (expense.document_date ? formatDay(expense.document_date) : '—'),
    },
    {
      id: 'total',
      header: translate('amount'),
      size: 150,
      minSize: 100,
      sortable: true,
      sortDescFirst: true,
      align: 'right',
      cell: (expense) => formatMoney(expense.total, expense.currency),
    },
    {
      id: 'status',
      header: translate('status'),
      size: 132,
      cell: (expense) => <ExpenseBadge expense={expense} />,
    },
    {
      id: 'receipt',
      header: translate('receipt'),
      size: 76,
      cell: (expense) =>
        expense.receipts_count > 0 ? (
          <span
            className="inline-flex items-center gap-1 text-caption text-muted-foreground tabular-nums"
            title={translate('receiptsAttached2')}
          >
            <Paperclip className="size-3.5" /> {expense.receipts_count}
          </span>
        ) : expense.receipt_missing_reason ? (
          <span
            className="text-caption text-muted-foreground"
            title={expense.receipt_missing_reason}
          >
            {translate('substitute')}
          </span>
        ) : (
          <span
            className="inline-flex items-center gap-1 text-caption text-[#a05c5c] dark:text-rose-300"
            title={translate('noReceiptYet')}
          >
            <CircleDashed className="size-3.5" />
            {translate('none3')}
          </span>
        ),
    },
    {
      id: 'actions',
      header: translate('actions'),
      headerContent: <span className="sr-only">{translate('actions')}</span>,
      size: 48,
      cell: (expense) => (
        <RowMenuButton
          label={translate('actionsForExpense', { number: expense.number })}
          menu={expenseMenu(expense, access, () => act.open(expense.id), act.command)}
        />
      ),
    },
  ]
}

const ExpenseItem = memo(function ExpenseItem({ expense, selected, bulk, access, act }: RowProps) {
  const menu = expenseMenu(expense, access, () => act.open(expense.id), act.command)
  return (
    <RowContextMenu menu={menu} bulk={bulk}>
      <li
        data-selected={selected || undefined}
        onPointerEnter={() => act.prefetch(expense.id)}
        className={listTable.item}
      >
        <Checkbox
          aria-label={translate('selectExpense', { number: expense.number })}
          className="cursor-pointer bg-card"
          checked={selected}
          onCheckedChange={() => act.toggle(expense.id)}
        />
        <button
          type="button"
          onClick={() => act.open(expense.id)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
        >
          <span className="grid min-w-0 flex-1 leading-snug">
            <span className="truncate text-[15px]">
              {expense.supplier_name ?? translate('noSupplier')}
            </span>
            <span className="truncate text-[13px] text-muted-foreground">
              {[
                expense.document_date && formatDay(expense.document_date),
                expense.deduction_category
                  ? deductionCategoryLabel(expense.deduction_category)
                  : expense.category && categoryLabel(expense.category),
              ]
                .filter(Boolean)
                .join(' · ') || `#${expense.number}`}
            </span>
          </span>
          <span className="grid shrink-0 justify-items-end gap-1">
            <span className="text-[14px] whitespace-nowrap tabular-nums">
              {formatMoney(expense.total, expense.currency)}
            </span>
            <ExpenseBadge expense={expense} />
          </span>
        </button>
      </li>
    </RowContextMenu>
  )
})
