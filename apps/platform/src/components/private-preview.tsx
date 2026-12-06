'use client'

import { Button } from '@helvetly/ui/components/button'
import { Logo } from '@helvetly/ui/components/logo'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useId, useState, type ReactNode } from 'react'

import { Passkeys } from '@/components/account/sign-in-methods'
import { useSignOut } from '@/components/auth/use-sign-out'
import { termsAgreement } from '@/components/onboarding/onboarding'
import { PrivateDevicePanel } from '@/components/private-device-panel'
import { api, errorMessage, type Session } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { useSwitchWorkspace, useWorkspaces } from '@/lib/members'
import { can, effectiveScopes } from '@/lib/permissions'
import { createPrivateRecoveryFile, savePrivateFile } from '@/lib/private-file'
import { queryKeys } from '@/lib/queries'

export function PrivatePreview({ session, children }: { session: Session; children: ReactNode }) {
  const path = usePathname().replace(/\/$/, '')
  const scopes = effectiveScopes(session.role, session.scopes)
  const showMembers = can(scopes, 'read:members')
  const showPage =
    path === '/invite' ||
    (path === '/members' && showMembers) ||
    path === '/invoices/snapshot' ||
    path === '/expenses/snapshot'
  const query = useQueryClient()
  const signOut = useSignOut()
  const [recoveryFile, setRecoveryFile] = useState<File>()
  const version = session.onboarding_terms_version
  const finish = useMutation({
    mutationFn: api.finishOnboarding,
    onSuccess: () => query.invalidateQueries({ queryKey: queryKeys.session }),
  })
  return (
    <main className="mx-auto grid max-w-4xl gap-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-lg font-semibold">
          <Logo className="size-7" /> {session.workspace.name}
        </h1>
        <Button variant="outline" onClick={() => signOut.mutate()} disabled={signOut.isPending}>
          {translate('signOut')}
        </Button>
      </header>
      {!session.onboarded ? (
        <section className="grid justify-items-start gap-4">
          <p>{translate('privateRecoveryCodeHelp')}</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              const key = recoveryFile ?? createPrivateRecoveryFile()
              setRecoveryFile(key)
              savePrivateFile(key)
            }}
          >
            {translate('privateRecoveryCodeDownload')}
          </Button>
          <PrivateDevicePanel user={session.user.id} file={recoveryFile} />
          <form
            className="grid justify-items-start gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              if (version && !finish.isPending) finish.mutate(version)
            }}
          >
            <label className="flex items-center gap-2">
              <input type="checkbox" required />
              <span>{termsAgreement()}</span>
            </label>
            <Button type="submit" disabled={!version || finish.isPending}>
              {translate('continue')}
            </Button>
            {finish.isError && <p role="alert">{errorMessage(finish.error)}</p>}
          </form>
        </section>
      ) : (
        <>
          <WorkspacePicker current={session.workspace.id} />
          <nav className="flex flex-wrap gap-4">
            <Link className="underline" href="/invoices/snapshot/">
              {translate('privateInvoices')}
            </Link>
            <Link className="underline" href="/expenses/snapshot/">
              {translate('privateExpenses')}
            </Link>
            {showMembers && (
              <Link className="underline" href="/members/">
                {translate('members')}
              </Link>
            )}
          </nav>
          {showPage ? children : <Passkeys />}
        </>
      )}
    </main>
  )
}

function WorkspacePicker({ current }: { current: string }) {
  const id = useId()
  const { data: workspaces } = useWorkspaces()
  const switchWorkspace = useSwitchWorkspace()
  if (!workspaces || workspaces.length < 2) return null

  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        const next = new FormData(event.currentTarget).get('workspace')
        if (typeof next === 'string' && next !== current) switchWorkspace.mutate(next)
      }}
    >
      <div className="grid gap-1 text-sm">
        <label htmlFor={id}>{translate('workspaces')}</label>
        <select
          id={id}
          name="workspace"
          className="h-9 rounded-md border bg-background px-2"
          defaultValue={current}
        >
          {workspaces.map((workspace) => (
            <option key={workspace.id} value={workspace.id}>
              {workspaces.some(
                (other) => other.id !== workspace.id && other.name === workspace.name,
              )
                ? `${workspace.name} (${workspace.id.slice(-6)})`
                : workspace.name}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" variant="outline" disabled={switchWorkspace.isPending}>
        {translate('apply')}
      </Button>
      {switchWorkspace.isError && <p role="alert">{errorMessage(switchWorkspace.error)}</p>}
    </form>
  )
}
