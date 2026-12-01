'use client'
import { locale } from '@helvetly/i18n'
import { Button } from '@helvetly/ui/components/button'
import { Callout } from '@helvetly/ui/components/callout'
import { FormField } from '@helvetly/ui/components/form-field'
import { Input } from '@helvetly/ui/components/input'
import { Loader } from '@helvetly/ui/components/loader'
import { Textarea } from '@helvetly/ui/components/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import {
  Award,
  BellRing,
  ChartColumn,
  ClipboardList,
  FilePlus,
  FileSignature,
  FileText,
  FileX,
  Handshake,
  Loader2,
  Lock,
  Mail,
  Plus,
  Receipt,
  RefreshCw,
  Scale,
  ScrollText,
  Send,
  ShieldCheck,
  Sparkles,
  Stamp,
  UserCheck,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useState } from 'react'

import { useAIApproval } from '@/components/ai/ai-approval'
import { AIBudgetUsedUp } from '@/components/ai/ai-budget'
import { NativeSelect } from '@/components/clients/fields'
import { PdfView } from '@/components/invoices/pdf-view'
import { LawSelect } from '@/components/quotes/contract-writer'
import { PdfPicker } from '@/components/signatures/pdf-parts'
import { ClientPicker } from '@/components/templates/fill-parts'
import {
  keyed,
  SectionsEditor,
  usePdfUrl,
  type EditedText,
} from '@/components/templates/sections-editor'
import { failed, Single, Split, StepTitle, WizardSheet } from '@/components/wizard-sheet'
import { useAI } from '@/lib/ai'
import {
  aiDocumentsApi,
  aiTypeLabel,
  aiWarningText,
  detailsProblem,
  groupTypes,
  useAIDocumentTypes,
  type AIDocumentInput,
  type AIDocumentText,
} from '@/lib/ai-documents'
import { peopleWith, type Client, type Language } from '@/lib/clients'
import { translate } from '@/lib/i18n'
import {
  contractLanguage,
  useTemplateMutation,
  type ContractWarning,
  type Generated,
} from '@/lib/templates'

type Stage = 'type' | 'details' | 'review' | 'save'
const STAGES: Stage[] = ['type', 'details', 'review', 'save']
const STAGE_LABELS: Record<Stage, string> = {
  type: translate('aiDocStepType'),
  details: translate('aiDocStepDetails'),
  review: translate('review'),
  save: translate('save'),
}

const ICONS: Record<string, LucideIcon> = {
  contract: ScrollText,
  nda: Lock,
  engagement_letter: Handshake,
  power_of_attorney: Stamp,
  consent_form: UserCheck,
  proposal: Send,
  client_letter: Mail,
  payment_reminder: BellRing,
  termination_letter: FileX,
  invoice_cover_letter: Receipt,
  terms: Scale,
  privacy_policy: ShieldCheck,
  meeting_minutes: ClipboardList,
  report: ChartColumn,
  certificate: Award,
  other: FilePlus,
}

const LANGUAGE_NAMES: Record<Language, () => string> = {
  de: () => translate('deutsch'),
  fr: () => translate('franAis'),
  it: () => translate('italiano'),
  en: () => translate('english'),
}

type Chosen = { client: Client; participant: string }

const toInput = (
  type: string | null,
  language: Language,
  governingLaw: string,
  clients: Chosen[],
): AIDocumentInput => ({
  type: type ?? '',
  language,
  governing_law: governingLaw,
  clients: clients.map(({ client, participant }) => ({
    client_id: client.id,
    ...(participant && { participant_id: participant }),
  })),
})

const text = (draft: EditedText): AIDocumentText => ({
  title: draft.title,
  intro: draft.intro,
  clauses: draft.clauses.map(({ heading, body }) => ({ heading, body })),
})

/**
 * "New document with AI…" from Documents: a type, a description (with optional reference documents whose style to
 * follow, clients whose details to use, the language and, for legal types, the governing law), the AI's text reviewed
 * beside the printed preview, then saved: in the first client's folder, else in the folder Documents was in.
 */
export function AIDocumentDrawer({
  folderId,
  folderName,
  onClose,
  onSaved,
  onSign,
  onOpen,
}: {
  folderId: string | null
  /** The folder's name, for where it is saved without a client; null is the top level. */
  folderName: string | null
  onClose: () => void
  onSaved?: (made: Generated) => void
  /** "Send for signature" once saved. */
  onSign: (id: string) => void
  onOpen: (id: string) => void
}) {
  const ai = useAI()
  const { ensure } = useAIApproval()
  const catalogue = useAIDocumentTypes()
  const [stage, setStage] = useState<Stage>('type')
  const [typeId, setTypeId] = useState<string | null>(null)
  const type = catalogue.data?.types.find((one) => one.id === typeId) ?? null
  const [description, setDescription] = useState('')
  const [references, setReferences] = useState<{ id: string; name: string }[]>([])
  const [picking, setPicking] = useState(false)
  const [clients, setClients] = useState<Chosen[]>([])
  const [language, setLanguage] = useState<Language>(contractLanguage(locale))
  const [lawCode, setLawCode] = useState<string | null>(null)
  const law = lawCode ?? catalogue.data?.law.default.code ?? ''
  const [draft, setDraft] = useState<EditedText | null>(null)
  const [warnings, setWarnings] = useState<ContractWarning[]>([])
  const [change, setChange] = useState('')
  const [writing, setWriting] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const [saved, setSaved] = useState<Generated | null>(null)
  const [tried, setTried] = useState(false)
  const pdfUrl = usePdfUrl(preview)
  const step = STAGES.indexOf(stage)
  const create = useTemplateMutation(aiDocumentsApi.create)

  const legal = type?.legal ?? false
  const input = toInput(typeId, language, legal ? law : '', clients)
  const [year] = useState(() => new Date().getFullYear())
  const request = draft && { ...input, ...text(draft), folder_id: folderId }

  // The printed document follows the edits, a moment after the last one.
  useEffect(() => {
    if (!draft || !draft.title.trim() || draft.clauses.length === 0) return
    let current = true
    const timer = setTimeout(() => {
      const body = toInput(typeId, language, legal ? law : '', clients)
      aiDocumentsApi.preview({ ...body, ...text(draft), folder_id: null }).then(
        ({ data }) => current && setPreview(data.pdf),
        (error: unknown) => current && failed(translate('aiDocCouldNotPreview'), error),
      )
    }, 600)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [draft, typeId, language, legal, law, clients])

  const problem =
    stage === 'type'
      ? type
        ? null
        : translate('aiDocChooseAType')
      : stage === 'details'
        ? ai.usedUp
          ? translate('aiBudgetUsedUp')
          : detailsProblem(description)
        : stage === 'review' && draft && (!draft.title.trim() || draft.clauses.length === 0)
          ? translate('aiDocNeedsTitleAndSection')
          : null

  const write = async (withChange: boolean) => {
    if (!(await ensure())) return false
    setWriting(true)
    try {
      const written = await aiDocumentsApi.draft({
        ...input,
        description: description.trim(),
        reference_ids: references.map((one) => one.id),
        ...(withChange && draft && { draft: text(draft), change: change.trim() }),
      })
      setDraft({ title: written.title, intro: written.intro, clauses: written.clauses.map(keyed) })
      setWarnings(written.warnings)
      setChange('')
      return true
    } catch (error) {
      failed(translate('aiDocCouldNotWrite'), error)
      return false
    } finally {
      setWriting(false)
    }
  }

  // Anything the text is written from changed: the next "Next" writes it again.
  const restart = () => {
    setDraft(null)
    setPreview(null)
  }

  const next = async () => {
    setTried(true)
    if (problem) return
    setTried(false)
    if (stage === 'details' && !draft && !(await write(false))) return
    setStage(STAGES[step + 1] ?? stage)
  }

  const save = () => {
    if (!request) return
    create.mutate(request, {
      onSuccess: ({ data }) => {
        setSaved(data)
        onSaved?.(data)
      },
      onError: (error) => failed(translate('aiDocCouldNotSave'), error),
    })
  }

  const printed = pdfUrl ? (
    <PdfView key={pdfUrl} src={pdfUrl} title={draft?.title ?? ''} className="absolute inset-0" />
  ) : (
    <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-body-sm text-muted-foreground">
      {draft ? (
        <>
          <Loader2 className="mr-2 size-4 animate-spin" />
          {translate('preparingThePreview')}
        </>
      ) : (
        translate('aiDocPrintedHere')
      )}
    </div>
  )
  const where =
    clients.length > 0
      ? translate('aiDocSavedForClient', {
          client: clients[0]?.client.name ?? '',
          year,
          others: clients.length - 1,
        })
      : translate('aiDocSavedInFolder', { folder: folderName ?? translate('allFiles') })

  return (
    <WizardSheet
      icon={<Sparkles />}
      title={draft?.title.trim() || translate('aiDocNewDocument')}
      steps={STAGES.map((at) => STAGE_LABELS[at])}
      step={step}
      onStep={(to) => {
        const target = STAGES[to]
        if (!target || saved) return
        if (to <= step || (target === 'details' && type) || draft) setStage(target)
      }}
      dirty={!saved && (description.trim() !== '' || draft !== null)}
      busy={writing || create.isPending}
      discardTitle={translate('discardThisDocument')}
      onClose={onClose}
      status={type ? aiTypeLabel(type.id) : translate('aiDocNewDocument')}
      error={tried ? problem : null}
      // Choosing the type has nothing to print yet: only the choice, in a narrower sheet.
      narrow={stage === 'type'}
      action={
        saved ? (
          <Button className="cursor-pointer" onClick={onClose}>
            {translate('done')}
          </Button>
        ) : stage === 'save' ? (
          <Button className="cursor-pointer gap-1.5" disabled={create.isPending} onClick={save}>
            {create.isPending && <Loader2 className="size-4 animate-spin" />}
            {translate('saveToDocuments')}
          </Button>
        ) : (
          <Button className="cursor-pointer gap-1.5" disabled={writing} onClick={() => void next()}>
            {writing && <Loader2 className="size-4 animate-spin" />}
            {writing ? translate('aiDocWriting') : translate('next2')}
          </Button>
        )
      }
    >
      {stage === 'type' && (
        <Single>
          <StepTitle title={translate('aiDocWhatKind')} text={translate('aiDocWhatKindText')} />
          {catalogue.isError ? (
            <Callout tone="danger" title={translate('aiDocCouldNotLoadTypes')}>
              <Button variant="outline" size="sm" onClick={() => void catalogue.refetch()}>
                {translate('tryAgain')}
              </Button>
            </Callout>
          ) : !catalogue.data ? (
            <Loader className="min-h-32" />
          ) : (
            groupTypes(catalogue.data.types).map((group) => (
              <section key={group.group} className="grid gap-2" aria-label={group.label}>
                <h3 className="text-body-sm font-medium text-muted-foreground">{group.label}</h3>
                <div className="grid gap-2 min-[420px]:grid-cols-2 sm:grid-cols-3">
                  {group.types.map((one) => {
                    const Icon = ICONS[one.id] ?? FileText
                    return (
                      <button
                        key={one.id}
                        type="button"
                        aria-pressed={typeId === one.id}
                        onClick={() => {
                          setTypeId(one.id)
                          restart()
                        }}
                        title={aiTypeLabel(one.id)}
                        // Every tile two lines high, so the rows line up; a label never takes more than two.
                        className="flex min-h-16 cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-body-sm font-medium transition-colors hover:bg-foreground/[0.03] aria-pressed:border-brand-solid/60 aria-pressed:bg-brand-solid/[0.06]"
                      >
                        <Icon className="size-4 shrink-0 stroke-[1.75] text-muted-foreground" />
                        <span data-slot="type-label" className="line-clamp-2 min-w-0 hyphens-auto">
                          {aiTypeLabel(one.id)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>
            ))
          )}
        </Single>
      )}
      {stage === 'details' && (
        <Split preview={printed}>
          <StepTitle
            title={translate('aiDocDescribeTitle')}
            text={translate('aiDocDescribeText', { type: aiTypeLabel(typeId ?? '') })}
          />
          <FormField id="ai-doc-description" label={translate('aiDocDescribeLabel')} required>
            <Textarea
              id="ai-doc-description"
              value={description}
              rows={6}
              maxLength={4000}
              placeholder={translate('aiDocDescribePlaceholder')}
              onChange={(event) => {
                setDescription(event.target.value)
                restart()
              }}
            />
          </FormField>
          <FormField
            id="ai-doc-references"
            label={translate('aiDocReferenceStyle')}
            tip={translate('aiDocReferenceStyleTip')}
          >
            <div className="grid gap-2">
              <Chips
                items={references.map((one) => ({ id: one.id, label: one.name }))}
                onRemove={(id) => {
                  setReferences(references.filter((one) => one.id !== id))
                  restart()
                }}
              />
              {picking ? (
                <PdfPicker
                  document={null}
                  folderId={folderId}
                  onChoose={(file) => {
                    if (!references.some((one) => one.id === file.id))
                      setReferences([...references, { id: file.id, name: file.name }])
                    setPicking(false)
                    restart()
                  }}
                />
              ) : (
                references.length < 3 && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-fit cursor-pointer gap-1.5"
                    onClick={() => setPicking(true)}
                  >
                    <Plus className="size-3.5" />
                    {translate('aiDocAddReference')}
                  </Button>
                )
              )}
            </div>
          </FormField>
          <FormField
            id="ai-doc-clients"
            label={translate('aiDocClients')}
            tip={translate('aiDocClientsTip')}
          >
            <div className="grid gap-2">
              {clients.map(({ client, participant }) => {
                const participants = client.is_company ? peopleWith(client, 'participant') : []
                return (
                  <div key={client.id} className="grid gap-2 rounded-xl border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-body-sm font-medium">{client.name}</span>
                      <RemoveButton
                        label={translate('aiDocRemoveItem', { name: client.name })}
                        onClick={() => {
                          setClients(clients.filter((one) => one.client.id !== client.id))
                          restart()
                        }}
                      />
                    </div>
                    {participants.length > 0 && (
                      <NativeSelect
                        aria-label={translate('aiDocParticipantFor', { client: client.name })}
                        value={participant}
                        onChange={(event) => {
                          setClients(
                            clients.map((one) =>
                              one.client.id === client.id
                                ? { ...one, participant: event.target.value }
                                : one,
                            ),
                          )
                          restart()
                        }}
                      >
                        <option value="">{translate('aiDocTheCompanyItself')}</option>
                        {participants.map((person) => (
                          <option key={person.id} value={person.id}>
                            {person.name}
                          </option>
                        ))}
                      </NativeSelect>
                    )}
                  </div>
                )
              })}
              {clients.length < 10 && (
                <ClientPicker
                  selected={null}
                  onPick={(client) => {
                    if (!clients.some((one) => one.client.id === client.id))
                      setClients([...clients, { client, participant: '' }])
                    restart()
                  }}
                />
              )}
            </div>
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="ai-doc-language" label={translate('language')}>
              <NativeSelect
                id="ai-doc-language"
                value={language}
                onChange={(event) => {
                  setLanguage(contractLanguage(event.target.value))
                  restart()
                }}
              >
                {(Object.keys(LANGUAGE_NAMES) as Language[]).map((code) => (
                  <option key={code} value={code}>
                    {LANGUAGE_NAMES[code]()}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            {type?.legal && (
              <FormField
                id="contract-law"
                label={translate('governingLaw')}
                tip={translate('governingLawTip')}
              >
                <LawSelect
                  options={catalogue.data?.law.options ?? []}
                  value={law}
                  onChange={(code) => {
                    setLawCode(code)
                    restart()
                  }}
                />
              </FormField>
            )}
          </div>
          {ai.usedUp && (
            <Callout tone="warning" title={translate('aiBudgetUsedUpTitle')}>
              <AIBudgetUsedUp />
            </Callout>
          )}
        </Split>
      )}
      {stage === 'review' && draft && (
        <Split preview={printed}>
          <StepTitle title={translate('aiDocReviewTitle')} text={translate('aiDocReviewText')} />
          <div className="flex items-start gap-2">
            <Input
              aria-label={translate('aiDocChange')}
              placeholder={translate('aiDocChangePlaceholder')}
              value={change}
              maxLength={2000}
              onChange={(event) => setChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && change.trim() && !writing) void write(true)
              }}
            />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  className="shrink-0 gap-1.5"
                  disabled={writing}
                  onClick={() => void write(change.trim() !== '')}
                >
                  {writing ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="size-3.5" />
                  )}
                  {translate('regenerate')}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{translate('aiDocRegenerateTip')}</TooltipContent>
            </Tooltip>
          </div>
          <SectionsEditor
            value={draft}
            onChange={setDraft}
            warnings={warnings}
            describe={aiWarningText}
          />
        </Split>
      )}
      {stage === 'save' && (
        <Split preview={printed}>
          {saved ? (
            <>
              <StepTitle
                title={translate('aiDocSavedTitle')}
                text={translate('aiDocSavedText', { name: saved.document.name })}
              />
              <div className="grid gap-2">
                {type?.signable && (
                  <Button
                    className="w-fit cursor-pointer gap-1.5"
                    onClick={() => onSign(saved.document.id)}
                  >
                    <FileSignature className="size-4" />
                    {translate('sendForSignature2')}
                  </Button>
                )}
                <Button
                  variant="outline"
                  className="w-fit cursor-pointer gap-1.5"
                  onClick={() => onOpen(saved.document.id)}
                >
                  <FileText className="size-4" />
                  {translate('aiDocOpenDocument')}
                </Button>
              </div>
            </>
          ) : (
            <>
              <StepTitle title={translate('aiDocSaveTitle')} text={where} />
              {type?.signable && (
                <p className="text-body-sm text-muted-foreground">{translate('aiDocSignNext')}</p>
              )}
            </>
          )}
        </Split>
      )}
    </WizardSheet>
  )
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick}>
          <X className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** The chosen reference documents, each removable. */
function Chips({
  items,
  onRemove,
}: {
  items: { id: string; label: string }[]
  onRemove: (id: string) => void
}) {
  if (items.length === 0) return null
  return (
    <ul className="grid gap-1.5">
      {items.map((item) => (
        <li
          key={item.id}
          className="flex items-center gap-2 rounded-lg border py-1 pr-1 pl-2.5 text-body-sm"
        >
          <FileText className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          <RemoveButton
            label={translate('aiDocRemoveItem', { name: item.label })}
            onClick={() => onRemove(item.id)}
          />
        </li>
      ))}
    </ul>
  )
}
