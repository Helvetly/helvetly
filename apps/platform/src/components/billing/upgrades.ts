import {
  BadgeCheck,
  Banknote,
  BookOpen,
  Bot,
  CalendarClock,
  CalendarDays,
  CalendarSync,
  Download,
  FileCheck2,
  FileCode2,
  FileLock2,
  FilePen,
  FileSearch,
  FileSignature,
  FileText,
  FileUp,
  FolderArchive,
  FolderInput,
  Globe,
  KeySquare,
  Landmark,
  LayoutTemplate,
  ListChecks,
  Mail,
  MessageSquare,
  Network,
  Receipt,
  ReceiptText,
  Repeat,
  ScanText,
  ShieldCheck,
  Tags,
  Timer,
  UserCheck,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'

import type { FeatureKey } from '@/lib/billing'
import { translate } from '@/lib/i18n'

/** What a module the plan lacks gives: shown on its upgrade page and in the upgrade drawer. */
export type Upgrade = {
  icon: LucideIcon
  title: string
  pitch: string
  benefits: { icon: LucideIcon; text: string }[]
}

const automations: Upgrade = {
  icon: Repeat,
  title: translate('upAutomationsTitle'),
  pitch: translate('upAutomationsPitch'),
  benefits: [
    { icon: Mail, text: translate('upAutomationsBenefitReminders') },
    { icon: CalendarDays, text: translate('upAutomationsBenefitInstalments') },
    { icon: ListChecks, text: translate('upAutomationsBenefitDigest') },
  ],
}

/** One entry per gated feature (a test holds every FeatureKey to it). */
export const UPGRADES: Record<FeatureKey, Upgrade> = {
  heidi: {
    icon: MessageSquare,
    title: translate('upHeidiTitle'),
    pitch: translate('upHeidiPitch'),
    benefits: [
      { icon: FileSearch, text: translate('upHeidiBenefitAnswers') },
      { icon: FilePen, text: translate('upHeidiBenefitDrafts') },
      { icon: ScanText, text: translate('upHeidiBenefitFiles') },
    ],
  },
  workspace_audit: {
    icon: FileSearch,
    title: translate('upAuditTitle'),
    pitch: translate('upAuditPitch'),
    benefits: [
      { icon: Receipt, text: translate('upAuditBenefitFinds') },
      { icon: ScanText, text: translate('upAuditBenefitOriginals') },
      { icon: ListChecks, text: translate('upAuditBenefitReport') },
    ],
  },
  ai_import: {
    icon: FileUp,
    title: translate('upImportTitle'),
    pitch: translate('upImportPitch'),
    benefits: [
      { icon: ReceiptText, text: translate('upImportBenefitRecords') },
      { icon: Receipt, text: translate('upImportBenefitReceipts') },
      { icon: FolderInput, text: translate('upImportBenefitFiling') },
    ],
  },
  ledger_exports: {
    icon: BookOpen,
    title: translate('upLedgerTitle'),
    pitch: translate('upLedgerPitch'),
    benefits: [
      { icon: ListChecks, text: translate('upLedgerBenefitTrialBalance') },
      { icon: BookOpen, text: translate('upLedgerBenefitGeneralLedger') },
      { icon: Repeat, text: translate('upLedgerBenefitAutomatic') },
    ],
  },
  vat_returns: {
    icon: Landmark,
    title: translate('upVatTitle'),
    pitch: translate('upVatPitch'),
    benefits: [
      { icon: ListChecks, text: translate('upVatBenefitFigures') },
      { icon: FileCode2, text: translate('upVatBenefitXml') },
      { icon: FileSearch, text: translate('upVatBenefitDrill') },
    ],
  },
  data_export: {
    icon: Download,
    title: translate('upExportTitle'),
    pitch: translate('upExportPitch'),
    benefits: [
      { icon: Download, text: translate('upExportBenefitCsv') },
      { icon: FolderArchive, text: translate('upExportBenefitZip') },
      { icon: Tags, text: translate('upExportBenefitFilters') },
    ],
  },
  automations,
  engagement_automation: automations,
  invoice_corrections: {
    icon: FilePen,
    title: translate('upCorrectionsTitle'),
    pitch: translate('upCorrectionsPitch'),
    benefits: [
      { icon: ReceiptText, text: translate('upCorrectionsBenefitNotes') },
      { icon: FilePen, text: translate('upCorrectionsBenefitCorrected') },
      { icon: ShieldCheck, text: translate('upCorrectionsBenefitVoid') },
    ],
  },
  einvoice_xml: {
    icon: FileCode2,
    title: translate('upEinvoiceTitle'),
    pitch: translate('upEinvoicePitch'),
    benefits: [
      { icon: FileCode2, text: translate('upEinvoiceBenefitFormats') },
      { icon: BadgeCheck, text: translate('upEinvoiceBenefitValid') },
      { icon: ReceiptText, text: translate('upEinvoiceBenefitSame') },
    ],
  },
  client_portal: {
    icon: Globe,
    title: translate('upPortalTitle'),
    pitch: translate('upPortalPitch'),
    benefits: [
      { icon: FileText, text: translate('upPortalBenefitPlace') },
      { icon: ShieldCheck, text: translate('upPortalBenefitSignIn') },
      { icon: BadgeCheck, text: translate('upPortalBenefitBrand') },
    ],
  },
  custom_portal_domain: {
    icon: Globe,
    title: translate('customDomainUpsellTitle'),
    pitch: translate('customDomainUpsellPitch', {
      example: translate('customDomainUpsellExample'),
    }),
    benefits: [
      { icon: BadgeCheck, text: translate('customDomainBenefitBrand') },
      { icon: ShieldCheck, text: translate('customDomainBenefitTls') },
      { icon: Timer, text: translate('customDomainBenefitSetup') },
    ],
  },
  document_approvals: {
    icon: BadgeCheck,
    title: translate('approvalsUpsellTitle'),
    pitch: translate('approvalsUpsellPitch'),
    benefits: [
      { icon: Users, text: translate('approvalsBenefitGroups') },
      { icon: BadgeCheck, text: translate('approvalsBenefitRules') },
      { icon: ShieldCheck, text: translate('approvalsBenefitTrail') },
    ],
  },
  document_templates: {
    icon: LayoutTemplate,
    title: translate('upTemplatesTitle'),
    pitch: translate('upTemplatesPitch'),
    benefits: [
      { icon: LayoutTemplate, text: translate('upTemplatesBenefitAny') },
      { icon: UserCheck, text: translate('upTemplatesBenefitFields') },
      { icon: FileCheck2, text: translate('upTemplatesBenefitContracts') },
    ],
  },
  simple_signatures: {
    icon: FileSignature,
    title: translate('upSignaturesTitle'),
    pitch: translate('upSignaturesPitch'),
    benefits: [
      { icon: FileSignature, text: translate('upSignaturesBenefitFields') },
      { icon: Mail, text: translate('upSignaturesBenefitReminders') },
      { icon: FileLock2, text: translate('upSignaturesBenefitTrail') },
    ],
  },
  api_access: {
    icon: KeySquare,
    title: translate('upApiTitle'),
    pitch: translate('upApiPitch'),
    benefits: [
      { icon: Network, text: translate('upApiBenefitRest') },
      { icon: Bot, text: translate('upApiBenefitMcp') },
      { icon: KeySquare, text: translate('upApiBenefitTokens') },
    ],
  },
  employees: {
    icon: Users,
    title: translate('employeesUpsellTitle'),
    pitch: translate('employeesUpsellPitch'),
    benefits: [
      { icon: Users, text: translate('employeesBenefitRecords') },
      { icon: Banknote, text: translate('employeesBenefitPayroll') },
      { icon: FileLock2, text: translate('employeesBenefitFiles') },
    ],
  },
  scheduling: {
    icon: CalendarClock,
    title: translate('upSchedulingTitle'),
    pitch: translate('upSchedulingPitch'),
    benefits: [
      { icon: Repeat, text: translate('upSchedulingBenefitSeries') },
      { icon: Mail, text: translate('upSchedulingBenefitInvites') },
      { icon: ReceiptText, text: translate('upSchedulingBenefitInvoices') },
    ],
  },
  calendar_sync: {
    icon: CalendarSync,
    title: translate('upCalendarTitle'),
    pitch: translate('upCalendarPitch'),
    benefits: [
      { icon: CalendarSync, text: translate('upCalendarBenefitSync') },
      { icon: Timer, text: translate('upCalendarBenefitBusy') },
      { icon: CalendarDays, text: translate('upCalendarBenefitFeed') },
    ],
  },
  expenses: {
    icon: Wallet,
    title: translate('upExpensesTitle'),
    pitch: translate('upExpensesPitch'),
    benefits: [
      { icon: Receipt, text: translate('upExpensesBenefitReceipts') },
      { icon: Tags, text: translate('upExpensesBenefitCategories') },
      { icon: Landmark, text: translate('upExpensesBenefitVat') },
    ],
  },
}
