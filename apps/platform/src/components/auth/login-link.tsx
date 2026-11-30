'use client'
import { localizedHref } from '@helvetly/i18n'
import { Button } from '@helvetly/ui/components/button'
import { Callout } from '@helvetly/ui/components/callout'
import { Logo } from '@helvetly/ui/components/logo'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useSyncExternalStore } from 'react'

import { api, ApiError, errorMessage } from '@/lib/api'
import { translate } from '@/lib/i18n'

import { useFinishSignIn } from './finish-sign-in'

// The token is read once, before it is taken out of the address bar.
let linkToken: string | null = null
const readToken = () => (linkToken ??= window.location.hash.slice(1))
const subscribeNever = () => () => {}

/** /signin/link#<token>: an operator's one-use link. The token never leaves the fragment until Continue. */
export function LoginLinkPage() {
  const token = useSyncExternalStore(subscribeNever, readToken, () => null)
  useEffect(() => {
    if (window.location.hash)
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
  }, [])
  if (token === null) return <div aria-busy="true" className="min-h-svh bg-card" />
  return <LoginLink token={token} />
}

export function LoginLink({ token }: { token: string }) {
  const finish = useFinishSignIn()
  const use = useMutation({ mutationFn: () => api.signInWithLink(token), onSuccess: finish })
  const invalid = !token || (use.error instanceof ApiError && use.error.status === 410)
  const failed = invalid ? translate('loginLinkInvalid') : use.error ? errorMessage(use.error) : ''
  return (
    <main className="grid min-h-svh place-items-center bg-card px-4 py-10">
      <div className="grid w-full max-w-[22.5rem] gap-8">
        <div className="grid justify-items-center gap-2 text-center">
          <Logo className="mb-4 size-11" />
          <h1 className="text-xl font-semibold tracking-tight">{translate('loginLinkTitle')}</h1>
          <p className="text-sm text-balance text-muted-foreground">{translate('loginLinkHint')}</p>
        </div>
        <div className="grid gap-3">
          {failed && (
            <Callout tone="danger" role="alert">
              {failed}
            </Callout>
          )}
          {!invalid && (
            <Button
              type="button"
              size="xl"
              disabled={use.isPending || use.isSuccess}
              onClick={() => use.mutate()}
            >
              {translate('continue')}
            </Button>
          )}
          <Button asChild variant="ghost" size="sm">
            <a href={localizedHref('/login')}>{translate('loginLinkSignInInstead')}</a>
          </Button>
        </div>
      </div>
    </main>
  )
}
