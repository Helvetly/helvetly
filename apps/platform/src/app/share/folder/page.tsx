import type { Metadata } from 'next'

import { PageTitle } from '@/components/page-title'

import { PublicFolder } from './public-folder'

export const metadata: Metadata = {
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
}

export default function Page() {
  return (
    <>
      <PageTitle message="sharedFolderPublicTitle" />
      <PublicFolder />
    </>
  )
}
