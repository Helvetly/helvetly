'use client'

import { useEffect } from 'react'

export default function Page() {
  useEffect(() => {
    window.location.replace(`/settings/documents${window.location.search}${window.location.hash}`)
  }, [])
  return null
}
