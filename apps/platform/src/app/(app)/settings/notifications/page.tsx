import { NotificationSettings } from '@/components/notifications/notification-prefs'
import { PageTitle } from '@/components/page-title'

export default function NotificationSettingsPage() {
  return (
    <>
      <PageTitle message="notificationPreferences" />
      <NotificationSettings />
    </>
  )
}
