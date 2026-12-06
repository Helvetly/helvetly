'use client'

import { Button } from '@helvetly/ui/components/button'
import { Logo } from '@helvetly/ui/components/logo'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState, type ReactNode } from 'react'

import { Passkeys } from '@/components/account/sign-in-methods'
import { useSignOut } from '@/components/auth/use-sign-out'
import { termsAgreement } from '@/components/onboarding/onboarding'
import { PrivateDevicePanel } from '@/components/private-device-panel'
import { api, errorMessage, type Session } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { createPrivateRecoveryFile, savePrivateFile } from '@/lib/private-file'
import { queryKeys } from '@/lib/queries'

export function PrivatePreview({ session, children }: { session: Session; children: ReactNode }) {
  const path = usePathname().replace(/\/$/, '')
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
          <nav className="flex gap-4">
            <Link className="underline" href="/invoices/snapshot/">
              {translate('privateInvoices')}
            </Link>
            <Link className="underline" href="/expenses/snapshot/">
              {translate('privateExpenses')}
            </Link>
          </nav>
          {path !== '/invoices/snapshot' && path !== '/expenses/snapshot' && <Passkeys />}
          {(path === '/invoices/snapshot' || path === '/expenses/snapshot') && children}
        </>
      )}
    </main>
  )
}
