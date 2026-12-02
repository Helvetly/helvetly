'use client'
import { locales } from '@helvetly/i18n'
import { Button } from '@helvetly/ui/components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@helvetly/ui/components/dropdown-menu'
import { useLanguage, useTranslate } from '@helvetly/ui/components/language-provider'
import {
  LanguageDialog,
  LanguageMenuItem,
  switchLanguage,
} from '@helvetly/ui/components/language-switcher'
import { Loader } from '@helvetly/ui/components/loader'
import { ThemeToggle } from '@helvetly/ui/components/theme-toggle'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { errorMessage } from '@helvetly/ui/lib/http'
import { cn } from '@helvetly/ui/lib/utils'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CalendarDays,
  Eye,
  FileText,
  FolderOpen,
  Gauge,
  House,
  LogOut,
  UserRound,
} from 'lucide-react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  createContext,
  cloneElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react'
import { toast } from 'sonner'

import { translate } from '@/lib/i18n'
import {
  getPortalSession,
  isPortalClosed,
  portalKeys,
  portalScopeQuery,
  savePortalPreferences,
  signOutPortal,
  loginKey,
  switchPortalClient,
  type PortalSession,
} from '@/lib/portal'
import { useSessionsVisible } from '@/lib/scheduling'
import { scoped, unscoped } from '@/lib/scope'
import { shorten } from '@/lib/text'

import {
  containerClass,
  LoginAvatar,
  PortalCanvas,
  PortalLoadError,
  WorkspaceMark,
} from './portal-bits'
import { PortalNotFound } from './portal-not-found'

const NAV = [
  { href: '/', label: translate('overview'), icon: House },
  { href: '/invoices', label: translate('invoices'), icon: FileText },
  { href: '/engagements', label: translate('engagements'), icon: Gauge },
  { href: '/documents', label: translate('documents'), icon: FolderOpen },
]

/** Shown when the plan has Scheduling and the client has sessions or may book (`useSessionsVisible`). */
const SESSIONS = { href: '/sessions', label: translate('sessions'), icon: CalendarDays }

/**
 * A participant's tabs: their sessions (the home page) and the documents shared with them, plus their invoices
 * when the company sends to its participants; never the company's overview or engagements.
 */
export function participantNav(documents: boolean) {
  return [{ ...SESSIONS, href: '/' }, ...(documents ? [NAV[1]!] : []), NAV[3]!]
}

const SessionContext = createContext<PortalSession | null>(null)

/** The signed-in portal session; only valid below `PortalShell`. */
export function usePortalSession(): PortalSession {
  const session = useContext(SessionContext)
  if (!session) throw new Error(translate('useportalsessionMustBeUsedInsidePortalShell'))
  return session
}

export function usePortalParticipant() {
  return useContext(SessionContext)?.participant
}

/** True in a member's read-only preview of the client's portal (false outside a signed-in page). */
export function useIsPreview() {
  return Boolean(useContext(SessionContext)?.preview)
}

/**
 * A write action: in a preview its control is off and its tooltip says why (the API refuses it anyway). The wrapper
 * takes the pointer a disabled button no longer does, so the tooltip still shows; the banner says it to everyone.
 */
export function PreviewLock({ children }: { children: ReactElement<{ disabled?: boolean }> }) {
  if (!useIsPreview()) return children
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex rounded-md">{cloneElement(children, { disabled: true })}</span>
      </TooltipTrigger>
      <TooltipContent>{translate('readOnlyPreview')}</TooltipContent>
    </Tooltip>
  )
}

/** A solid violet bar, so staff never mistake the preview for their own app. Says, on every page of a preview, whose portal this is, that it is read-only and who opened it. */
function PreviewBanner({ session, onEnd }: { session: PortalSession; onEnd: () => void }) {
  if (!session.preview) return null
  return (
    <output
      aria-label={translate('readOnlyPreview')}
      className="flex min-h-11 items-center gap-3 bg-[color-mix(in_oklch,var(--brand-solid),black_18%)] px-4 py-1.5 text-body-sm font-medium text-white sm:px-6 lg:px-8 dark:bg-[color-mix(in_oklch,var(--brand-solid),black_42%)]"
    >
      <Eye aria-hidden className="size-4 shrink-0 stroke-[1.75]" />
      <span className="min-w-0 flex-1">
        {translate('previewBanner', {
          client: session.client.name,
          member: session.preview.started_by,
        })}
      </span>
      <Button variant="outline" size="sm" className="shrink-0 text-foreground" onClick={onEnd}>
        {translate('endPreview')}
      </Button>
    </output>
  )
}

function AccountMenu({
  session,
  onSwitch,
  onLanguage,
  onSignOut,
  triggerRef,
}: {
  session: PortalSession
  onSwitch: (id: string) => void
  onLanguage: () => void
  onSignOut: () => void
  triggerRef: RefObject<HTMLButtonElement | null>
}) {
  const translateUi = useTranslate()
  // Radix gives focus back to the button when the menu closes; after a mouse that focus must not draw the
  // keyboard ring, so the button is focused again without it. The keyboard still gets the ring.
  const openedByPointer = useRef(false)
  // A participant is shown as themselves; the client's own login as the client.
  const who = session.participant?.name ?? session.client.name
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            {/* The avatar alone on narrow screens; from lg up the name and a muted second line beside it. */}
            <Button
              ref={triggerRef}
              variant="ghost"
              onPointerDown={() => (openedByPointer.current = true)}
              onKeyDown={() => (openedByPointer.current = false)}
              className="h-11 min-w-11 gap-2.5 rounded-full p-0 lg:max-w-64 lg:justify-start lg:pr-4 lg:pl-1"
            >
              <span className="sr-only">
                {translate('accountMenu')}, {who}
              </span>
              <LoginAvatar name={who} src={session.avatar_url} />
              <span aria-hidden className="hidden min-w-0 text-left leading-tight lg:grid">
                <span className="truncate text-body font-medium text-foreground" title={who}>
                  {who}
                </span>
                <span className="truncate text-caption font-normal text-muted-foreground">
                  {session.participant
                    ? session.client.name
                    : session.email || translate('clientPortal')}
                </span>
              </span>
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        {/* Only the lone avatar needs it; from lg up the name is on the button. */}
        <TooltipContent className="lg:hidden">{who}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        onCloseAutoFocus={(event) => {
          if (!openedByPointer.current) return
          event.preventDefault()
          triggerRef.current?.focus({ focusVisible: false })
        }}
        className="w-72 max-w-[calc(100vw-2rem)] rounded-xl p-1.5 shadow-elevation-2 [&_[role=menuitem]]:h-9 [&_[role=menuitemradio]]:min-h-9"
      >
        <DropdownMenuLabel className="flex items-center gap-2.5 px-2 py-2 font-normal">
          <LoginAvatar name={who} src={session.avatar_url} />
          <span className="grid min-w-0 leading-tight">
            <span className="truncate text-body text-foreground">
              {session.participant
                ? `${session.participant.name} · ${session.client.name}`
                : session.client.name}
            </span>
            {session.email && (
              <span className="truncate text-body-sm text-muted-foreground">{session.email}</span>
            )}
          </span>
        </DropdownMenuLabel>
        {session.clients.length > 1 && !session.preview && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="px-2 pt-1 pb-1 text-xs font-normal text-muted-foreground">
              {translate('switchClient')}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={loginKey({ id: session.client.id, participant_id: session.participant?.id })}
              onValueChange={onSwitch}
            >
              {session.clients.map((client) => (
                <DropdownMenuRadioItem key={loginKey(client)} value={loginKey(client)}>
                  <span className="grid min-w-0 leading-tight">
                    <span className="truncate">
                      {client.participant_name
                        ? `${client.participant_name} · ${client.name}`
                        : client.name}
                    </span>
                    {client.workspace_name !== session.workspace.name && (
                      <span className="truncate text-xs text-muted-foreground">
                        {client.workspace_name}
                      </span>
                    )}
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </>
        )}
        <DropdownMenuSeparator />
        {!session.participant && (
          <DropdownMenuItem asChild>
            <Link href={scoped('/profile')}>
              <UserRound />
              {translate('profile2')}
            </Link>
          </DropdownMenuItem>
        )}
        <LanguageMenuItem onSelect={onLanguage} />
        <DropdownMenuSeparator />
        {/* The platform account menu's Theme row. */}
        <div className="flex items-center justify-between gap-3 px-2 py-1.5">
          <span aria-hidden className="text-sm">
            {translateUi('theme')}
          </span>
          <ThemeToggle inMenu />
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onSignOut}>
          <LogOut />
          {translate('signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * From `md` up a centred white pill on a soft shadow holding round pills: the active page a filled pill with its icon
 * and label, the others round icon buttons with a tooltip (their labels show again from `xl`). Below `md` a fixed
 * bottom bar with icons and labels, the active icon on a filled pill.
 */
function PortalNav({ pathname }: { pathname: string }) {
  const participant = usePortalParticipant()
  const visible = useSessionsVisible(!participant)
  const nav = participant
    ? participantNav(participant.documents)
    : visible
      ? [NAV[0]!, SESSIONS, ...NAV.slice(1)]
      : NAV
  return (
    <nav
      aria-label={translate('portal')}
      className="fixed inset-x-0 bottom-0 z-30 border-t bg-card pb-[env(safe-area-inset-bottom)] md:static md:justify-self-center md:rounded-full md:border md:border-transparent md:p-1 md:pb-1 md:shadow-elevation-soft"
    >
      <ul className="grid auto-cols-fr grid-flow-col md:flex md:items-center md:gap-1">
        {nav.map(({ href, label, icon: Icon }) => {
          const active = href === '/' ? pathname === href : pathname.startsWith(href)
          return (
            <li key={href} className="md:flex">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Link
                    href={scoped(href)}
                    aria-current={active ? 'page' : undefined}
                    data-active={active || undefined}
                    // A pointer press does not take focus, so no browser can draw the keyboard ring after a
                    // click; the pill marks the active tab, and Tab still reaches every link.
                    onMouseDown={(event) => event.preventDefault()}
                    // Not cn(): tailwind-merge would drop the type-scale size for the colour. Hover tints only the
                    // other tabs, so the active pill keeps its fill and its label's colour.
                    className="group/tab flex flex-col items-center gap-0.5 pt-1.5 pb-1.5 text-caption font-medium text-muted-foreground transition-colors outline-none not-data-active:hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset md:h-9 md:min-w-9 md:flex-row md:justify-center md:gap-2 md:rounded-full md:px-2.5 md:py-0 md:text-body md:not-data-active:hover:bg-muted xl:px-4 data-active:text-brand md:data-active:bg-brand-surface md:data-active:px-4"
                  >
                    {/* On phones the pill sits behind the icon only; from md up the whole link is the pill. */}
                    <span className="grid h-7 w-12 place-items-center rounded-full transition-colors group-hover/tab:group-not-data-active/tab:bg-muted group-data-active/tab:bg-brand-surface group-data-active/tab:text-brand md:contents">
                      <Icon aria-hidden className="size-5 stroke-[1.75] md:size-4" />
                    </span>
                    <span className="md:max-xl:sr-only md:max-xl:group-data-active/tab:not-sr-only">
                      {label}
                    </span>
                  </Link>
                </TooltipTrigger>
                {!active && (
                  <TooltipContent className="max-md:hidden xl:hidden">{label}</TooltipContent>
                )}
              </Tooltip>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

const BRAND_CHARS = 16

/** The supplier's mark and name, cut after 16 characters; the whole name is in its tooltip and accessible name. */
function WorkspaceBrand({ name, logoUrl }: { name: string; logoUrl?: string }) {
  const short = shorten(name, BRAND_CHARS)
  const label = (
    <span className="truncate text-body font-semibold" aria-label={name}>
      {short}
    </span>
  )
  return (
    <div className="flex min-w-0 items-center gap-3">
      <WorkspaceMark name={name} logoUrl={logoUrl} />
      <span className="grid min-w-0 leading-tight">
        {short === name ? (
          label
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>{label}</TooltipTrigger>
            <TooltipContent>{name}</TooltipContent>
          </Tooltip>
        )}
        <span className="truncate text-caption text-muted-foreground">
          {translate('clientPortal')}
        </span>
      </span>
    </div>
  )
}

/**
 * Marks the header scrolled while the page is scrolled away from the top, so its background and hairline show only once content
 * passes under it. Set on the node, not in state: a scroll must not re-render the page.
 */
function markScrolled(header: HTMLElement | null) {
  if (!header) return
  const update = () => header.toggleAttribute('data-scrolled', window.scrollY > 0)
  update()
  window.addEventListener('scroll', update, { passive: true })
  return () => window.removeEventListener('scroll', update)
}

/**
 * Switches to the login's saved portal language once per login, so it follows the person to every device. A link's
 * `?lang` wins for that visit, and a member's preview keeps the member's own language.
 */
function useSavedLanguage(session: PortalSession | null | undefined) {
  const current = useLanguage()
  const checked = useRef('')
  useEffect(() => {
    if (!session) return
    const login = loginKey({ id: session.client.id, participant_id: session.participant?.id })
    if (checked.current === login) return
    checked.current = login
    const saved = session.language
    if (!saved || saved === current || session.preview || !(saved in locales)) return
    if (new URLSearchParams(window.location.search).has('lang')) return
    switchLanguage(saved)
  }, [session, current])
}

/**
 * Gate and frame of every portal page: no session goes to the portal's own sign-in. `logoUrl` is the
 * supplier's logo when the portal knows it (initials otherwise).
 */
export function PortalShell({ children, logoUrl }: { children: ReactNode; logoUrl?: string }) {
  const router = useRouter()
  const pathname = unscoped(usePathname() ?? '').replace(/\/$/, '') || '/'
  const queryClient = useQueryClient()
  const [languageOpen, setLanguageOpen] = useState(false)
  const [switchingClient, setSwitchingClient] = useState(false)
  const accountButton = useRef<HTMLButtonElement>(null)
  const {
    data: session,
    isPending,
    error: sessionError,
    refetch,
  } = useQuery({
    queryKey: portalKeys.session,
    queryFn: getPortalSession,
    retry: false,
  })

  const scope = useQuery(portalScopeQuery)

  useEffect(() => {
    if (session === null) router.replace(scoped('/login'))
  }, [session, router])

  useSavedLanguage(session)

  if (isPortalClosed(scope.error)) return <PortalNotFound closed />
  if (!session && sessionError) return <PortalLoadError retry={() => void refetch()} />
  if (switchingClient || isPending || scope.isPending || !session)
    return <Loader size="page" className="min-h-svh" />

  if (
    session.participant &&
    pathname !== '/sessions' &&
    !participantNav(session.participant.documents).some((item) => item.href === pathname)
  )
    return <PortalNotFound />

  const switchClient = async (id: string) => {
    if (id === loginKey({ id: session.client.id, participant_id: session.participant?.id })) return
    setSwitchingClient(true)
    try {
      await switchPortalClient(id)
      // The former client's page is unmounted while the shell refreshes the session.
      await queryClient.resetQueries()
      router.replace(scoped('/'))
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setSwitchingClient(false)
    }
  }
  const signOut = async () => {
    try {
      await signOutPortal()
      queryClient.clear()
      // A preview's tab was opened by the app for it: it closes; were it kept, it shows the sign-in.
      if (session.preview) window.close()
      router.replace(scoped('/login'))
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  return (
    <SessionContext.Provider value={session}>
      <PortalCanvas className="pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0">
        <header
          ref={markScrolled}
          className="sticky top-0 z-30 border-b border-transparent transition-colors duration-150 ease-out data-scrolled:border-border/60 data-scrolled:bg-card/60 data-scrolled:backdrop-blur-xl data-scrolled:backdrop-saturate-150 dark:data-scrolled:bg-background/60"
        >
          <PreviewBanner session={session} onEnd={() => void signOut()} />
          {/* The whole width: brand left, account right, the pills in the viewport's centre (two equal sides). */}
          <div
            className={cn(
              'w-full px-4 sm:px-6 lg:px-8',
              'grid h-18 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:gap-6',
            )}
          >
            <WorkspaceBrand
              name={session.workspace.name}
              logoUrl={logoUrl ?? (scope.isSuccess ? scope.data?.logo_url : null) ?? undefined}
            />
            <PortalNav pathname={pathname} />
            {/* A white pill floating like the nav's, as on the homepage header. */}
            <div className="flex shrink-0 justify-self-end rounded-full bg-card shadow-elevation-soft">
              <AccountMenu
                session={session}
                onSwitch={(id) => void switchClient(id)}
                onLanguage={() => setLanguageOpen(true)}
                onSignOut={() => void signOut()}
                triggerRef={accountButton}
              />
              {/* Outside the menu, so the menu closing does not take the dialog with it. */}
              <LanguageDialog
                open={languageOpen}
                onOpenChange={setLanguageOpen}
                returnFocus={accountButton}
                onChoose={
                  session.preview
                    ? undefined
                    : (language) => savePortalPreferences({ portal_language: language })
                }
              />
            </div>
          </div>
        </header>
        <main className={cn(containerClass, 'pt-10 pb-12 sm:pt-14 sm:pb-16')}>{children}</main>
      </PortalCanvas>
    </SessionContext.Provider>
  )
}
