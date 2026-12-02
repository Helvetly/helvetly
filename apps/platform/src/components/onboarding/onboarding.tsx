'use client'
import { locale } from '@helvetly/i18n'
import { Button } from '@helvetly/ui/components/button'
import { Callout } from '@helvetly/ui/components/callout'
import { Checkbox } from '@helvetly/ui/components/checkbox'
import { describedBy, FormField } from '@helvetly/ui/components/form-field'
import { HeidiSparkle } from '@helvetly/ui/components/heidi-mark'
import { FieldError } from '@helvetly/ui/components/inline-error'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from '@helvetly/ui/components/input-group'
import { Kbd } from '@helvetly/ui/components/kbd'
import { LanguageSelect } from '@helvetly/ui/components/language-select'
import { Logo } from '@helvetly/ui/components/logo'
import { Segmented } from '@helvetly/ui/components/segmented'
import { SwitchRow } from '@helvetly/ui/components/switch-row'
import { ThemeToggle } from '@helvetly/ui/components/theme-toggle'
import { cn } from '@helvetly/ui/lib/utils'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  Check,
  FileText,
  FileUp,
  Landmark,
  PartyPopper,
  ReceiptText,
  UserPlus,
  UsersRound,
} from 'lucide-react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

import { LoginShowcase } from '@/components/auth/login-showcase'
import {
  Combobox,
  COUNTRY_OPTIONS,
  CURRENCY_OPTIONS,
  inputClass,
} from '@/components/clients/fields'
import { useHeidi } from '@/components/heidi/heidi-provider'
import { BankFields } from '@/components/settings/bank-fields'
import { HelpTip } from '@/components/settings/help-tip'
import { NumberFormatField } from '@/components/settings/number-format-field'
import { WorkspaceLogoControl } from '@/components/settings/workspace-logo'
import { useUpdateProfile } from '@/lib/account'
import { useAI } from '@/lib/ai'
import { api, ApiError, errorMessage, type Session } from '@/lib/api'
import { PLAN_PICKER_PATH } from '@/lib/billing'
import { translate } from '@/lib/i18n'
import {
  exampleNumber,
  numberFormatError,
  defaultNumberFormat,
  DEFAULT_TERMS_DAYS,
  ibanInfo,
  logoSrc,
  MISSING_LABELS,
  settingsFix,
  useInvoiceSettings,
  today,
  useSaveInvoiceSettings,
  DOC_LANGUAGES,
  type InvoiceSettings,
  unsupportedSellerCountry,
} from '@/lib/invoices'
import {
  legalFormOptions,
  suggestLegalForm,
  useLegalForms,
  type LegalForms,
} from '@/lib/legal-forms'
import { useCan } from '@/lib/permissions'
import { queryKeys, useAuthConfig, useSession } from '@/lib/queries'
import { safeNextPath } from '@/lib/safe'
import { siteUrl } from '@/lib/site'
import { useUpdateWorkspace } from '@/lib/workspaces'

import { InvoicePreview } from './invoice-preview'
import { LogoCard } from './logo-card'
import {
  fieldErrors,
  toSettingsInput,
  uidDigits,
  STEPS,
  validate,
  personNameError,
  workspaceNameError,
  callName,
  suggestedWorkspaceName,
  MAX_PERSON_NAME,
  MAX_WORKSPACE_NAME,
  valuesFrom,
  vatSuffix,
  type StepId,
  type Values,
} from './onboarding-model'
import { TypedWelcomeTitle } from './welcome-intro'

type Errors = Partial<Record<string, string>>

// Public-site locales do not extend the languages supported by financial documents.
const interfaceLanguage = DOC_LANGUAGES.find((code) => code === locale)

/** What sign-up calls a new workspace (apps/api/internal/auth/signin.go). */
const DEFAULT_WORKSPACE_NAME = 'My workspace'

/** The /welcome page; the signed-in layout has the session by now. */
export function Welcome() {
  const session = useSession().data
  return session ? <WelcomePage session={session} /> : null
}

/**
 * The welcome at /welcome: a full-screen page shown once per new workspace, the
 * steps on the left, a live invoice on the right. There is no way out but through: a step's own
 * "Skip" only moves on to the next step. The last step requires legal acceptance before continuing
 * (POST /session/onboarded). Each step saves
 * what it has before moving on, so nothing typed is lost. Only a new workspace's owner gets here
 * (GET /session's `onboarded`); invited people never do.
 */
export function WelcomePage({ session }: { session: Session }) {
  const queryClient = useQueryClient()
  const router = useRouter()
  const searchParams = useSearchParams()
  const heidi = useHeidi()
  // The last step's import card needs the installation's AI model (its config, loaded here too: the welcome may open
  // before the shell has it) and write access to documents.
  useAuthConfig()
  const ai = useAI()
  const canImport = useCan('write:documents') && ai.available
  const steps = STEPS
  const [step, setStep] = useState<StepId>('welcome')
  const index = steps.indexOf(step)
  const heading = useRef<HTMLHeadingElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const [chosenTarget, setTarget] = useState<string | null>(null)
  const target = session.plan_choice_required
    ? PLAN_PICKER_PATH
    : (chosenTarget ?? safeNextPath(searchParams.get('next')))

  const settings = useInvoiceSettings()
  const legalForms = useLegalForms().data
  const save = useSaveInvoiceSettings()
  const rename = useUpdateWorkspace()
  const profile = useUpdateProfile()
  // The name the account already has (Google's, the only sign-up that gives one) is offered, first word only,
  // and stays editable; the greeting only uses what the server answered to this person's own entry.
  // What this person typed and the server confirmed survives a reload (this browser only), while it still is the account's name.
  const [restoredName] = useState(() => {
    const kept = readKeptName(session.user.id)
    return kept && kept === session.user.name ? kept : null
  })
  const [nameInput, setNameInput] = useState(() => restoredName ?? callName(session.user.name))
  const [nameError, setNameError] = useState<string>()
  const [confirmedName, setConfirmedName] = useState<string | null>(restoredName)
  // A name already chosen is the starting point, the sign-up placeholder is not. With a name offered from the
  // account, the placeholder becomes a suggestion from it that follows the name field until the workspace
  // field is edited; otherwise it starts blank. Read once, so a refreshed session never resets what was typed.
  const [workspaceFollowsName, setWorkspaceFollowsName] = useState(
    () => session.workspace.name === DEFAULT_WORKSPACE_NAME && nameInput !== '',
  )
  const [workspaceInput, setWorkspaceInput] = useState(() =>
    session.workspace.name === DEFAULT_WORKSPACE_NAME
      ? suggestedWorkspaceName(nameInput)
      : session.workspace.name,
  )
  const [workspaceError, setWorkspaceError] = useState<string>()
  // What the server already has from this step, so a retry after a half-saved attempt repeats only the missing write.
  const savedProfile = useRef<string | null>(restoredName)
  const [edited, setEdited] = useState<Values | null>(null)
  const [errors, setErrors] = useState<Errors>({})
  const values = edited ?? (settings.data ? valuesFrom(settings.data, interfaceLanguage) : null)
  const change = (patch: Partial<Values>) => {
    if (!values) return
    setEdited({ ...values, ...patch })
    setErrors((current) => {
      const next = { ...current }
      for (const key of Object.keys(patch)) delete next[key]
      return next
    })
  }

  const termsVersion = session.onboarding_terms_version
  const [acceptedTermsVersion, setAcceptedTermsVersion] = useState<string>()
  const accepted = Boolean(termsVersion && acceptedTermsVersion === termsVersion)
  const finish = useMutation({ mutationFn: api.finishOnboarding })
  const done = session.onboarded

  useEffect(() => {
    if (done) router.replace(target)
  }, [done, target, router])

  /** Saves the values shown (or only what was edited, unless `always`); false when it couldn't. */
  const persist = async (always: boolean) => {
    if (!values || !settings.data || (!edited && !always)) return true
    const problems: Errors = validate(values, legalForms)
    if (Object.keys(problems).length) {
      setErrors(problems)
      return false
    }
    try {
      await save.mutateAsync(toSettingsInput(settings.data, values))
      setEdited(null)
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) setErrors(fieldErrors(error.details))
      return false
    }
    return true
  }

  // Each step announces itself, the first included: when its keyed container is committed (not a frame later,
  // which can come before it) the scroller starts at the step's top, progress bar included, and focus moves to
  // the new heading, already attached by then.
  const announce = useCallback((node: HTMLDivElement | null) => {
    if (!node) return
    if (scroller.current) scroller.current.scrollTop = 0
    heading.current?.focus()
  }, [])
  const next = () => setStep(steps[Math.min(index + 1, steps.length - 1)] ?? 'done')
  const back = index > 0 ? () => setStep(steps[index - 1] ?? 'welcome') : undefined
  // Focus goes to the first field with an error once the errors are on screen.
  const [invalidTick, setInvalidTick] = useState(0)
  useEffect(() => {
    if (invalidTick) document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [invalidTick])
  // A ref, because a second submit in the same tick still sees the state of the first render.
  const welcomeSaving = useRef(false)
  const [welcomeBusy, setWelcomeBusy] = useState(false)
  const saveWelcome = async () => {
    if (welcomeSaving.current) return
    welcomeSaving.current = true
    setWelcomeBusy(true)
    try {
      await saveWelcomeNames()
    } finally {
      welcomeSaving.current = false
      setWelcomeBusy(false)
    }
  }
  const saveWelcomeNames = async () => {
    const name = nameInput.trim()
    const workspace = workspaceInput.trim()
    const nameProblem = personNameError(name)
    const workspaceProblem = workspaceNameError(workspace)
    setNameError(nameProblem)
    setWorkspaceError(workspaceProblem)
    if (nameProblem || workspaceProblem) {
      setInvalidTick((tick) => tick + 1)
      return
    }
    try {
      if (savedProfile.current !== name) {
        const { data } = await profile.mutateAsync({ name })
        savedProfile.current = name
        setConfirmedName(data.name)
        keepName(session.user.id, data.name)
      }
    } catch (error) {
      // Stays on this step with both inputs as typed.
      if (error instanceof ApiError && error.status === 422)
        setNameError(fieldErrors(error.details).name ?? errorMessage(error))
      setInvalidTick((tick) => tick + 1)
      return
    }
    try {
      if (workspace !== session.workspace.name) await rename.mutateAsync({ name: workspace })
    } catch (error) {
      // The account name is saved; a retry sends only the workspace name.
      setWorkspaceError(errorMessage(error))
      setInvalidTick((tick) => tick + 1)
      return
    }
    next()
  }
  /** On leaving a filled field, its format is checked; an empty one waits for Continue, so tabbing through is quiet. */
  const checkField = (field: string) => {
    if (!values) return
    const problem = Object.entries(validate(values, legalForms)).find(([key]) => key === field)?.[1]
    if (problem) setErrors((current) => ({ ...current, [field]: problem }))
  }
  const saveAndNext = async () => {
    if (save.isPending) return
    if (await persist(true)) next()
    else setInvalidTick((tick) => tick + 1)
  }

  /** Leaves the welcome through one of the last step's actions, keeping what was typed. */
  const leave = async (to?: string, then?: () => void) => {
    if (!accepted || !termsVersion || finish.isPending) return
    // What was typed and can't be saved stays on screen with its errors, rather than being lost.
    if (!(await persist(false))) return
    try {
      await finish.mutateAsync(termsVersion)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'onboarding_terms_changed') {
        setAcceptedTermsVersion(undefined)
      }
      return // shown in the alert; the page stays so the person can try again
    }
    if (to) setTarget(to)
    queryClient.setQueryData<Session>(
      queryKeys.session,
      (old) => old && { ...old, onboarded: true },
    )
    then?.()
  }

  if (done) return null

  const busy = save.isPending || finish.isPending
  const error =
    finish.error ??
    (profile.error && profile.error.status !== 422 ? profile.error : null) ??
    (save.error && save.error.status !== 422 ? save.error : null)
  const errorCode = error instanceof ApiError ? error.code : undefined
  const logo = settings.data ? logoSrc(settings.data) || null : null

  return (
    <div className="grid min-h-svh bg-card lg:h-svh lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)]">
      <div className="flex min-h-0 min-w-0 flex-col px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-8 sm:pt-6">
        <header className="flex min-h-11 items-center gap-2.5 text-[15px] font-semibold tracking-tight">
          <Logo className="size-8" />
          {translate('helvetly')}
        </header>
        <div
          ref={scroller}
          className="flex min-h-0 flex-1 flex-col lg:scroll-py-6 lg:overflow-y-auto lg:overscroll-contain"
        >
          <main className="mx-auto flex w-full max-w-[34rem] flex-1 flex-col pt-8 sm:pt-14 lg:px-1 lg:pt-12 lg:pb-6">
            <Progress index={index} total={steps.length} />
            {error && (
              <Callout tone="danger" role="alert" className="mt-4">
                {errorCode === 'onboarding_terms_changed'
                  ? translate('onboardingTermsReload')
                  : errorCode === 'onboarding_terms_required'
                    ? translate('onboardingTermsRequired')
                    : errorMessage(error)}
              </Callout>
            )}
            <div
              key={step}
              ref={announce}
              data-testid={`onboarding-step-${step}`}
              className="mt-8 duration-300 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2"
            >
              {step === 'welcome' && (
                <WelcomeStep
                  heading={heading}
                  name={confirmedName}
                  input={nameInput}
                  error={nameError}
                  busy={welcomeBusy}
                  workspace={workspaceInput}
                  workspaceError={workspaceError}
                  onInput={(value) => {
                    setNameInput(value)
                    setNameError(undefined)
                    if (workspaceFollowsName) setWorkspaceInput(suggestedWorkspaceName(value))
                  }}
                  onWorkspace={(value) => {
                    setWorkspaceFollowsName(false)
                    setWorkspaceInput(value)
                    setWorkspaceError(undefined)
                  }}
                  onDone={() => void saveWelcome()}
                />
              )}
              {step === 'company' && (
                <CompanyStep
                  heading={heading}
                  values={values}
                  legalForms={legalForms}
                  errors={errors}
                  busy={busy}
                  onChange={change}
                  onCheck={checkField}
                  onBack={back}
                  onDone={() => void saveAndNext()}
                />
              )}
              {step === 'logo' && (
                <LogoStep
                  heading={heading}
                  url={logo}
                  workspace={session.workspace}
                  ready={!!settings.data}
                  onBack={back}
                  onDone={next}
                />
              )}
              {step === 'preferences' && (
                <PreferencesStep
                  heading={heading}
                  values={values}
                  edited={edited !== null}
                  busy={busy}
                  onChange={change}
                  onBack={back}
                  onSkip={next}
                  onDone={() => void saveAndNext()}
                />
              )}
              {step === 'done' && (
                <DoneStep
                  heading={heading}
                  name={confirmedName}
                  choosePlan={Boolean(session.plan_choice_required)}
                  settings={settings.data}
                  busy={busy}
                  accepted={accepted}
                  termsAvailable={Boolean(termsVersion)}
                  onAccept={(checked) =>
                    setAcceptedTermsVersion(checked ? termsVersion : undefined)
                  }
                  onOpen={(href) => void leave(href)}
                  canImport={canImport}
                  onAskHeidi={heidi ? () => void leave(undefined, () => heidi.ask()) : undefined}
                  onClose={() => void leave()}
                />
              )}
            </div>
          </main>
        </div>
        <footer className="mt-4 flex shrink-0 lg:pt-2">
          <ThemeToggle />
        </footer>
      </div>
      {step === 'welcome' ? (
        <LoginShowcase className="m-3 hidden lg:flex" />
      ) : (
        <aside
          aria-label={translate('invoicePreview')}
          className="relative isolate m-3 hidden flex-col items-center justify-center-safe gap-8 overflow-y-auto rounded-2xl border bg-muted/70 bg-[radial-gradient(var(--color-border)_1px,transparent_1px)] [background-size:14px_14px] p-10 lg:flex"
        >
          <div className="grid max-w-sm gap-2 text-center [@media(max-height:46rem)]:hidden">
            <h2 className="text-xl font-semibold tracking-tight">
              {translate('yourFirstInvoice')}
              <span className="text-primary">{translate('takingShape')}</span>
            </h2>
            <p className="text-sm text-balance text-muted-foreground">
              {translate('whatYouFillInOnTheLeftIsWhat')}
            </p>
          </div>
          <InvoicePreview values={values} logo={logo} vat={settings.data} />
        </aside>
      )}
    </div>
  )
}

/** Done, current and upcoming steps as thin bars; the native progress element tells assistive tech. */
function Progress({ index, total }: { index: number; total: number }) {
  return (
    <div className="grid gap-2.5">
      <p className="text-xs font-medium text-muted-foreground">
        {translate('step')}
        {index + 1}
        {translate('of5')}
        {total}
      </p>
      <progress
        className="sr-only"
        aria-label={translate('setupProgress')}
        value={index + 1}
        max={total}
      />
      <div aria-hidden className="flex gap-1.5">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
            <span
              className={cn(
                'block h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none',
                i < index || index === total - 1 ? 'w-full' : i === index ? 'w-1/2' : 'w-0',
              )}
            />
          </span>
        ))}
      </div>
    </div>
  )
}

type HeadingRef = RefObject<HTMLHeadingElement | null>

function StepHeader({
  heading,
  title,
  children,
}: {
  heading: HeadingRef
  title: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="grid gap-2">
      <h1
        ref={heading}
        tabIndex={-1}
        className="text-[28px] leading-tight font-semibold tracking-tight text-balance outline-none sm:text-[32px]"
      >
        {title}
      </h1>
      {children && <p className="text-[15px] text-pretty text-muted-foreground">{children}</p>}
    </div>
  )
}

/** Back on the left; on the right a quiet way past the step, then the one primary action. */
function Actions({
  onBack,
  skip,
  children,
}: {
  onBack?: () => void
  skip?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
      {onBack ? (
        <Button
          size="xl"
          type="button"
          variant="ghost"
          className={cn(bigButton, '-ml-3 px-3')}
          onClick={onBack}
        >
          <ArrowLeft />
          {translate('back')}
        </Button>
      ) : (
        <span />
      )}
      <div className="flex flex-wrap items-center gap-1">
        {skip}
        {children}
      </div>
    </div>
  )
}

function SkipButton({
  onClick,
  children = translate('skip'),
}: {
  onClick: () => void
  children?: ReactNode
}) {
  return (
    <Button
      size="xl"
      type="button"
      variant="ghost"
      className={cn(bigButton, 'text-muted-foreground hover:text-foreground')}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}

const bigButton = 'pointer-coarse:h-11'

function WelcomeStep({
  heading,
  name,
  input,
  error,
  busy,
  workspace,
  workspaceError,
  onInput,
  onWorkspace,
  onDone,
}: {
  heading: HeadingRef
  /** What the server saved for this person's own answer; null until they have given one. */
  name: string | null
  input: string
  error?: string
  busy: boolean
  workspace: string
  workspaceError?: string
  onInput: (value: string) => void
  onWorkspace: (value: string) => void
  onDone: () => void
}) {
  return (
    <div>
      <StepHeader
        heading={heading}
        title={
          <TypedWelcomeTitle
            title={
              name
                ? translate('welcomeToHelvetly2', { name: name })
                : translate('welcomeToHelvetly')
            }
          />
        }
      >
        {translate('aFewQuickStepsToGetYourCompanyReady')}
      </StepHeader>
      <form
        noValidate
        className="mt-8"
        onSubmit={(event) => {
          event.preventDefault()
          onDone()
        }}
      >
        <FormField
          id="onboarding-display-name"
          label={translate('whatShouldWeCallYou')}
          tip={translate('preferredNameHelp')}
          error={error}
          required
        >
          <input
            {...describedBy('onboarding-display-name', error)}
            className={inputClass}
            maxLength={MAX_PERSON_NAME}
            placeholder={translate('onboardingNamePlaceholder')}
            autoComplete="off"
            value={input}
            readOnly={busy}
            onChange={(event) => onInput(event.target.value)}
          />
        </FormField>
        <FormField
          id="onboarding-workspace-name"
          label={translate('workspaceName')}
          tip={translate('workspaceNameHelp')}
          error={workspaceError}
          required
          className="mt-4"
        >
          <input
            {...describedBy('onboarding-workspace-name', workspaceError)}
            className={inputClass}
            maxLength={MAX_WORKSPACE_NAME}
            placeholder={translate('onboardingWorkspacePlaceholder')}
            autoComplete="off"
            value={workspace}
            readOnly={busy}
            onChange={(event) => onWorkspace(event.target.value)}
          />
        </FormField>
        <Actions>
          <Button size="xl" type="submit" className={bigButton} disabled={busy}>
            {busy ? translate('saving') : translate('getStarted')}
            <ArrowRight />
          </Button>
        </Actions>
      </form>
    </div>
  )
}

function CompanyStep({
  heading,
  values,
  legalForms,
  errors,
  busy,
  onChange,
  onCheck,
  onBack,
  onDone,
}: {
  heading: HeadingRef
  values: Values | null
  legalForms: LegalForms | undefined
  errors: Errors
  busy: boolean
  onChange: (patch: Partial<Values>) => void
  onCheck: (field: string) => void
  onBack?: () => void
  onDone: () => void
}) {
  const iban = values ? ibanInfo(values.iban) : { valid: false as const }
  const formOptions = legalFormOptions(legalForms, values?.country ?? 'CH')
  const swissZip = values?.country === 'CH' || values?.country === 'LI'
  // The form follows the name's ending ("… GmbH") until the person picks another one.
  const withName = (name: string): Partial<Values> => {
    if (!values) return { name }
    const before = suggestLegalForm(legalForms, values.country, values.name)
    const following = !values.legal_form || values.legal_form === before
    return following
      ? { name, legal_form: suggestLegalForm(legalForms, values.country, name) ?? '' }
      : { name }
  }
  const text = (
    field: 'name' | 'street' | 'street_number' | 'apt' | 'zip' | 'city',
    maxLength: number,
    placeholder: string,
  ) => (
    <input
      {...describedBy(`onboarding-${field}`, errors[field])}
      className={inputClass}
      maxLength={maxLength}
      placeholder={placeholder}
      inputMode={field === 'zip' && swissZip ? 'numeric' : undefined}
      autoComplete={field === 'apt' ? 'address-line2' : undefined}
      onBlur={(event) => event.target.value.trim() && onCheck(field)}
      value={values?.[field] ?? ''}
      disabled={!values}
      onChange={(event) =>
        onChange(field === 'name' ? withName(event.target.value) : { [field]: event.target.value })
      }
    />
  )
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        onDone()
      }}
    >
      <StepHeader heading={heading} title={translate('yourCompany')}>
        {translate('whoYourInvoicesComeFromFillInWhatYou')}
      </StepHeader>
      <div className="mt-7 grid gap-4">
        <FormField
          id="onboarding-name"
          label={translate('companyName')}
          error={errors.name}
          required
        >
          {text('name', 70, translate('onboardingCompanyPlaceholder'))}
        </FormField>
        <FormField
          id="onboarding-legal_form"
          label={translate('legalForm')}
          error={errors.legal_form}
          required={formOptions.length > 0}
          tip={translate('legalFormTip')}
        >
          <Combobox
            id="onboarding-legal_form"
            value={values?.legal_form ?? ''}
            options={formOptions}
            disabled={!values || formOptions.length === 0}
            placeholder={
              legalForms && formOptions.length === 0
                ? translate('noLegalFormsForThisCountryYet')
                : translate('chooseALegalForm')
            }
            invalid={!!errors.legal_form}
            onChange={(legal_form) => onChange({ legal_form })}
          />
        </FormField>
        {/* Street, number and apartment in one row, as in the client form; only the missing asterisk marks apt optional. */}
        <div className="grid grid-cols-[minmax(0,1fr)_5.5rem_6.5rem] gap-3">
          <FormField
            id="onboarding-street"
            label={translate('street')}
            error={errors.street}
            required
          >
            {text('street', 70, translate('onboardingStreetPlaceholder'))}
          </FormField>
          <FormField
            id="onboarding-street_number"
            label={translate('number')}
            error={errors.street_number}
            required
          >
            {text('street_number', 16, translate('onboardingNumberPlaceholder'))}
          </FormField>
          <FormField id="onboarding-apt" label={translate('aptSuite')} error={errors.apt}>
            {text('apt', 50, translate('onboardingAptPlaceholder'))}
          </FormField>
        </div>
        <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3">
          <FormField
            id="onboarding-zip"
            label={translate('onboardingZip')}
            error={errors.zip}
            required
          >
            {text('zip', 16, translate('onboardingZipPlaceholder'))}
          </FormField>
          <FormField id="onboarding-city" label={translate('city')} error={errors.city} required>
            {text('city', 35, translate('onboardingCityPlaceholder'))}
          </FormField>
        </div>
        <FormField
          id="onboarding-country"
          label={translate('country')}
          error={errors.country ?? unsupportedSellerCountry(values?.country ?? '')}
          required
        >
          <Combobox
            id="onboarding-country"
            value={values?.country ?? 'CH'}
            options={COUNTRY_OPTIONS}
            placeholder={translate('chooseACountry2')}
            invalid={!!(errors.country ?? unsupportedSellerCountry(values?.country ?? ''))}
            onChange={(country) =>
              onChange({
                country,
                legal_form: suggestLegalForm(legalForms, country, values?.name ?? '') ?? '',
                ...presetFor(values, country),
              })
            }
          />
        </FormField>
        {values && (
          <VatCard
            values={values}
            error={errors.vat_number}
            onChange={onChange}
            onCheck={() => onCheck('vat_number')}
          />
        )}
        {/* Bank details: their own block, apart from the address and VAT, as on Settings → Company. */}
        <section
          aria-labelledby="onboarding-bank-title"
          className="mt-2 grid gap-x-3 gap-y-4 border-t pt-6 sm:grid-cols-2"
        >
          <header className="grid gap-1 sm:col-span-2">
            <h2
              id="onboarding-bank-title"
              className="flex items-center gap-2 text-body font-semibold"
            >
              <Landmark
                aria-hidden
                className="size-4 shrink-0 stroke-[1.75] text-muted-foreground"
              />
              {translate('bankDetails')}
            </h2>
            <p className="text-body-sm text-pretty text-muted-foreground">
              {translate('bankDetailsLead')}
            </p>
          </header>
          <BankFields
            idPrefix="onboarding"
            values={values ?? { iban: '', bank_name: '', bic: '' }}
            errors={errors}
            disabled={!values || busy}
            inputClassName={inputClass}
            ibanStatus={
              iban.valid &&
              (iban.qr
                ? translate('aQRIBANInvoicesGetAQRReferenceQRR')
                : translate('invoicesGetACreditorReferenceSCOR'))
            }
            onChange={onChange}
          />
        </section>
      </div>
      <Actions onBack={onBack}>
        <Button size="xl" type="submit" className={bigButton} disabled={busy || !values}>
          {busy ? translate('saving') : translate('continue')} <ArrowRight />
        </Button>
      </Actions>
    </form>
  )
}

/**
 * VAT as one option card, like Settings → Company: the whole card toggles it, and the UID opens
 * inside it. A Swiss UID is typed as its nine digits between "CHE-" and the suffix of the invoice
 * language; any other country's VAT number is typed as it is.
 */
function VatCard({
  values,
  error,
  onChange,
  onCheck,
}: {
  values: Values
  error?: string
  onChange: (patch: Partial<Values>) => void
  /** Checks a typed number once the field is left. */
  onCheck: () => void
}) {
  const on = values.vat_registered
  const swiss = values.country === 'CH' || values.country === 'LI'
  const digits = uidDigits(values.vat_number)
  const shown = digits.match(/.{1,3}/g)?.join('.') ?? ''
  const suffix = vatSuffix(values.language)
  return (
    <div className="grid gap-4">
      <SwitchRow
        id="onboarding-vat"
        className="p-4"
        label={translate('registeredForVAT')}
        description={
          on
            ? translate('invoicesShowYourUIDWithAndVATPerRate', { suffix: suffix })
            : translate('invoicesCarryNoVATThePricesAreTheTotals')
        }
        checked={on}
        onCheckedChange={(vat_registered) => onChange({ vat_registered })}
      />
      {on && (
        <div className="duration-200 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1">
          <FormField
            id="onboarding-vat_number"
            label={swiss ? translate('uidNumber') : translate('vatNumber')}
            error={error}
            required
          >
            {swiss ? (
              <InputGroup>
                <InputGroupAddon>
                  <InputGroupText className="font-code text-foreground">
                    {translate('che2')}
                  </InputGroupText>
                </InputGroupAddon>
                <InputGroupInput
                  {...describedBy('onboarding-vat_number', error)}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="123.456.789"
                  className="font-code"
                  onBlur={(event) => event.target.value.trim() && onCheck()}
                  value={shown}
                  onChange={(event) => {
                    const typed = uidDigits(event.target.value)
                    onChange({
                      vat_number: typed ? `CHE-${typed.match(/.{1,3}/g)?.join('.') ?? ''}` : '',
                    })
                  }}
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupText className="font-code">{suffix}</InputGroupText>
                </InputGroupAddon>
              </InputGroup>
            ) : (
              <input
                {...describedBy('onboarding-vat_number', error)}
                className={cn(inputClass, 'font-code')}
                autoComplete="off"
                placeholder={VAT_EXAMPLES[values.country]}
                onBlur={(event) => event.target.value.trim() && onCheck()}
                value={values.vat_number}
                onChange={(event) => onChange({ vat_number: event.target.value })}
              />
            )}
          </FormField>
        </div>
      )}
    </div>
  )
}

/** What a VAT number looks like where Helvetly's sellers are; elsewhere the field stays without an example. */
const VAT_EXAMPLES: Partial<Record<string, string>> = {
  AT: 'ATU12345678',
  DE: 'DE123456789',
  FR: 'FR12345678901',
  IT: 'IT12345678901',
}

/** The number format follows the country to its usual one while it still is the old country's default; a chosen one stays. */
function presetFor(values: Values | null, country: string): Partial<Values> {
  if (!values || values.number_format !== defaultNumberFormat(values.country)) return {}
  return { number_format: defaultNumberFormat(country) }
}

function LogoStep({
  heading,
  url,
  workspace,
  ready,
  onBack,
  onDone,
}: {
  heading: HeadingRef
  url: string | null
  workspace: Session['workspace']
  ready: boolean
  onBack?: () => void
  onDone: () => void
}) {
  return (
    <div>
      <StepHeader heading={heading} title={translate('addYourLogo')}>
        {translate('itGoesTopLeftOnEveryInvoiceAndCredit')}
      </StepHeader>
      <div className="mt-7 grid gap-6">
        <section className="grid gap-2">
          <LogoLabel help={translate('workspaceLogoHelp')}>{translate('workspaceLogo')}</LogoLabel>
          <WorkspaceLogoControl name={workspace.name} logoUrl={workspace.logo_url} canEdit />
        </section>
        <section className="grid gap-2">
          <LogoLabel help={translate('documentLogoHelp')}>{translate('documentLogo')}</LogoLabel>
          {ready && <LogoCard url={url} />}
        </section>
      </div>
      <Actions onBack={onBack} skip={!url && <SkipButton onClick={onDone} />}>
        <Button size="xl" type="button" className={bigButton} onClick={onDone}>
          {translate('continue2')}
          <ArrowRight />
        </Button>
      </Actions>
    </div>
  )
}

/** A logo's name with its explanation behind a help icon. */
function LogoLabel({ children, help }: { children: string; help: string }) {
  return (
    <span className="flex items-center gap-1.5 text-sm font-medium">
      {children}
      <HelpTip label={children}>{help}</HelpTip>
    </span>
  )
}

/** The presets of the payment terms; any other saved number is shown as Custom. */
const PAYMENT_TERM_PRESETS = [7, 14, 30]

/** A whole number of days from 0 (the invoice date itself) to 365, as the server accepts; null for anything else. */
const parseTermsDays = (text: string) => {
  const trimmed = text.trim()
  const number = /^\d{1,3}$/.test(trimmed) ? Number(trimmed) : null
  return number !== null && number <= 365 ? number : null
}

function PreferencesStep({
  heading,
  values,
  edited,
  busy,
  onChange,
  onBack,
  onSkip,
  onDone,
}: {
  heading: HeadingRef
  values: Values | null
  edited: boolean
  busy: boolean
  onChange: (patch: Partial<Values>) => void
  onBack?: () => void
  onSkip: () => void
  onDone: () => void
}) {
  const days = values?.default_terms_days ?? DEFAULT_TERMS_DAYS
  const numberFormat = values?.number_format ?? '{YYYY}-{NNN}'
  const [formatInvalid, setFormatInvalid] = useState(false)
  const formatError = formatInvalid ? (numberFormatError(numberFormat) ?? undefined) : undefined
  // A saved 10, 60 or any other number is shown as Custom with its value, never rewritten by showing it.
  const [customChosen, setCustomChosen] = useState(false)
  // What is typed in the days field while it is not (yet) a number that can be saved.
  const [typed, setTyped] = useState<string | null>(null)
  const [termsInvalid, setTermsInvalid] = useState(false)
  const termsField = useRef<HTMLInputElement>(null)
  const custom = customChosen || !PAYMENT_TERM_PRESETS.includes(days)
  const shownDays = typed ?? String(days)
  const typedDays = parseTermsDays(shownDays)
  const termsError = termsInvalid && typedDays === null ? translate('enter0To365Days') : undefined
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (custom && typedDays === null) {
          setTermsInvalid(true)
          termsField.current?.focus()
          return
        }
        if (numberFormatError(numberFormat)) {
          setFormatInvalid(true)
          document.getElementById('onboarding-number-format')?.focus()
          return
        }
        onDone()
      }}
    >
      <StepHeader heading={heading} title={translate('invoiceDefaults')}>
        {translate('whatANewInvoiceStartsWithEachClientAnd')}
      </StepHeader>
      {/* One grid: the number format is as wide as the language above it; the payment terms span both columns. */}
      <div className="mt-7 grid items-start gap-5 sm:grid-cols-2 sm:gap-x-4">
        <FormField id="onboarding-language" label={translate('invoiceLanguage')}>
          <LanguageSelect
            id="onboarding-language"
            value={values?.language ?? 'de'}
            languages={DOC_LANGUAGES}
            placeholder={translate('chooseALanguage')}
            onChange={(language) => onChange({ language })}
          />
        </FormField>
        <FormField id="onboarding-currency" label={translate('currency')}>
          <Combobox
            id="onboarding-currency"
            value={values?.currency ?? 'CHF'}
            options={CURRENCY_OPTIONS}
            placeholder={translate('chooseACurrency2')}
            onChange={(currency) => onChange({ currency })}
          />
        </FormField>
        <FormField
          id="onboarding-number-format"
          label={translate('numberFormat')}
          error={formatError}
          status={
            !formatError &&
            translate('yourNextInvoiceNumber', { number: exampleNumber(numberFormat, today(), 1) })
          }
        >
          <NumberFormatField
            id="onboarding-number-format"
            country={values?.country ?? 'CH'}
            value={numberFormat}
            invalid={Boolean(formatError)}
            onChange={(number_format) => onChange({ number_format })}
          />
        </FormField>
        <fieldset className="grid gap-1.5 sm:col-span-2">
          <legend className="mb-1.5 flex items-center gap-1.5 text-[13px] font-medium">
            {translate('paymentTerms')}
            <HelpTip label={translate('paymentTerms')}>{translate('paymentTermsHelp')}</HelpTip>
          </legend>
          <div className="flex min-h-9 flex-wrap items-center gap-2">
            <Segmented
              label={translate('paymentTerms')}
              value={custom ? 'custom' : String(days)}
              options={[
                ...PAYMENT_TERM_PRESETS.map((value) => ({
                  value: String(value),
                  label: translate('days5', { value: value }),
                })),
                { value: 'custom', label: translate('custom') },
              ]}
              onChange={(value) => {
                setTyped(null)
                setTermsInvalid(false)
                setCustomChosen(value === 'custom')
                if (value !== 'custom') onChange({ default_terms_days: Number(value) })
              }}
            />
            {custom && (
              <span className="flex items-center gap-2 text-body-sm text-muted-foreground">
                <input
                  {...describedBy('onboarding-terms', termsError)}
                  ref={termsField}
                  aria-label={translate('numberOfDays')}
                  className={cn(inputClass, 'w-20 text-foreground tabular-nums')}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={3}
                  disabled={!values}
                  value={shownDays}
                  onChange={(event) => {
                    const text = event.target.value
                    setTyped(text)
                    setTermsInvalid(false)
                    const number = parseTermsDays(text)
                    if (number !== null) onChange({ default_terms_days: number })
                  }}
                />
                {translate('days')}
              </span>
            )}
          </div>
          {termsError && <FieldError id="onboarding-terms-error">{termsError}</FieldError>}
        </fieldset>
      </div>
      <Actions onBack={onBack} skip={!edited && <SkipButton onClick={onSkip} />}>
        <Button size="xl" type="submit" className={bigButton} disabled={busy || !values}>
          {busy ? translate('saving') : translate('continue')} <ArrowRight />
        </Button>
      </Actions>
    </form>
  )
}

/** What Helvetly does for the person, shown while they read the terms. */
const PITCH = [
  { key: 'onboardingPitchInvoices', icon: ReceiptText },
  { key: 'onboardingPitchPortal', icon: UsersRound },
  { key: 'onboardingPitchBooks', icon: BookOpenCheck },
] as const

function DoneStep({
  heading,
  name,
  choosePlan,
  settings,
  busy,
  accepted,
  termsAvailable,
  onAccept,
  canImport,
  onOpen,
  onAskHeidi,
  onClose,
}: {
  heading: HeadingRef
  name: string | null
  choosePlan: boolean
  settings: InvoiceSettings | undefined
  busy: boolean
  accepted: boolean
  termsAvailable: boolean
  onAccept: (checked: boolean) => void
  onOpen: (href: string) => void
  canImport: boolean
  /** Missing without AI on the installation: no Heidi. */
  onAskHeidi?: () => void
  onClose: () => void
}) {
  const missing = settings?.missing_fields ?? []
  const disabled = busy || !accepted
  const StatusIcon = accepted ? PartyPopper : FileText
  // What is set up is a quiet confirmation; what is still needed to issue invoices is a warning with its way out.
  const ready: { key: string; text: string }[] =
    accepted && settings
      ? [
          ...(missing.length === 0
            ? [{ key: 'company', text: translate('yourCompanyIsReadyToIssueInvoices') }]
            : []),
          ...(settings.logo_url ? [{ key: 'logo', text: translate('yourLogoIsOnEveryPDF') }] : []),
        ]
      : []
  return (
    <div>
      <div className="flex size-14 items-center justify-center rounded-2xl bg-primary/5 text-primary ring-1 ring-border">
        <StatusIcon
          className={cn(
            'size-7 stroke-[1.75]',
            accepted && 'motion-safe:animate-[bounce_1s_ease-in-out_2]',
          )}
        />
      </div>
      <div className="mt-6">
        {accepted ? (
          <StepHeader
            heading={heading}
            title={name ? translate('youReAllSetNamed', { name }) : translate('youReAllSet')}
          >
            {choosePlan
              ? translate('onboardingChoosePlanHint')
              : onAskHeidi
                ? translate('hereIsWhereMostPeopleStartHeidiIsOne')
                : translate('hereIsWhereMostPeopleStart')}
          </StepHeader>
        ) : (
          <StepHeader heading={heading} title={translate('onboardingTermsTitle')}>
            {translate(choosePlan ? 'onboardingTermsLeadPlan' : 'onboardingTermsLead')}
          </StepHeader>
        )}
      </div>

      {!accepted && (
        <ul aria-label={translate('whatHelvetlyDoesForYou')} className="mt-5 grid gap-2">
          {PITCH.map(({ key, icon: Icon }) => (
            <li key={key} className="flex items-start gap-2.5 text-sm">
              <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
              <span className="min-w-0 wrap-anywhere">{translate(key)}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-5 flex items-start gap-3 rounded-xl border px-4 py-3">
        <Checkbox
          className="mt-0.5"
          required
          checked={accepted}
          disabled={busy || !termsAvailable}
          aria-labelledby="onboarding-legal-agreement"
          aria-describedby={accepted ? undefined : 'onboarding-legal-hint'}
          onCheckedChange={(checked) => onAccept(checked === true)}
        />
        <div className="grid gap-1 text-sm">
          <p id="onboarding-legal-agreement">{termsAgreement()}</p>
          {!accepted && (
            <p id="onboarding-legal-hint" className="text-muted-foreground">
              {translate(termsAvailable ? 'onboardingTermsRequired' : 'onboardingTermsReload')}
            </p>
          )}
        </div>
      </div>
      {missing.length > 0 && (
        <output className="mt-7 block">
          <Callout
            tone="warning"
            title={translate('stillNeededToIssueInvoices').replace(/:\s*$/, '')}
          >
            <p className="wrap-anywhere">
              {missing.map((field) => MISSING_LABELS[field] ?? field).join(', ')}
            </p>
            {!choosePlan && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2 w-fit"
                disabled={disabled}
                onClick={() =>
                  onOpen(missing[0] ? settingsFix(missing[0]).href : '/settings/company')
                }
              >
                {translate('finishInSettings')}
              </Button>
            )}
          </Callout>
        </output>
      )}
      {ready.length > 0 && (
        <ul
          aria-label={translate('whatIsSetUp')}
          className={cn('grid gap-1.5', missing.length ? 'mt-4' : 'mt-7')}
        >
          {ready.map((item) => (
            <li key={item.key} className="flex items-center gap-2 text-sm text-muted-foreground">
              <Check aria-hidden className="size-4 shrink-0 text-success" />
              <span className="min-w-0 wrap-anywhere">{item.text}</span>
            </li>
          ))}
        </ul>
      )}
      {!choosePlan && (
        <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
          <NextStep
            icon={<UserPlus />}
            title={translate('addYourFirstClient')}
            description={translate('whoYouWorkForWithTheirAddressAndContacts')}
            disabled={disabled}
            onClick={() => onOpen('/clients?new=1')}
          />
          <NextStep
            icon={<ReceiptText />}
            title={translate('createAnInvoice')}
            description={translate('draftItPreviewThePDFIssueAndSendIt')}
            disabled={disabled}
            onClick={() => onOpen('/invoices/new')}
          />
          {canImport && (
            <NextStep
              icon={<FileUp />}
              title={translate('importYourClients')}
              description={translate('fromASpreadsheetPDFOrYourOldToolYou')}
              disabled={disabled}
              onClick={() => onOpen('/clients?import=1')}
            />
          )}
          {onAskHeidi && (
            <NextStep
              icon={<HeidiSparkle />}
              title={
                <>
                  {translate('askHeidi2')}
                  <Kbd className="ml-1">{translate('j')}</Kbd>
                </>
              }
              description={translate('askAboutAnythingInYourWorkspace')}
              heidi
              disabled={disabled}
              onClick={onAskHeidi}
            />
          )}
        </div>
      )}
      <Actions>
        <Button size="xl" type="button" className={bigButton} disabled={disabled} onClick={onClose}>
          {translate(choosePlan ? 'chooseAPlan' : 'goToTheDashboard')}
          <ArrowRight />
        </Button>
      </Actions>
    </div>
  )
}

function termsAgreement() {
  const message = translate('onboardingTermsAgreement', {
    termsLink: '{termsLink}',
    privacyLink: '{privacyLink}',
  })
  return message.split(/(\{termsLink\}|\{privacyLink\})/).map((part) => {
    if (part !== '{termsLink}' && part !== '{privacyLink}') return part
    const terms = part === '{termsLink}'
    return (
      <a
        key={part}
        href={siteUrl(terms ? '/terms' : '/privacy')}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium underline underline-offset-2"
      >
        {translate(terms ? 'termsOfService' : 'privacyPolicy')}
      </a>
    )
  })
}

/** One way out of the welcome: a card with what it opens. Quiet at rest; only hover and keyboard focus raise it. */
function NextStep({
  icon,
  title,
  description,
  heidi,
  disabled,
  onClick,
}: {
  icon: ReactNode
  title: ReactNode
  description: string
  heidi?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'group flex items-start gap-3 rounded-xl border bg-card p-4 text-left transition-colors outline-none hover:bg-muted/40 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-60',
        heidi ? 'hover:border-heidi/40' : 'hover:border-foreground/20',
      )}
    >
      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-lg [&_svg]:size-[17px]',
          heidi ? 'bg-heidi-soft/50' : 'bg-muted text-muted-foreground',
        )}
      >
        {icon}
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-xs text-pretty text-muted-foreground">{description}</span>
      </span>
      <ArrowRight
        aria-hidden
        className="mt-1 size-4 shrink-0 text-muted-foreground/50 transition-[color,transform] group-hover:translate-x-0.5 group-hover:text-foreground group-focus-visible:text-foreground motion-reduce:transition-none"
      />
    </button>
  )
}

const keptNameKey = (userId: string) => `helvetly.onboarding-name.${userId}`

/** The name this person confirmed on the welcome step, kept in this browser; null when storage is unavailable. */
function readKeptName(userId: string): string | null {
  try {
    return localStorage.getItem(keptNameKey(userId))
  } catch {
    return null
  }
}

function keepName(userId: string, name: string) {
  try {
    localStorage.setItem(keptNameKey(userId), name)
  } catch {
    // A private window: the name is saved on the account anyway, only the reload starts empty.
  }
}
