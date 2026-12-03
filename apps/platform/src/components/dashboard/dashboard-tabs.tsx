import { ChartColumn, LayoutGrid } from 'lucide-react'

import type { Page } from '@/components/settings/settings-tabs'
import { translate } from '@/lib/i18n'

/** The dashboard and the year's statistics: one area and one sidebar item, shown as two tabs. */
export const DASHBOARD_PAGES: Page[] = [
  { label: translate('dashboard'), href: '/', icon: LayoutGrid },
  { label: translate('statistics'), href: '/statistics', icon: ChartColumn },
]
