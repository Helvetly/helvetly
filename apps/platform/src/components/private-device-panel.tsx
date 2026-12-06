'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { useState, useSyncExternalStore, type FormEvent } from 'react'

import { translate } from '@/lib/i18n'
import { hasPrivateDevice, setupPrivateDevice, unlockPrivateDevice } from '@/lib/private-device'

const watchStorage = (change: () => void) => {
  window.addEventListener('storage', change)
  return () => window.removeEventListener('storage', change)
}

export function PrivateDevicePanel({
  user,
  file,
  onUnlock,
}: {
  user: string
  file?: File
  onUnlock?: (file: File) => void
}) {
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<'failed' | 'saved' | 'unlocked'>()
  const configured = useSyncExternalStore(
    watchStorage,
    () => {
      try {
        return hasPrivateDevice(user)
      } catch {
        return undefined
      }
    },
    () => undefined,
  )

  if (configured === undefined || (!configured && !file)) return null
  if (configured && !onUnlock)
    return status === 'saved' ? <output>{translate('privateDeviceSaved')}</output> : null

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const values = new FormData(form)
    const pin = String(values.get('device-pin') ?? '')
    setBusy(true)
    setStatus(undefined)
    try {
      if (configured) {
        const key = await unlockPrivateDevice(user, pin)
        if (form.isConnected) onUnlock?.(key)
        setStatus('unlocked')
      } else if (file) {
        if (pin !== values.get('confirm-pin')) throw new Error('PIN mismatch')
        await setupPrivateDevice(user, pin, file)
        if (form.isConnected) onUnlock?.(file)
        setStatus('saved')
      }
    } catch {
      setStatus('failed')
    } finally {
      form.reset()
      setBusy(false)
    }
  }

  return (
    <form
      className="grid justify-items-start gap-2 text-sm"
      onSubmit={(event) => void submit(event)}
    >
      <fieldset disabled={busy} className="grid gap-2">
        <label>
          {translate('privateDevicePIN')}
          <Input
            name="device-pin"
            type="password"
            inputMode="numeric"
            autoComplete={configured ? 'current-password' : 'new-password'}
            pattern="[0-9]{8,32}"
            required
          />
        </label>
        {!configured && (
          <label>
            {translate('privateDeviceConfirmPIN')}
            <Input
              name="confirm-pin"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              pattern="[0-9]{8,32}"
              required
            />
          </label>
        )}
        <Button type="submit" variant="outline">
          {translate(configured ? 'privateDeviceUnlock' : 'privateDeviceSetup')}
        </Button>
      </fieldset>
      {status === 'failed' && <p role="alert">{translate('privateDeviceFailed')}</p>}
      {status === 'saved' && <output>{translate('privateDeviceSaved')}</output>}
      {status === 'unlocked' && <output>{translate('privateDeviceUnlocked')}</output>}
    </form>
  )
}
