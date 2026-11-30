import type { Metadata } from 'next'

import { LoginLinkPage } from '@/components/auth/login-link'
import { PageTitle } from '@/components/page-title'

export const metadata: Metadata = {
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
}

export default function Page() {
  return (
    <>
      <PageTitle message="loginLinkTitle" />
      <LoginLinkPage />
    </>
  )
}
