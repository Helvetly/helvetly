'use client'

// Clients, typed by hand from docs/clients-contract.md.

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query'

import { type ApiError, request } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { SINCE_PRESETS, sinceDate, type SincePreset } from '@/lib/list-query'
import { MAX_FILE_BYTES, uploadInPacks } from '@/lib/upload-packs'
import { useDebounced } from '@/lib/use-debounced'

export type AddressField = 'street' | 'street_number' | 'zip' | 'city' | 'country'
export type ElectronicAddress = { scheme: string; id: string }

type StreetParts = {
  street?: string | null
  street_number?: string | null
  apt?: string | null
  country?: string | null
}

/** "Street 3/3" in Poland, "Street 3, Apt 3" elsewhere: the street line as printed, the stored fields stay separate. */
export function streetLine({ street, street_number, apt, country }: StreetParts): string {
  const line = [street, street_number]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' ')
  const unit = apt?.trim()
  if (!unit) return line
  if (!line) return unit
  return country === 'PL' && street_number?.trim() ? `${line}/${unit}` : `${line}, ${unit}`
}

export type Client = {
  id: string
  number: number
  name: string
  preferred_name: string | null
  is_company: boolean
  is_active: boolean
  archived_at?: string | null
  email: string | null
  phone: string | null
  street: string | null
  street_number: string | null
  apt: string | null
  zip: string | null
  city: string | null
  country: string | null
  internal_id: string | null
  note: string | null
  website: string | null
  vat_number: string | null
  electronic_address?: ElectronicAddress | null
  registration_number?: string | null
  /** ISO 3166-2 subdivision; for a Romanian address its county (RO e-Factura). */
  region?: string | null
  language: Language | null
  currency: string | null
  payment_terms_days: number | null
  tags: string[]
  /** false: overdue invoices get no dunning notices. */
  dunning_enabled?: boolean
  /** The XML attached to invoice emails next to the PDF (docs/delivery-contract.md). */
  einvoice_format?: EInvoiceFormat
  /** A German public body's routing ID; a new invoice's buyer reference (BT-10). */
  leitweg_id?: string | null
  /** The client signs in to the portal with its email, else its billing email (docs/portal-contract.md). */
  portal_enabled?: boolean
  /** When the portal invitation last went out; null before the first. */
  portal_invited_at?: string | null
  /** The client's first portal sign-in; null before it. */
  portal_signed_in_at?: string | null
  /** When the client chose `language` itself in the portal; null once a member changes it. */
  language_chosen_in_portal_at?: string | null
  /** The UID under which the Swiss UID register lists the client as active (missing from an older API). */
  verified_uid?: string | null
  /** When the register last confirmed it. */
  uid_verified_at?: string | null
  contacts: Contact[]
  /** Where a company's invoices and documents go: the company, or the participant each is for. */
  documents_to?: DocumentsTo
  billing_email: string | null
  is_draft: boolean
  missing_fields: AddressField[]
  files_count: number
  /** The client has a profile change request waiting for an owner or admin (docs/portal-contract.md). */
  pending_change_request?: boolean
  created_at: string
  updated_at: string
}

/** A client's pending request to change its own details, made in the portal. */
/** Address fields are approved or discarded together, as `address`. */
export const ADDRESS_FIELDS = ['street', 'street_number', 'apt', 'zip', 'city', 'country'] as const

export type ChangeRequest = {
  id: string
  fields: Record<string, string | null>
  current: Record<string, string | null>
  contact: { id: string; name: string }
  created_at: string
}

export const LANGUAGES = ['de', 'fr', 'it', 'en'] as const
export type Language = (typeof LANGUAGES)[number]

export type DocumentsTo = 'company' | 'participants'

/** A person's roles at a client: a contact (billing, correspondence), a participant (takes the service) or both. */
export type PersonRole = 'contact' | 'participant'

/** One person of a client (`client_contacts`). `role` is their job title. */
export type Contact = {
  id: string
  name: string
  role: string | null
  email: string | null
  phone: string | null
  is_primary: boolean
  /** Missing from an older API: a contact. */
  roles?: PersonRole[]
  /** A participant's own portal switch. */
  portal_enabled?: boolean
  /** When the participant's portal invitation last went out. */
  portal_invited_at?: string | null
  street?: string | null
  street_number?: string | null
  zip?: string | null
  city?: string | null
  country?: string | null
  vat_number?: string | null
}

export const rolesOf = (person: Contact): PersonRole[] => person.roles ?? ['contact']

/** The client's people with the role. */
export const peopleWith = (client: Pick<Client, 'contacts'>, role: PersonRole) =>
  client.contacts.filter((person) => rolesOf(person).includes(role))

/** The client's people a document can be sent to: contacts first, then participants, each address once. */
export function recipientPeople(client: Pick<Client, 'contacts'> | null | undefined) {
  if (!client) return []
  const people = [...peopleWith(client, 'contact'), ...peopleWith(client, 'participant')]
  return people
    .filter((person, i) => person.email && people.findIndex((p) => p.email === person.email) === i)
    .map((person) => ({ name: person.name, email: person.email ?? '' }))
}

/**
 * The recipient a document defaults to when a company sends to its participants: its only participant with an
 * email; null otherwise (several to choose from, or company mode).
 */
export function participantRecipient(client: Client | null | undefined): string | null {
  if (!client?.is_company || client.documents_to !== 'participants') return null
  const withEmail = peopleWith(client, 'participant').filter((person) => person.email)
  return withEmail.length === 1 ? (withEmail[0]?.email ?? null) : null
}

export type ContactInput = Pick<
  Contact,
  | 'name'
  | 'role'
  | 'email'
  | 'phone'
  | 'is_primary'
  | 'roles'
  | 'portal_enabled'
  | 'street'
  | 'street_number'
  | 'zip'
  | 'city'
  | 'country'
>

/** What "Make participant of…" moves, or moved, from a person client to the company. */
export type MergeResult = {
  dry_run: boolean
  done: boolean
  company_id: string
  participant_id: string
  match: 'chosen' | 'email' | 'name' | 'new' | 'done'
  counts: {
    invoices: number
    quotes: number
    instalment_plans: number
    engagements: number
    sessions: number
    documents: number
    folders: number
    shares: number
    invoices_addressed_to_person: number
    portal_enabled: boolean
  }
  suggest_participants_mode: boolean
}

export type ClientInput = Pick<
  Client,
  | 'name'
  | 'preferred_name'
  | 'is_company'
  | 'is_active'
  | 'email'
  | 'phone'
  | 'street'
  | 'street_number'
  | 'apt'
  | 'zip'
  | 'city'
  | 'country'
  | 'internal_id'
  | 'note'
  | 'website'
  | 'vat_number'
  | 'electronic_address'
  | 'registration_number'
  | 'region'
  | 'language'
  | 'currency'
  | 'payment_terms_days'
  | 'tags'
  | 'billing_email'
  | 'dunning_enabled'
  | 'einvoice_format'
  | 'leitweg_id'
  | 'portal_enabled'
  | 'documents_to'
>

export type ClientFile = {
  id: string
  name: string
  size: number
  content_type: string
  created_at: string
  uploaded_by: { id: string; name: string; avatar_url?: string | null } | null
  /** The kind, signed and date tags (`tags.Locked`); the list groups files by them. */
  locked_tags?: string[]
}

export type Page<T> = {
  data: T[]
  meta: { page: number; page_size: number; total: number; total_pages: number }
}

export const SORT_FIELDS = [
  'number',
  'name',
  'email',
  'city',
  'type',
  'phone',
  'status',
  'created_at',
  'updated_at',
] as const
export type SortField = (typeof SORT_FIELDS)[number]
export const STATUSES = ['active', 'inactive', 'draft', 'complete', 'archived'] as const
export type ClientStatus = (typeof STATUSES)[number]
export type ClientType = 'company' | 'person'

/** Everything that decides which clients the list shows, as in the URL. */
export type ListParams = {
  page: number
  /** Rows per page, a choice kept in this browser (not in the URL). */
  pageSize?: number
  search: string
  status: ClientStatus[]
  type: ClientType | null
  tags: string[]
  countries: string[]
  /** Contained in the name, email or city (the search's `name:`, `email:` and `city:`). */
  name: string
  email: string
  city: string
  created: SincePreset | null
  sort: SortField
  desc: boolean
}

export const PAGE_SIZE = 50
export const DEFAULT_PARAMS: ListParams = {
  page: 1,
  search: '',
  status: [],
  type: null,
  tags: [],
  countries: [],
  name: '',
  email: '',
  city: '',
  created: null,
  sort: 'created_at',
  desc: true,
}

const isSortField = (value: string): value is SortField =>
  (SORT_FIELDS as readonly string[]).includes(value)
const isStatus = (value: string): value is ClientStatus =>
  (STATUSES as readonly string[]).includes(value)

/** The list's state from the page URL. Anything unknown or malformed falls back to the default. */
export function parseListParams(query: URLSearchParams): ListParams {
  const page = Number(query.get('page'))
  const sort = query.get('sort') ?? ''
  const type = query.get('type')
  const field = sort.replace(/^-/, '')
  return {
    page: Number.isInteger(page) && page > 0 ? page : 1,
    search: query.get('q') ?? '',
    status: [...new Set(query.getAll('status').filter(isStatus))],
    type: type === 'company' || type === 'person' ? type : null,
    tags: [
      ...new Set(
        query
          .getAll('tag')
          .map((tag) => tag.trim())
          .filter(Boolean),
      ),
    ],
    countries: [
      ...new Set(
        query
          .getAll('country')
          .map((code) => code.toUpperCase())
          .filter((code) => /^[A-Z]{2}$/.test(code)),
      ),
    ],
    name: query.get('name')?.trim() ?? '',
    email: query.get('email')?.trim() ?? '',
    city: query.get('city')?.trim() ?? '',
    created: SINCE_PRESETS.find((preset) => preset === query.get('created')) ?? null,
    sort: isSortField(field) ? field : DEFAULT_PARAMS.sort,
    desc: isSortField(field) ? sort.startsWith('-') : DEFAULT_PARAMS.desc,
  }
}

const TEXT_KEYS = ['name', 'email', 'city'] as const

/** The list's state as URL query, leaving out defaults so links stay short. Keeps other keys. */
export function listParamsToQuery(params: ListParams, base = new URLSearchParams()) {
  const query = new URLSearchParams(base)
  for (const key of [
    'page',
    'q',
    'status',
    'type',
    'tag',
    'country',
    'created',
    'sort',
    ...TEXT_KEYS,
  ])
    query.delete(key)
  if (params.page > 1) query.set('page', String(params.page))
  if (params.search) query.set('q', params.search)
  for (const status of params.status) query.append('status', status)
  if (params.type) query.set('type', params.type)
  for (const tag of params.tags) query.append('tag', tag)
  for (const country of params.countries) query.append('country', country)
  for (const key of TEXT_KEYS) if (params[key]) query.set(key, params[key])
  if (params.created) query.set('created', params.created)
  if (params.sort !== DEFAULT_PARAMS.sort || params.desc !== DEFAULT_PARAMS.desc)
    query.set('sort', `${params.desc ? '-' : ''}${params.sort}`)
  return query
}

/** Server search starts at two characters, or at once for a client number ("12", "#12"). */
export function effectiveSearch(term: string) {
  const trimmed = term.trim()
  return trimmed.length >= 2 || /^#?\d+$/.test(trimmed) ? trimmed : ''
}

/** The API's list query for `params` (the API pages; export takes the same filters). */
export function apiQuery(params: ListParams, paging = true) {
  const query = new URLSearchParams()
  if (paging) {
    query.set('page', String(params.page))
    query.set('page_size', String(params.pageSize ?? PAGE_SIZE))
  }
  const search = effectiveSearch(params.search)
  if (search) query.set('search', search)
  for (const status of params.status) query.append('status', status)
  if (params.type) query.set('type', params.type)
  for (const tag of params.tags) query.append('tag', tag)
  for (const country of params.countries) query.append('country', country)
  for (const key of TEXT_KEYS) if (params[key]) query.set(key, params[key])
  if (params.created) query.set('created_from', sinceDate(params.created))
  query.set('sort', `${params.desc ? '-' : ''}${params.sort}`)
  return query
}

export type ClientArchiveAction = 'archive' | 'unarchive'
export type BulkClientAction =
  | 'activate'
  | 'deactivate'
  | ClientArchiveAction
  | 'delete'
  | 'enable_portal'
  | 'disable_portal'
  | 'invite_portal'

/** A bulk action's answer: `updated` for the changes, `sent` and the rest for `invite_portal`. */
export type BulkClientResult = {
  updated?: number
  missing_email?: number
  sent?: number
  portal_off?: number
  failed?: number
}

const path = (id: string) => `/clients/${encodeURIComponent(id)}`

export const clientsApi = {
  list: (params: ListParams) => request<Page<Client>>(`/clients?${apiQuery(params)}`),
  search: (term: string, signal?: AbortSignal) =>
    request<Page<Client>>(`/clients?${new URLSearchParams({ search: term, page_size: '8' })}`, {
      signal,
    }),
  get: (id: string) => request<{ data: Client }>(path(id)),
  create: (input: Partial<ClientInput>) =>
    request<{ data: Client }>('/clients', { method: 'POST', json: input }),
  update: (id: string, input: Partial<ClientInput>) =>
    request<{ data: Client }>(path(id), { method: 'PATCH', json: input }),
  remove: (id: string) => request<void>(path(id), { method: 'DELETE' }),
  setArchived: (id: string, action: ClientArchiveAction) =>
    request<{ data: Client }>(`${path(id)}/${action}`, { method: 'POST' }),
  sendPortalInvite: (id: string) =>
    request<{ data: Client }>(`${path(id)}/portal-invitation`, { method: 'POST' }),
  sendParticipantInvite: (id: string, contactId: string) =>
    request<{ data: Contact }>(
      `${path(id)}/contacts/${encodeURIComponent(contactId)}/portal-invitation`,
      { method: 'POST' },
    ),
  startPortalPreview: (id: string) =>
    request<{ data: { url: string; expires_at: string } }>(`${path(id)}/portal-preview`, {
      method: 'POST',
    }),
  bulk: (ids: string[], action: BulkClientAction) =>
    request<{ data: BulkClientResult }>('/clients/bulk', {
      method: 'POST',
      json: { ids, action },
    }),
  tags: () => request<{ data: { name: string; count: number }[] }>('/clients/tags'),
  /** The URL a typed website really answers on (https preferred, redirects followed); 422 when unreachable. */
  checkWebsite: (website: string) =>
    request<{ data: { website: string } }>('/clients/website-check', {
      method: 'POST',
      json: { website },
    }),
  addContact: (id: string, input: Partial<ContactInput>) =>
    request<{ data: Contact }>(`${path(id)}/contacts`, { method: 'POST', json: input }),
  updateContact: (id: string, contactId: string, input: Partial<ContactInput>) =>
    request<{ data: Contact }>(`${path(id)}/contacts/${encodeURIComponent(contactId)}`, {
      method: 'PATCH',
      json: input,
    }),
  deleteContact: (id: string, contactId: string) =>
    request<void>(`${path(id)}/contacts/${encodeURIComponent(contactId)}`, { method: 'DELETE' }),
  /** "Make participant of…": a dry run says what moves; without it the person client becomes the participant. */
  makeParticipant: (
    id: string,
    input: { company_id: string; participant_id?: string; dry_run: boolean },
  ) =>
    request<{ data: MergeResult }>(`${path(id)}/make-participant`, { method: 'POST', json: input }),
  changeRequest: async (id: string) =>
    (await request<{ data: ChangeRequest | null }>(`${path(id)}/change-request`)).data,
  approveChangeRequest: (id: string, reviewed: ChangeRequest, fields: string[]) =>
    request<{ data: Client }>(`${path(id)}/change-request/approve`, {
      method: 'POST',
      json: { fields, request_id: reviewed.id, created_at: reviewed.created_at },
    }),
  rejectChangeRequest: (id: string, reviewed: ChangeRequest, reason: string) =>
    request<void>(`${path(id)}/change-request/reject`, {
      method: 'POST',
      json: { reason, request_id: reviewed.id, created_at: reviewed.created_at },
    }),
  files: (id: string) => request<{ data: ClientFile[] }>(`${path(id)}/files`),
  deleteFile: (id: string, fileId: string) =>
    request<void>(`${path(id)}/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' }),
}

// Downloads go through plain links so the browser sends the session cookie and saves the file.
export const exportUrl = (params: ListParams) => `/api/v1/clients/export?${apiQuery(params, false)}`
export const exportIdsUrl = (ids: string[], archived = false) => {
  const query = new URLSearchParams({ ids: ids.join(',') })
  if (archived) query.set('status', 'archived')
  return `/api/v1/clients/export?${query}`
}
export const fileUrl = (id: string, fileId: string) =>
  `/api/v1${path(id)}/files/${encodeURIComponent(fileId)}`

export const clientKeys = {
  all: ['clients'] as const,
  list: (params: ListParams) =>
    ['clients', 'list', { ...params, search: effectiveSearch(params.search) }] as const,
  detail: (id: string) => ['clients', id] as const,
  files: (id: string) => ['clients', id, 'files'] as const,
  tags: ['clients', 'tags'] as const,
  changeRequest: (id: string) => ['clients', id, 'change-request'] as const,
}

/** Every tag in the workspace with how many clients use it, for autocomplete and filters. */
export function useClientTags(enabled = true) {
  return useQuery({
    queryKey: clientKeys.tags,
    queryFn: async () => (await clientsApi.tags()).data,
    staleTime: 60_000,
    enabled,
  })
}

/** Contacts are written through their own endpoints; the client (which embeds them) is refetched. */
export function useContactMutations(id: string) {
  const queryClient = useQueryClient()
  const onSuccess = () => {
    void queryClient.invalidateQueries({ queryKey: clientKeys.detail(id), exact: true })
    // The list's search covers contact names and emails.
    void queryClient.invalidateQueries({ queryKey: ['clients', 'list'] })
  }
  return {
    save: useMutation<Contact, ApiError, { contactId?: string; input: Partial<ContactInput> }>({
      mutationFn: async ({ contactId, input }) =>
        (contactId
          ? await clientsApi.updateContact(id, contactId, input)
          : await clientsApi.addContact(id, input)
        ).data,
      // Also after a failure: making a contact primary is shown before the server answers.
      onSettled: onSuccess,
    }),
    remove: useMutation({
      mutationFn: (contactId: string) => clientsApi.deleteContact(id, contactId),
      onSuccess,
    }),
    invite: useMutation<Contact, ApiError, string>({
      mutationFn: async (contactId) => (await clientsApi.sendParticipantInvite(id, contactId)).data,
      onSuccess,
    }),
  }
}

/** The status quick views over the list, as `status` values in the URL. */
export const STATUS_VIEWS = [
  { value: 'all', label: translate('all'), status: [] },
  { value: 'active', label: translate('active'), status: ['active'] },
  { value: 'draft', label: translate('drafts'), status: ['draft'] },
  { value: 'inactive', label: translate('inactive'), status: ['inactive'] },
  { value: 'archived', label: translate('archived'), status: ['archived'] },
] as const satisfies readonly { value: string; label: string; status: readonly ClientStatus[] }[]
export type StatusView = (typeof STATUS_VIEWS)[number]['value']

/** The quick view `status` is, or null for a combination only Filters can make. */
export function statusView(status: ClientStatus[]): StatusView | null {
  const view = STATUS_VIEWS.find(
    (entry) =>
      entry.status.length === status.length &&
      entry.status.every((value: ClientStatus) => status.includes(value)),
  )
  return view?.value ?? null
}

/** How many clients each quick view holds under the other filters: one count-only page each. */
export function useClientStatusCounts(params: ListParams) {
  // Paging and order change no count, so they stay out of the key.
  const base: ListParams = { ...params, page: 1, status: [], sort: 'created_at', desc: true }
  return useQuery({
    queryKey: [...clientKeys.list(base), 'counts'],
    queryFn: async () => {
      const totals = await Promise.all(
        STATUS_VIEWS.map(async (view) => {
          const query = apiQuery({ ...base, status: [...view.status] }, false)
          query.set('page_size', '1')
          const page = await request<Page<Client>>(`/clients?${query}`)
          return [view.value, page.meta.total] as const
        }),
      )
      return new Map(totals)
    },
    placeholderData: keepPreviousData,
  })
}

export const clientListQuery = (params: ListParams) => ({
  queryKey: clientKeys.list(params),
  queryFn: () => clientsApi.list(params),
})

export function useClientList(params: ListParams) {
  return useQuery({ ...clientListQuery(params), placeholderData: keepPreviousData })
}

export const clientQuery = (id: string) => ({
  queryKey: clientKeys.detail(id),
  queryFn: async () => (await clientsApi.get(id)).data,
})

export function useClient(id: string | null) {
  return useQuery({ ...clientQuery(id ?? ''), enabled: id !== null })
}

export function useClientFiles(id: string) {
  return useQuery({
    queryKey: clientKeys.files(id),
    queryFn: async () => (await clientsApi.files(id)).data,
  })
}

/** Clients for a picker: searched on the server, so there is no cap on how many exist. */
export function useClientSearch(term: string, enabled = true) {
  const search = effectiveSearch(term)
  const settled = useDebounced(search, 250)
  return useQuery({
    queryKey: ['clients', 'search', search],
    queryFn: ({ signal }) =>
      search
        ? clientsApi.search(search, signal)
        : request<Page<Client>>('/clients?page_size=8&status=active&sort=name', { signal }),
    enabled: enabled && (search === '' || search === settled),
  })
}

/** After a write: this client's cache, and the lists (they may sort or filter by what changed). */
function refresh(queryClient: QueryClient, client?: Client) {
  if (client) queryClient.setQueryData(clientKeys.detail(client.id), client)
  void queryClient.invalidateQueries({ queryKey: ['clients', 'list'] })
  void queryClient.invalidateQueries({ queryKey: ['clients', 'search'] })
  void queryClient.invalidateQueries({ queryKey: clientKeys.tags })
}

export function useSaveClient() {
  const queryClient = useQueryClient()
  return useMutation<Client, ApiError, { id?: string; input: Partial<ClientInput> }>({
    mutationFn: async ({ id, input }) =>
      (id ? await clientsApi.update(id, input) : await clientsApi.create(input)).data,
    onSuccess: (client) => refresh(queryClient, client),
  })
}

/** Sends the portal invitation (only ever by hand); the client comes back with the new `portal_invited_at`. */
export function useSendPortalInvite() {
  const queryClient = useQueryClient()
  return useMutation<Client, ApiError, string>({
    mutationFn: async (id) => (await clientsApi.sendPortalInvite(id)).data,
    onSuccess: (client) => refresh(queryClient, client),
  })
}

/** Makes a one-use link that opens the client's portal read-only as the member. */
export function useStartPortalPreview() {
  return useMutation<string, ApiError, string>({
    mutationFn: async (id) => (await clientsApi.startPortalPreview(id)).data.url,
  })
}

export function useDeleteClient() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: clientsApi.remove,
    onSuccess: (_, id) => {
      queryClient.removeQueries({ queryKey: clientKeys.detail(id) })
      refresh(queryClient)
    },
  })
}

export function useBulkClients() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ ids, action }: { ids: string[]; action: BulkClientAction }) =>
      clientsApi.bulk(ids, action),
    onSuccess: (_, { ids }) => {
      for (const id of ids) void queryClient.invalidateQueries({ queryKey: clientKeys.detail(id) })
      refresh(queryClient)
    },
  })
}

export function useDeleteClientFile(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (fileId: string) => clientsApi.deleteFile(id, fileId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: clientKeys.files(id) })
      void queryClient.invalidateQueries({ queryKey: clientKeys.detail(id) })
    },
  })
}

export const getChangeRequest = (clientId: string) => clientsApi.changeRequest(clientId)
/** The client's pending portal change request, or null; shared by the drawer's badge and card. */
export const useChangeRequest = (clientId: string) =>
  useQuery({
    queryKey: clientKeys.changeRequest(clientId),
    queryFn: () => getChangeRequest(clientId),
  })
/** Applies the chosen changes (field keys, `address` for the whole address); the others are discarded. */
export const approveChangeRequest = async (
  clientId: string,
  reviewed: ChangeRequest,
  fields: string[],
) => (await clientsApi.approveChangeRequest(clientId, reviewed, fields)).data
export const rejectChangeRequest = (clientId: string, reviewed: ChangeRequest, reason: string) =>
  clientsApi.rejectChangeRequest(clientId, reviewed, reason)

/** Who may delete clients (members can read, create, edit and attach files). */
export const canDeleteClients = (role: string | undefined) => role === 'owner' || role === 'admin'

/** Uploads files in packs under 95 MB with one progress (0–1); rejects with the server's error, e.g. an unsupported type. */
export function uploadClientFiles(
  id: string,
  files: File[],
  onProgress: (share: number) => void,
): Promise<ClientFile[]> {
  return uploadInPacks<ClientFile>(`/api/v1${path(id)}/files`, files, MAX_FILE_BYTES, onProgress)
}

export type EInvoiceFormat = 'none' | 'xrechnung_ubl' | 'xrechnung_cii' | 'peppol' | 'factur_x'

export const EINVOICE_FORMATS: { value: EInvoiceFormat; label: string }[] = [
  { value: 'none', label: translate('pdfOnly') },
  { value: 'xrechnung_ubl', label: translate('xrechnungUBL') },
  { value: 'xrechnung_cii', label: translate('xrechnungCII') },
  { value: 'peppol', label: translate('peppolBIS') },
  { value: 'factur_x', label: translate('facturX') },
]

/**
 * A German public body's Leitweg-ID, as the server checks it: coarse part, optional fine part and two check digits
 * (ISO/IEC 7064 MOD 97-10 over the whole ID, letters as 10–35).
 */
export function isLeitwegId(value: string): boolean {
  const id = value.trim().toUpperCase()
  if (!/^[0-9]{2,12}(-[A-Z0-9]{1,30})?-[0-9]{2}$/.test(id)) return false
  let rest = 0
  for (const c of id.replaceAll('-', '')) {
    const n = Number.parseInt(c, 36)
    rest = (rest * (n > 9 ? 100 : 10) + n) % 97
  }
  return rest === 1
}
