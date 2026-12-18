# AGENTS.md

Rules for coding agents (and people) working in this repository. If the code and this file disagree, the code wins;
fix this file in the same change.

## 1. What this is

Helvetly is business-management software for small companies: workspaces and sign-in, clients, quotes and invoices
(Swiss QR bills for CH/LI, SEPA payment QR codes for AT/DE, e-invoice XML), expenses, documents, e-signatures, a client portal, books and VAT exports, employees and a payroll register,
optional Stripe subscription billing and optional AI features. See README.md for the feature list and limits.

This repository holds the application only. Deployment of any particular installation (servers, DNS, credentials)
is not part of it, and nothing here may depend on a private checkout or a secret beyond the CI run's own token.
The two exceptions sit outside CI: the release hand-off to deployment (`DEPLOY_DISPATCH_TOKEN`, in
`.github/workflows/release.yml`) and the CLA check (`CLA_SIGNATURES_TOKEN`, in `.github/workflows/cla.yml`).
Outside contributions need the CLA (`ICLA.md`, `CCLA.md`, CONTRIBUTING.md).
This repository has no `docs/` folder and gets none: design notes, plans, reports and agents' working documents live
in the maintainers' separate documentation repository. Comments that cite `docs/…` refer to it; here the code and tests
are the reference.

## 2. Layout

| Path                         | Package                       | What it is                                                      |
| ---------------------------- | ----------------------------- | --------------------------------------------------------------- |
| `apps/api`                   | `@helvetly/api`               | Go HTTP API; builds the single `helvetly` binary                |
| `apps/platform`              | `@helvetly/platform`          | Next.js app for signed-in users, static export                  |
| `apps/portal`                | `@helvetly/portal`            | Next.js client portal (own host), static export                 |
| `apps/web`                   | `@helvetly/web`               | Next.js public website, static export                           |
| `packages/i18n`              | `@helvetly/i18n`              | Typed ICU translations, locales and static-export configuration |
| `packages/ui`                | `@helvetly/ui`                | shadcn/ui components, theme, `globals.css`, `cn`                |
| `packages/typescript-config` | `@helvetly/typescript-config` | `base.json`, `nextjs.json`                                      |
| `packages/vitest-config`     | `@helvetly/vitest-config`     | Shared Vitest config and test setup                             |
| `e2e`                        | `@helvetly/e2e`               | Playwright E2E and visual tests against the real API            |

## 3. Architecture

- **One binary.** `apps/api` embeds the static exports of `apps/platform` and `apps/portal`
  (`apps/api/internal/platform`, `go:embed`). `/api/*` is the JSON API on every host; other paths are served from
  the portal's files for `PORTAL_URL`'s host and from the platform's for any other. `Dockerfile` builds the image.
- **No server runtime in the frontends.** Platform and portal are `output: 'export'`: no route handlers, server
  actions, middleware or request-time rendering, no dynamic routes without `generateStaticParams`. Data comes from
  the Go API via relative `fetch('/api/...')`; in development `next dev` rewrites `/api/*` to `API_URL`.
- **Languages.** Marketing is one static build (and one `next dev`) for every language: English keeps root URLs in `app/(default)`, and `app/[lang]/[...path]` renders those pages at translated paths under each language prefix; pages get the language from the route and words come from `translatorFor(lang)` or a `perLanguage` builder, never from module-level constants. Platform and portal use one static build with unprefixed routes: `?lang` selects and saves `helvetly.language` in localStorage, then the stored preference, the browser's languages and English are the fallbacks. Language changes reload the page to update module-level labels. In the portal a login's own choice (Profile → Language, or the account menu's language dialog) is also saved to its account (`portal_languages`, per client and address like its photo; `GET/PUT /api/v1/public/portal/preferences`) and switched to once per login after the session loads, unless the URL has `?lang` or it is a member's preview. Number and date format is separate from the language: `numberLocale` (and `dateLocale` for worded dates in the interface language) is the workspace's `number_format` (owners and admins, Settings → Workspace; the platform saves it as `helvetly.format` and reloads when it changes), else the browser's first language with a region, else the language's own; the portal and the website never take the workspace's. Go-rendered PDFs and email keep their own format. Put interface text in the owning app's `src/messages/en.json` (shared controls in `packages/ui`). Use `publicHref(path, locale)` from `@helvetly/i18n/public-href` for public-site links. Keep published slugs stable in `packages/i18n/src/route-slugs.json`; API paths and protocol identifiers stay stable. No request-time rendering. API error messages are written in English in the Go code and answered in the UI's language: the platform and portal send it as `Accept-Language`, and `auth.WriteError` translates the message and `details.fields` from `apps/api/internal/apimessages/messages/<lang>.json` (keyed by the English text). A new fixed error message needs its translation in every catalog (`TestCatalogsCoverEveryMessage` fails otherwise); a message built at runtime stays English. Notifications are stored as an event and its data and worded when read (`notifications/render.go`) from per-event ICU-style templates in `apps/api/internal/notifications/messages/<lang>.json` (all seven languages, `TestCatalogsMatch` holds them to English): the bell in the `Accept-Language`, the emails in the person's `users.language` (the platform saves the UI language with `PUT /api/v1/account/language` when it reads the session), else the workspace's document language, else English; Helvetly's own email footer follows a member email's language. Producers store ids, numbers, names, ISO dates and session times (`starts_at`/`ends_at`), never sentences.
- **Website.** `apps/web` is its own static export (every route known at build time); `build` also runs the internal
  link check (`scripts/check-links.mjs`). It renders the legal texts in `apps/web/content/legal`.
- **API mocks** (`src/mocks` in platform and portal) are test fixtures only: Vitest (`msw/node`) and Storybook.
- **Go API**: standard library first (`net/http`, `log/slog`, `embed`); `cmd/helvetly` wires, `internal/<area>` is
  one package per concern; handlers depend on interfaces passed in from `main`. PostgreSQL through `internal/store`
  (pgx, hand-written SQL, goose migrations embedded and applied at start). Migrations are named by their UTC creation
  time (`touch apps/api/internal/store/migrations/$(date -u +%Y%m%d%H%M%S)_<name>.sql`) and applied out of order, so one
  merged after a later one was released still runs; a merged migration never changes. `20261201143301_init.sql` is the
  baseline that replaced the numbered migrations 00001 to 00130 (same schema and reference data): a database they
  made is recorded at the baseline without running it (`store.adoptBaseline`); one short of 00130 must first run
  v0.10.96, the last release with them. Files through `internal/storage` (any S3 API). Money only through the pure calculators (`internal/invoicecalc`, `vatcalc`, `ledgercalc`, `instalcalc`,
  `dunningcalc`), PDFs through `internal/invoicepdf` and `internal/pdffont`.
- **Auth** (`internal/auth`): passwordless (Google OIDC, email code, passkeys), sessions bound to one workspace,
  `SignedIn` wraps signed-in routes and requires `X-CSRF-Token` on non-GET requests; personal API tokens
  (`Authorization: Bearer hvt_…`) reach only the operations in `internal/openapi/openapi.json` and `POST /api/mcp`.
  With billing enabled, `api_access` allows creating tokens on Basic, Pro and Business. Free cannot create new
  tokens. A move to Free does not revoke valid tokens, and the workspace's current permissions and plan limits
  still apply to requests. An operator signs a person in through a one-use login link (`login_links`, only the token's hash
  stored), made only on the server's command line (`helvetly login-link`), never through the app or an API token: the
  platform's `/signin/link#<token>` posts it to `POST /api/v1/auth/login-link` (rate limited per client address), which
  opens a normal session in the link's workspace while the person is still a member, skips the two-factor step and is
  audited as `auth.login_link_used`; an unknown, used or expired link answers 410 `link_invalid`.
- **Optional Google Ads measurement**: on the hosted marketing site, a Google ad click offers a choice in the
  page footer (`helvetly_ads`, 180 days). Only after consent, an isolated frame on the API origin handles attribution
  and the first successful email or Google registration. Its short-lived host-only marker carries a random conversion
  ID for deduplication, independent of the account, workspace and session. The Google Ads tag has no access to the
  platform page; analytics on ordinary pages denies advertising consent. Other installations and the portal do not
  load this frame. A fresh consent also covers the first paid subscription. A new workspace stores a hash of
  that browser’s consent identifier and a separate random transaction ID for up to 90 days. Only a confirmed
  nonzero Stripe subscription payment qualifies. The owner’s consenting browser can send that ID on return
  for ten minutes after first seeing it. The payment amount and billing identifiers stay out of the tag.
- **Portal scope** (`internal/portalscope`): the one place that decides whose client portal a request is for. Every
  workspace has a slug (`portal_slugs`: its current one, plus every earlier one, which redirects pages to the current
  and is never given to another workspace, by a 302 that is never cached since a workspace may take an earlier slug back;
  reserved words refused; changes audited). Slug lookups are rate limited per client address before the database is asked. Its portal is
  `PORTAL_URL/w/<slug>/`: the resolver strips the prefix and puts the workspace in the request context, so the same
  static portal serves it and its API calls go to `/w/<slug>/api/…`; an unknown slug is the portal's 404. `GET /api/v1/public/portal/scope` names the workspace only while its portal is open (plan and a client with it on). An owner or admin can turn the whole portal off (`workspaces.portal_off`, audited): sign-in and every session are refused at once, no invitation goes out, each client's own switch is kept, and the scope answers `portal_closed` (the portal's "not available" page, naming nobody).
  A client's own login sets its language of emails and new documents (`clients.language`, de/fr/it/en) in Profile → Language through `PUT /api/v1/public/portal/preferences` (`email_language`): saved at once, audited `portal.email_language_chosen`, and marked `clients.language_chosen_in_portal_at` (the client drawer says "Chosen by the client in the portal") until a member changes the language; a participant's session can set only its own portal language (403 otherwise). Every client email follows `clients.language`: portal invitations and sign-in codes, scheduling and engagement emails, and new invoices and quotes (whose emails, reminders, dunning and confirmations keep the document's own language).
  On the clients list, members with client write access can enable or disable the portal for selected clients when the plan includes it and the workspace portal is on.
  Enabling emails nobody and reports those skipped for lack of a login email. Disabling ends their portal sessions. Portal
  invitations go out only when a member sends one (`POST /api/v1/clients/{id}/portal-invitation` from the client drawer's
  Portal card, or the list's bulk `invite_portal`, which reports those sent, skipped for no email or a portal off, and failed). Under a scope,
  sign-in looks only at that workspace's clients (the same answer whether or not the address exists) and the session
  (`portal_sessions.scoped`, its own cookie per workspace) is valid only there and switches only among that workspace's clients. The shared portal (`PORTAL_URL` itself)
  signs nobody in: unscoped start and verify answer `portal_link_required`, unscoped sessions are not read, and its
  page only emails an address the links of its suppliers' open portals (`POST /api/v1/public/portal/auth/links`:
  the same 202 for every address, limited per client address and per recipient). Links in email come from `CanonicalURL`, and the platform shows, copies and opens it (`canonical_url` of `GET /api/v1/workspace/portal`). A person
  signs in as a participant of a company client (`portal_sessions.participant_id`): their address is a person with the
  participant role, their own `portal_enabled`, the client's portal and the workspace's on (re-checked on every read;
  start, end and access changes audited as `portal.participant_*`; the invitation, sent only by hand from their row in
  People (`POST /api/v1/clients/{id}/contacts/{contact_id}/portal-invitation`, recorded in
  `client_contacts.portal_invited_at`), comes from the business in the client's language). Such a session reaches only `portal/participant.go`'s routes, each filtering by the participant:
  their own sessions and requests, documents shared with them and, in participants mode, invoices addressed to them and
  signature requests they sign; everything else is 404. A member who can read a client
  opens its portal as a read-only preview (`POST /api/v1/clients/{id}/portal-preview`, session-only: a hashed one-use link for 5 minutes, then a session of at most 30 with `portal_sessions.preview_by` and its own cookie beside the client's), where every write but ending it answers 403 `preview_read_only`, nothing is recorded on the client or notified, and start and end are audited (`portal.preview_*`).
- **Client people** (`client_contacts`, `clients/contacts.go`, `clients/merge.go`, 00085): each person of a client is a
  `contact` (billing and correspondence; exactly one primary among contacts, never a participant alone) and/or a
  `participant` (takes the service); only a company has participants (a person client is its own), checked on every
  write with the client's row lock. The client drawer's People tab shows both groups; the Overview keeps the primary
  contact. A company's `clients.documents_to` (`company` default | `participants`) decides where its invoices and
  documents go, for new drafts and sends only, never an issued invoice. A session's event, an engagement and its entries
  may name one participant of their client (`participant_contact_id`, validated to be a participant of that client):
  the session's client email (invitation, update, cancellation, reminders, `.ics`) goes to the participant, entries
  carry the session's participant, else the engagement's. Invoices stay under the company: in company mode lines made
  from sessions or entries end with "· <participant>"; in participants mode a session invoice is made per participant
  and a participant's engagement invoice is addressed to them (`invoices.participant_contact_id`): the buyer is the
  participant's name with their own address (else the company's) and VAT number (else the company's), and the
  invoice email, reminders, dunning and payment confirmation go to them (`invoices.addressee`, `store.clientEmail`).
  Send dialogs offer the client's contacts and participants; in participants mode quotes and templates default to the
  only participant with an email. An invoice import whose buyer is a participant of a company (email exactly, else
  name with the person's or company's email domain, else the name alone when unique) goes to that company addressed
  to them (`store.ImportParticipant`). "Make participant of…" (`POST /api/v1/clients/{id}/make-participant`, owners
  and admins, `dry_run` previews counts) moves a person client's invoices (number, buyer snapshot and PDF unchanged),
  quotes, plans, engagements, sessions, links, shares and Clients/<person> folders onto the company with the participant
  set, fills what the person lacks, deletes the client (`clients.merged_into`, a repeat answers done) and logs
  `client.merged_into_participant` as a new financial event, never editing older ones. Documents can be shared with one
  participant (`document_participant_shares`).
- **Client archive** (`clients.archived_at`): members with client write access can archive or restore a client
  (`POST /api/v1/clients/{id}/archive|unarchive`, or actions `archive` and `unarchive` at `/api/v1/clients/bulk`).
  Only `status=archived` lists archived clients. Restore puts them in Inactive. Archive and restore changes are
  audited per client. The client, its history and its files stay readable. Issuing an invoice for an archived
  client requires restoring the client first (`422 cannot_issue`, reason `client_archived`).
- **Invoice emails** (`store.InvoiceEmails`, `GET /api/v1/invoices/{id}/emails`, the drawer's Emails tab): one
  history, newest first, of every email Helvetly sent the client about an invoice, merged on read from
  `invoice_deliveries` (the invoice, payment confirmations, and the instalment reminders members sent by hand before
  instalments were dunned), `dunning_notices` and `reminder_log` (the automatic instalment reminders from before then):
  kind, recipients, time, sender (null = automatic) and `confirmed` (false: the mail server's answer is unknown, never
  sent again by itself). "Mark as sent" records no email. `GET …/deliveries` keeps listing the invoice and payment
  confirmations only.
- **Bank payment reconciliation** (`internal/camt`, `invoices/bank_payments.go`): Invoices → Import bank payments or a
  workspace API token with invoice write scope posts CAMT.053/054 to `POST /api/v1/invoices/bank-payments`. Only
  booked credits match, by issued invoice account, currency and RF/QRR reference (including instalment references),
  or by a reference or invoice number in remittance with an exact outstanding amount. For Swiss QRR, CAMT can
  identify the creditor QR-IBAN in the transaction or in the entry reference. Unique matches use the normal
  payments balance and audit path. Workspace transaction receipts are claimed in the same transaction as the payment.
  The per-credit result identifies unmatched, ambiguous, duplicate, future-dated and closed-period credits.
- **Payment reminders** (`internal/dunning`, `dunningcalc`): one engine for every issued, open, receivable invoice, in
  up to ten steps (before the due date, after it, after the previous one) with fees, default interest (OR 104) and a
  letter with the invoice’s payment QR when enabled. An invoice with an instalment schedule runs the steps for each open instalment from that
  instalment's due date, for what is open of it (`dunning_notices.seq`, 0 = the whole invoice; the letter names the
  instalment and carries its reference); a plan's partial is an invoice of its own. The automatic steps run under
  settings `dunning.enabled` for plain invoices and `instalments.reminders_enabled` ("Also for instalments", Settings
  → Documents → Dunning and Client emails) for invoices paid in instalments; an invoice's pause (an instalment
  invoice's own `reminders_enabled` off counts as one), a client's opt-out and the plan's `invoice_reminders` stop
  them. `GET /api/v1/invoices/{id}/dunning` answers the most pressing step (`next.seq`); "Send now" sends it by hand,
  automatic or not. Reminders sent by the instalment reminders before 20261202124635 (`reminder_log`) count as the
  steps up to their day (`dunningcalc.Reached`), so none goes out twice.
- **Custom portal domains** (`internal/customdomains`, Business feature `custom_portal_domain`, off without
  `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ZONE_ID` and `CUSTOM_DOMAIN_TARGET`): a workspace's portal on its own host
  through Cloudflare for SaaS custom hostnames (`workspace_domains`: one per workspace and hostname among rows not
  removed). The workspace adds a CNAME to the target and the TXT record Cloudflare names (`_cf-custom-hostname.<host>`);
  the row is stored first (it reserves the name), then the custom hostname is made (`context.WithoutCancel`, deleted
  again when the row cannot be stored). Active only when Cloudflare reports the hostname and its certificate active
  and the app found the TXT record itself once (`verified_at`): Cloudflare activates on the CNAME alone. Checks go by
  id (`Get`, or `Refresh` while on the way), never a zone listing; a duplicate on create is adopted only when it is
  the domain's own or no other row ever held it, else made afresh, and "taken" only when the zone does not have it.
  Due domains are claimed with `FOR UPDATE SKIP LOCKED` and checked by a small pool; the client spaces calls (two a
  second) and pauses on 429. One pending or failed for 14 days is released (its hostname deleted), not a proven one
  the plan turned off; a workspace with the take-over TXT record `_helvetly-verify.<host>` (an HMAC of workspace and
  host under `SECRET_KEY`) takes over a name another holds without proof; a deleted workspace keeps it for 30 days. A
  daily cleanup deletes the zone's hostnames of names the app had that no domain holds.
  `portalscope` resolves an active domain's Host first (cache of 15 s, at most 10 000 hosts, uncached lookups rate
  limited per client address, `Forget` on change, the plan checked): pages at the root, only
  `/api/v1/public/portal/…` and the health checks as API, never the platform. Any other foreign host (not ours, not
  loopback) gets 404 for everything but the health checks. `/w/<slug>/` pages 302 to the active domain, and
  `CanonicalURL` returns it. Cookies stay host-only and named per workspace.
- **Ledger charts of accounts** (`internal/ledgercalc/charts.json`, data, never code): each chart (CH/LI KMU, DE SKR 03
  and SKR 04, AT, FR, …, GB, US, and a generic one for any other country) gives every posting role its number and local
  name, the number format and the income-statement classes; a workspace that never saved its accounts gets its seller
  country's default chart, a saving keeps its `chart` (none = KMU, saved before charts) and never changes by itself, and
  the trial balance's names, the opening carry and payroll booking defaults follow it. Its `expense_roles` group the
  expense category catalogue (`store.CategoryPresets`, whose numbers are the KMU's) under the categories list's headings
  (`group` of a category), and a chart's `expenses` give each role its account (else the chart's role account, else its
  `other`; a chart without them, KMU and generic, keeps the catalogue's). A catalogue category whose account no person
  changed (`expense_categories.chart_account`, 00125) follows the chart (`SyncCategoryAccounts`: on listing, on import
  and when the ledger's accounts are saved), unless an expense of it is booked; a new or changed category account must
  be of the chart's format (an unchanged one stays).
- **Financial records**: issuing and payments check closed periods and write the hash-chained `financial_events`
  log in the same transaction; a database trigger refuses edits. Signatures keep their own append-only trail.
- **Documents system folders** (`store/queries_system_folders.go`, `documents/system.go`): every workspace has the
  top-level `Clients`, `Expenses` and `Tax Documents` folders, and below them `Clients/<client>/<Invoices|Quotes|Engagements|Signatures|Documents>/<year>`
  (and `Clients/<client>/Documents/<year>/Contracts`, kind `contracts`, and `Clients/<client>/Documents/<year>/Bank Statements`,
  kind `client_bank_statements`), `Expenses/<year>/<category>` and `Tax Documents/<year>`
  (`document_folders.system_kind`, `system_ref` = the client or the expense category; none for `Uncategorised`). The app makes them on demand (`ClientRecordFolder`, `ClientBankStatementsFolder`, `ExpenseYearFolder`, `TaxDocumentsFolder`, missing roots on
  the folder list), adopts a plain folder of the same name (a client's `Bank Statements` and `Tax Documents` also by their German, French or Italian
  names, stored in English; `Tax Documents` also a plain top-level `Tax`, `Steuern`, `Impôts` or `Tasse` folder, but only one that is empty or AI filing made, never a person's folder with files), renames a client's folder or a category's folders (one per year) with it, moves a
  draft's files that still sit in its folder when its category or year changes, and refuses to rename, move or trash any of them (`409
  system_folder`); people still file into them and make plain folders inside. Typed ones are stored by their English
  name and answered in the asker's language (`?lang`, `Accept-Language`; the platform translates by `system_kind`).
  A contract made from a quote goes to its `Contracts` folder. An issuer import and the startup repair file the existing legal original by its invoice client and issue year, leaving files with competing record owners in place. A file retained by a record cannot be moved by a user. Its logical folder is independent of its storage key. An invoice's payment or refund can link files (`document_links` target `payment`/`refund`, `documents/payment_files.go`, `POST|DELETE /api/v1/invoices/{id}/payments|refunds/{…}/documents`): an upload goes through the documents upload path into the client's `Documents/<payment year>/Bank Statements` as a `payment-confirmation`, a picked document stays where it is; while linked it is a record file (no move, trash or organizing; Group by type counts it as a payment confirmation), unlinking or deleting the payment frees it; attaching and unlinking are audited (`invoice.payment_file_*`), never money events, and closed periods do not stop them. Issuing an invoice and sending a quote file their PDF there as a document sharing the record's object (kept while
  `pdf_key` or a sent revision in `quote_revisions` points at it), client uploads go to the client's `Documents/<year>`, receipts to `Expenses/<year>/<category>`;
  `BackfillSystemFolders` (once per start, idempotent) files what came before and turns the earlier
  `Expenses/<category>/<year>` folders into `Expenses/<year>/<category>` (files and people's folders, trashed ones too,
  move along; the emptied old folders are deleted). It also takes apart the top-level `Bank Statements/<year>` of
  migration 00079 (`RepairBankStatementsRoot`: empty, it is deleted with its year folders; else each file of one client
  moves to that client's `Documents/<year>/Bank Statements`, the emptied year folders go and the rest stays as plain
  folders, its files keeping the `bank-statement` kind) and empties a plain folder straight in a client's
  `Documents/<year>` named like a folder of statements or credit advices (`Gutschriften`, `Kontoauszüge`, `Payment
  confirmations`, … in the app's languages), holding no folders and only `bank-statement` or `payment-confirmation`
  files of no invoice or expense, into that client's `Documents/<year>/Bank Statements`, then deletes it
  (`RepairMisfiledStatementFolder`; such folders carry no AI marker in the database, so the name and contents decide).
  Each repair is audited as `documents.folder_repaired`. AI filing and organizing put a known
  client's records and expenses only into these paths (`documents/record_paths.go`), never folders of their own there.
  An account statement of a bank or payment provider, a credit advice (Gutschrift) or a payment confirmation of a known
  client (the client its record path, record number, client link or text names) goes to that client's
  `Documents/<year>/Bank Statements` (`documents/bank_statements.go`), the year of its period end or value date, else
  its folder's or name's, else the upload's in the workspace's zone: filing when the model's `kind` is `bank-statement`
  or `payment-confirmation` (or, for a statement, its name or text looks like one: statement words, CAMT.053 or MT940,
  an IBAN with opening and closing balances, and the model names no other kind), organizing when its kind or name and
  text say so. In that folder a file without a filed kind is a `bank-statement`; a payment confirmation stays one. A
  statement of nobody keeps its kind and is filed like any other document (a plain folder in the asker's language, or
  none), never into a system folder; a payment confirmation of nobody as before. A tax document (tax return, assessment,
  provisional tax bill, VAT return or statement of the tax authority, withholding tax, tax certificate: the model's kind
  `tax-document`, or its name or text clearly says so, `documents/tax_documents.go`) goes to `Tax Documents/<year>`, the
  tax year it is about (else its name's year, else the upload's), never into Clients or Expenses; a social security bill
  is an expense receipt. A file of an invoice, quote or expense, or one the model names another kind or files as an
  invoice, quote or receipt, never goes to either. Existing files move only by an applied organize proposal (or the
  start-up repairs above). Plain folders they make are named in the asker's language (the uploader's, kept on the filing; else the workspace's document language, else English), never the document's: a common kind named otherwise is translated, and an existing folder of that kind in any language is used instead of a new sibling (`documents/folder_language.go`); people's folders are never renamed.
  Before the model is asked, a file that is one of the workspace's invoices or quotes by identity (the PDF it shares,
  the imported invoice it is the original of) goes straight to its client's folder (`documents/record_match.go`). A
  record number in its name or text (separators ignored) only names the record's client and year, and the model is told
  the record and decides the kind: a payment confirmation or bank statement of it (the model's kind, a
  `payment-confirmation` or `bank-statement` kind the file already has, or its name: paid, bezahlt, Zahlung,
  Gutschrift, payment or instalment words, an ordinal such as `_1st` or `3rd`, `1. Rate` or a lone digit after the
  number) goes to the client's `Documents/<year>/Bank Statements` with a reason such as "Payment confirmation for
  invoice 2026/IN/031 (1st instalment)."; anything else is the record, filed under its Invoices or Quotes as before.
  Several records found leave it to the model. A client's contract
  goes to its `Contracts` folder only when the model says it is a completed contract (`is_completed_contract`) and
  neither its name nor its text looks like a template, sample, draft or blanks (`completedContract`); else to the
  client's `Documents/<year>`; the reason is kept (`document_filings.contract_reason`). Imported contracts keep their name. An invoice or quote
  the model files outside Clients goes to the client's folder when the file names one client (whole name or UID). When organizing existing documents, a contract tag also puts a document in its
  client's Contracts folder when its client and year are known, unless the file name marks a template, sample or draft.
- **Staged uploads** (`staged_uploads`, 00087, `documents/staged.go`, `store/queries_staged_uploads.go`): a file
  uploaded but not placed yet is no Document, so no list, search, group, count, share, export or Heidi answer sees it;
  its object is counted (`ReserveObject`) like any upload. With AI approved, Documents' Upload stages each file first
  (`POST /api/v1/documents/staged`: the upload's checks, a duplicate of a live Document or of the batch refused with 409
  `duplicate_file`), then the member who staged the batch chooses "Just upload" (`…/staged/{batch}/confirm` into the
  folder they were in, queued for AI filing as any upload) or AI smart grouping (`…/analyze`, a few files per request,
  the organize proposals from the automation pool; then `…/confirm` with the reviewed rows, applied as an organize run
  sets folder, tags and kind; audited `documents.upload_filed`); closing deletes the batch (`…/cancel`). Without AI the
  upload goes straight into the folder as before. An import's uploads are staged too (purpose `import`, never a
  Document): a record promotes its file to a Document only when it is the record's original (an invoice issued
  elsewhere, an expense's own receipt, a ZIP entry's too, filed in the expense's `Expenses/<year>/<category>`; imported
  expenses whose receipt was kept without a Document before get one at start, `FileImportedReceipts`, audited as
  `documents.folder_repaired`); the rest is deleted once every record is created or skipped, or the import is
  discarded or expires. A job deletes staged files left for 24 hours (an open import's sources wait for the import's
  own expiry), and storage releases their bytes once it confirms the delete. Earlier imports' ZIP or CSV sources still
  in Documents that nobody placed, tagged, linked or shared and that are no record's are moved into the staging area at
  start (deleted a day later; audited `documents.import_sources_removed`). Session-only.
- **Automatic tags** (`tags.Auto`, `store/queries_document_autotags.go`): a file's tags say what it is, from its record
  first, then its system folder, then its `documents.filed_kind` (the kind AI filing or organizing found, or a client
  document's upload type): the kind (`tags.Kinds`, one line each: every invoice kind through `tags.InvoiceKinds`, a test
  failing for a kind without one, plus `quote`, `contract`, `engagement`, `receipt`, `payment-confirmation`, `consent`,
  `power-of-attorney`, `bank-statement`, `tax-document`), `signed` once its signature request completed, `year-<yyyy-mm>` (year only if the month is
  unknown), the client's name (`tags.ClientTag`: its slug, `client-<slug>` only when the slug reads as another automatic
  tag), the record's number (`2026-q-001`), `expense-<category>` and `from-quote-<number>`. `store.AutoTag` runs inside
  the writes that file (`CreateDocument`, `UpdateDocument`, `AddDocumentLink`, `AddQuoteContract`, `AddQuoteRevision`,
  `CompleteSignatureRequest`, `SetDocumentKind`, a client's rename) and at startup for files not yet current
  (`BackfillAutoTags`). `documents.auto_tags` names them (outlined chips), `documents.locked_tags` those only the record
  or filing sets (`tags.Locked`: kind, signed, date, number): they always follow it, nobody removes them, and kind,
  signed and date tags (`tags.ProtectedPattern`) are never typed onto a file by a person (422) or the AI's free tags. One
  no longer computed leaves; another one a person removes (`SetOwnDocumentTags`), such as the client's, goes to
  `removed_auto_tags` and never comes back, also after the client's rename. The app's own tag writes (`SetDocumentTags`)
  keep them, and they take no room of a person's 10. The platform's kind labels (`lib/document-tags.ts`) are held to
  `tags.Kinds` by a Go test.
- **Document sharing** (`internal/documents/shares.go`, `share_links.go`): client portal shares optionally expire.
  The portal checks expiry for lists and downloads, and streams time-limited shares directly. A client's contract is
  shared with its portal by the app (`store.AutoTag` → `shareContract`, 00129, also the start-up backfill): a file in
  the client's `Contracts` system folder, not a record's file (a contract made from a quote is shared by hand or
  reaches the portal through its signature request), not sent for signature and not named like a template, sample or draft (`tags.TemplateWords`); in
  participants mode the one participant whose name the file name holds gets it (`document_participant_shares`), else
  the company. Such shares carry `auto`; `documents.auto_shared_with` remembers whom, so a share a person stops never
  comes back while that stays the same, and leaving the folder removes only an `auto` share (a person changing its
  expiry makes it theirs). Never automatic: bank statements (they hold other clients' and the business's own
  movements), payment confirmations, plain folders, HR files. Not audited, like a person's share of a file. Public share links are
  session-managed and revocable (`document_share_links`), with only a hash of the random token stored. The link puts
  the token in a URL fragment. The recipient opens the download page and chooses Download, which submits the token
  in a POST body and streams the complete file without a separate storage URL. A one-time link is claimed atomically
  on that POST after opening the storage object. Expired, used, revoked and inaccessible links give the same result.
  HR files cannot be shared. A member needs Documents access and read access to every source record of a filed
  document (including paid invoices, archived originals, quote revisions and contracts, receipts and signed copies).
  Quotes and invoices share the member's invoice permission; personal API tokens also need the corresponding source
  scope. The checks cover document reads, lists, grouped archives and shares, including staff previews and
  signed-in members redeeming existing links. Previously queued ZIPs without a file manifest must be regenerated.
  External recipients keep their existing grants. The workspace export omits public share credentials.
  A whole folder can be shared too (`documents/folder_shares.go`, `store/queries_folder_shares.go`, 00128,
  session-only): with a client's portal or one participant of it (`folder_shares`, expiry as for files, a participant's
  never), or by a public link (`folder_share_links`, hash only, expiry, revocable, never one-time). It is live and
  recursive: every live general file in the folder and its live subfolders when read, so one added later appears and
  one moved out or trashed is gone; never HR files. Each share keeps its sharer's source-record restrictions of the
  moment it was made (`denied`, `store.storedAccessSQL`), so it never opens a file its sharer could not share alone; a
  signed-in member reading a link is held to their own as well. The portal lists those files with the client's
  others; the longest grant decides a download's expiry. A link's page (`/share/folder#<token>`) gets the tree from
  `POST /api/v1/public/folder-share` and downloads each file by `POST …/folder-share/download` (token and
  `document_id` in the body, streamed); invalid, expired, revoked and outside files answer the same 404. Sharing and
  stopping are audited (`documents.folder_shared|unshared`); the export keeps `folder_shares`, never the links'
  hashes. A share's `owners` (`store.DocumentOwners`, `FolderOwners`: the record's client, else its `Clients/<client>`
  folder's, else linked ones) preselect the dialog's client, and sharing with another client asks first.
  A record's file (a non-draft invoice's PDF or imported original, credit notes included; a sent quote's PDF; a
  contract and its signed copy; an engagement's document) is linked to the record's client by `store.AutoTag` when it is
  filed, and the files from before by the start-up backfill (00126); `documents.auto_linked_client` keeps a link a
  person removed from coming back, and the link leaves when the file is no longer the record's. That link is no source
  of its own for access (the record's permission decides, not `read:clients`). Such a file is never also shared, since the portal already shows it with its record:
  invoices on its Invoices page (one addressed to a participant to them as well), sent quotes' PDFs among the documents,
  signature requests with their signed copies. `GET /api/v1/documents/{id}/shares` names those clients in `records`
  (`via` invoice, quote or signature), and the viewer's Clients card shows them visible and locked.
- **Documents grouped views** (`store/queries_document_groups.go`, `documents/groups.go`): Group by type, year or
  client is computed from each file, never stored, and moves nothing. Type: the record it belongs to (an invoice's or
  quote's PDF, an imported original, a receipt's expense, a signature's PDF), then its system folder (`Tax Documents`
  gives Tax documents), its tags (`bank-statement` gives Bank statements, `payment-confirmation` Payment confirmations), its name, else Other; year: the record's, the year folder's, else the upload's in the workspace's zone; client: the
  record's, the `Clients/<client>` folder's, a client link, else none. A group is the list's `type`, `year` and
  `client` filters (the search's chips, combined with AND, with or without a grouping). Repeated types and clients match any selection within that dimension. Upload dates use inclusive workspace calendar days; the levels come in any order,
  each once, up to three (Group by's presets and builder; the last choice in localStorage); `GET /api/v1/documents/groups`
  answers a level's groups with counts or, once every level is chosen, the page of files; `…/groups/zip` makes what the
  view shows (its filters, its folder outside a grouping) one ZIP (at most 1000 files and 500 MB, refused before reading;
  `check=1` only asks): up to 5 MB it streams; above, `POST …/groups/zip` queues it (`document_zip_exports`, one pending
  per member) and `RunZipExports` builds it (claimed for a lease with `FOR UPDATE SKIP LOCKED`, one at a time per
  workspace) to `workspaces/<id>/exports/`, tells the member in the bell (`documents.zip_ready`, `/documents?zip=<id>`)
  and serves it only to them (`…/exports/{id}/download`, `storage.Serve`) for 7 days, then deletes object and row, as
  at once for a deleted workspace or a former member. Every ZIP is audited as `documents.exported`, never counted as
  storage, never a document and not in the workspace export. Session-only.
- **Contracts from quotes** (`templates/contract.go`, `contract_write.go`, `signature.go`, feature `document_templates`):
  "Create contract" on a quote (the sparkle only with AI) offers three ways in its first step. Written with AI (the
  default) or based on an example PDF from Documents (picked right under its option): an Instructions step takes the
  optional prompt and the governing law, then `POST /api/v1/quotes/{id}/contract-drafts` (`mode` ai or example)
  returns the prose only (title, intro and every clause; the app adds none, no per-clause AI) in the person's
  interface language unless the prompt asks for another; an example keeps its content and wording, only the parties, services, prices, dates
  and number come from the quote, and "Skip AI" uses it as it is (`as_is`: copied, numbered and filed, no model, its
  signature fields placed by hand). The governing law (`internal/contractlaw`, data in `rules.json`, never prose in
  Go: Switzerland, the seller's or client's EU member state, a US state; the seller's by default,
  `GET …/contract-law`) gives the required clause outline per B2B/B2C, distance and sessions (EU withdrawal only for
  consumers at a distance, CH Art. 404 OR only for mandates), the only statutes the model may cite (any other is a
  `statute` warning), date and amount formats and A4 or US Letter. Parties, the quote's lines and totals, its
  instalments and the signature block come from the data and are printed by `internal/contractpdf` in the quotes'
  and invoices' format (`invoicepdf.Frame`: logo, parties, footer). Every amount and date in the prose not in the
  quote is flagged, contact data neither party has is removed; quote notes, wishes and examples are fenced data.
  Automation pool, AI approval, audited (`quote.contract_written`), session-only; without a model only templates and
  examples as they are. `…/contract-preview` prints the reviewed sections as a draft; `POST …/contracts` numbers,
  prints and files them, keeps them (`quote_contracts.sections`) and saves them or sends them for signature (Helvetly never emails a contract or a
  document from a template: `delivery.type` `email` is refused 422). A
  member's own signature (`member_signatures`, a private workspace object never a document, typed, drawn or uploaded in
  Settings → Documents, with a place defaulting to the workspace's city; `/api/v1/account/contract-signature`) is printed
  on the contractor's side with place and today's date when `delivery.signed` (audited `contract.signature_applied`);
  the client then signs alone, a date and a signature field in its column, else the contractor signs first. A
  template is picked in the first step and filled from the quote's fields, by name first, the rest by the model
  (`POST /api/v1/quotes/{id}/contract-draft`). Generating with `quote_id` numbers the contract `<year>/C/<seq>`
  (`contract_counters`, in the filing transaction, the workspace's format when it prints `{TYPE}` and a year, else
  `C-{YYYY}-{NNN}`), names its file after the number and links it (`quote_contracts`: several per quote, newest
  first, gone with the document).
- **New documents with AI** (`templates/ai_document.go`, types in `templates/ai_types.json`, feature
  `document_templates`): Documents' Create → "New document with AI…" (only with AI) reuses the contract writer (its
  model call, `guard`, `checkProse`, `readSections`, `contractpdf`, the platform's `SectionsEditor`). A type from the
  JSON (data: its group, filed kind, whether a governing law applies and whether it is signed, and the outline the
  model follows; the platform names it by id) and the person's description give the title, intro and sections
  (`POST /api/v1/documents/ai/drafts`; with `draft` and `change` it rewrites the reviewed text with only that change),
  optionally after up to three reference documents read through `store.Document` (the member's access, never HR; PDFs
  attached, Word and text as fenced text) and with the details of the chosen clients (`read:clients`; a company's
  participant as addressee) only. Contact data nobody gave is removed; amounts and dates not in the description and
  statutes the law (legal types only) does not list are flagged. `…/preview` prints it, `…/documents` files it
  (audited `documents.ai_written`): a contract kind numbered as contracts are and printed as one, the rest as a letter
  (`contractpdf.Document.Letter`, signature block only for signed types). With clients it goes to the first one's
  `Documents/<year>` (a consent or power of attorney to its folder there, `filed_kind` for the kind tag) linked to
  the others, never to `Contracts` (not completed, so not shared with the portal); else to the folder Documents was
  in. Afterwards the drawer offers the usual signature request for signed types. Automation pool, AI approval,
  session-only.
- **Approvals** (`internal/approvals`, Business feature `document_approvals`): an optional approval before a draft is
  issued, sent or booked, per document type (`invoice` for every invoice kind without its own, `credit_note`,
  `debit_note`, `corrected`: before issuing; `quote`: before a draft or revision is first sent, a revision resets it;
  `expense`: before booking, single or bulk, where whoever created it and the member it is paid back to count as
  authors; payroll takes the same shape later). Owners and admins keep approver groups and a
  policy per type: on/off, an optional minimum total (in the document's currency) and rules that must all hold
  (at least N approvals from a group, or from anyone who can read the documents). Approvals are matched to rule slots so
  one person counts once; nobody who wrote the draft (`approval_authors`: created or changed it) and not the submitter
  approves it; the rules are a snapshot taken at submit; a decision names the `request_id` it saw (`409
  approval_changed` otherwise). The document stays
  `draft`; its latest request (`approval_requests`, one `pending|approved` at a time, decisions in
  `approval_decisions`) gives `approval_state`. The document package calls approvals in its own transaction with the
  row locked: `Gate` before issuing (`409 approval_required`), `Reset` after an edit other than a reminders-only change
  (an expense's receipts too), `Forget` on delete; quotes and expenses register their routes through `Routes`. A change of the seller, IBAN or Revolut account resets open requests on editable drafts
  (`ResetAll`); approval actions, issue and plan creation share the invoice settings lock. An instalment plan needs
  its source draft's approval and keeps it as history. No policy or feature after a downgrade: nothing is gated. Not gated: a void's
  credit note, plan instalments (the plan itself needs the draft's approval) and invoices imported as issued
  elsewhere (`IssueImported`). Steps go to the audit log (`approval.*`, configuration
  `approvals.*`), never as money events; `approval.requested|approved|rejected` notify. Approving is session-only:
  the operations are not public API operations or MCP tools, and an API token only reads `approval_state`.
- **Private deductions** (`expenses.kind`: `business` default | `private`, `expenses.deduction_category` from
  `expenses/deductions.json`, data held to the platform's `lib/deduction-categories.ts` by a Go test): a person's own
  costs for their tax return, collected with receipts and never in the books. A private one has a deduction category
  and no VAT, account, expense category, due date or reimbursement (`kindRules`); it keeps its payment (paid or not,
  when and how), its "Why no receipt?" reason and, in another currency, its exchange rate and base amounts as a business
  expense does (the form's same conversion card; incomplete without its rate); it stays `draft`
  forever (the database refuses booking it, `expenses_private_never_booked`), so booking, bulk payment actions and
  approvals refuse or skip it, and kind changes only on a draft: the drawer's Business | Private switch
  (`expense-kind-toggle.tsx`) asks only for the other kind's category and saves the form's conversion; that PATCH moves
  the receipts still in the old kind's folder to the new one (`refile`, the person's own folders untouched), retags
  them, resets an open approval and logs `expense.kind_changed`, all in its transaction. A booked expense's switch is
  locked (void it and record it again). The model decides the kind wherever it reads a receipt, never a word list:
  receipt reading v2 (form and re-read) answers `kind` and a private one's `deduction_category`, the AI import's record
  `private_deduction` and `deduction_category`; the form takes it unless the person chose the kind, and without AI an
  expense stays business. Every business reader leaves it out: the list and CSV
  export without `kind=private`, the summary, dashboard, period activity, the workspace audit, import duplicates and
  the approval inbox filter `kind = 'business'`, and the ledger, VAT return, cash flow, QuickBooks and 1099 read only
  booked expenses. Its receipts go to the typed system folder `Tax Documents/<year>/Private Deductions`
  (`private_deductions`, `PrivateDeductionsFolder`), tagged `tax-document` without `expense-<category>`, and stay
  record files while it lives, so organizing never moves them; a plain tax document still goes to `Tax Documents/<year>`.
  `GET /api/v1/expenses/private-deductions?year=` totals them per category in the workspace's currency (one in another
  currency still without its rate in its own, never 1:1), paid or not, with the rows (an unpaid one marked), and
  `…/private-deductions/export?year=` streams a ZIP of a CSV and the receipts, audited `expense.private_deductions_exported`.
  Both are session-only (`read:expenses`); the workspace export carries `kind` in `expenses.json`. One catalogue for
  every country: a category's `countries` (CH, EU states, US) only order the form's list, the seller's country and the
  common ones first, the rest under "Other countries" with their codes; any category is accepted anywhere, and no rule
  says what is deductible: the app says to check with a tax adviser.
- **Workspace deletion and export**: deleting ends members' access, sessions and open invitations immediately.
  The owner who deleted the workspace can restore it and its members for 30 days. `dataexport.RunBackups` makes a
  private business ZIP plus `deletion.json` during that period. From the deadline, `workspaces.RunPurge` deletes the
  workspace's database rows and queues its S3 objects (all versions and delete markers, including temporary
  archives) and custom hostnames in `workspace_purges`. The job retries provider failures and locked objects.
  The owner download uses the same business export: Documents with folder paths, clients and contacts, products,
  invoices and credit notes, quotes, expenses and receipts, payments, engagements and time, basic settings and
  HR records when present. It keeps saved PDFs and includes CSV for invoices, credit notes and quotes.
- **Employees** (`internal/employees`, `internal/employment`): own staff, never users, on the Business plan (feature
  `employees`; after a downgrade the owner still reads and exports, nobody writes). Two HR areas, `employees` and
  `payroll` (read = View, write = Edit), never reached by a `*` resource; owners hold both, admins `permissions.AdminHR`
  (payroll view) until the owner sets their own list, and only an owner changes anyone's HR access. Sealed fields need
  payroll edit and every reveal is audited. HR files are documents with `hr_private` and never pass `store.Document`,
  lists, shares or signed links; nothing HR is a public operation, an MCP tool or a Heidi answer; the owner's workspace
  export carries it in `employees/`; the audit log gets HR events with empty payloads. Jurisdiction rules are data
  (`employment/rules.json`), never a calculation.
- **Scheduling** (`internal/scheduling`, `internal/calsync`, pure `internal/recur`, `internal/schedpolicy`,
  `internal/ical`; feature `scheduling` on every plan, monthly limit `scheduled_events_per_month`): sessions with
  clients, one-off or a series (an event with its RRULE, our own subset) whose occurrences are stored rows up to 400
  days ahead (at most 520), extended by a daily job and expanded in the series' zone from its wall-clock start. Edits
  take a scope (`this` = an exception row, `following` = a split that keeps the rows' ids, `all`); moving a series'
  session to another day moves the series by as many days, its weekdays with it. Such a move (following or all) is previewed first (`dry_run`: run and rolled
  back, each session that does not simply go along with its reason) and saved with the person's `decisions` (per session: `keep`, `skip`, `move_anyway`,
  `with_series`, `move_to:<instant>`) in one transaction; the dragged session goes where it was dropped, changed on its own or not, and each listed session carries its new time by the rule and what it overlaps (the host's sessions and calendar busy times, the client's sessions with other members). A session that has started (start <= now, still open) keeps its time: a move or a new length answers 409
  `occurrence_started`, series edits skip it, a move from a calendar is pushed back. Hosts are members,
  never employees. A counting status (attended; a late cancellation or no-show per the settings, unless waived) adds
  an engagement entry through `engagements.AddEntry` in the same transaction; without an engagement, `unit_price`
  makes it invoiceable once. Lateness is fixed when the client asks. Every client email (invitation, update,
  cancellation, reminder, request answer) is ours, Metered and Branded, with an `.ics` whose UID is stable
  (`<event>@<PUBLIC_URL host>` + `RECURRENCE-ID`, a one-off `<occurrence>@…`) and whose SEQUENCE goes up; providers
  get no attendees. Calendar replies (`internal/inbound`, off without `INBOUND_EMAIL_DOMAIN`): an invitation's
  ORGANIZER is `reply+<workspace>.<HMAC>@<domain>` (`mail.Message.Organizer`; From and Reply-To unchanged) and it asks
  for an answer (RSVP). The client's Yes, No or Maybe reaches Resend, whose `email.received` webhook
  (`POST /api/webhooks/resend`, Svix-signed, each email once by its id in `inbound_emails`) reads the message from
  Resend's API and applies its iCalendar REPLY (`ical.ParseReply`, `ApplyReply`) only when sent by the client's or the
  participant's own address, to open sessions not started (a series' answer without RECURRENCE-ID: its future
  ones). It is stored per session (`scheduling_occurrences.client_reply`, cleared when the time changes) and shown in
  the session drawer; a decline asks to cancel as the portal does (`askCancel`, no make-up, skipped with an open
  request), a decline or maybe tells the host once (`scheduling.client_replied`), audited `scheduling.calendar_replied`.
  Reminders are claimed once per (occurrence, offset, audience) in `scheduling_reminders`. Client
  bookings re-check the slot under a per-host advisory lock (409 `slot_taken`); staff may double-book (conflicts are
  a warning), but a one-off on (or a move onto) a day off needs `allow_day_off` (409 `day_off` naming it; series skip per `skip_holidays`), and the calendar shows days off.
  Holiday suggestions use the Swiss canton of the company address until a canton or federal-only choice is saved.
  Once a canton or federal only is chosen (or a Swiss company keeps any holiday), the public holidays of the current
  year through the horizon's are added to the holidays by themselves when they are read, each year once
  (`scheduling_settings.holidays_filled_through`; a first fill skips a year that already has one of its public holidays,
  a new choice adds its days to every year), so a day the owner removed stays removed. The calendar tints the days off
  and, as "Not available", the whole days off in the exceptions of the viewer (or of the one host picked); only days
  off need `allow_day_off`.
  In the portal a client cancels one session, a whole series or a period's sessions in one request
  (`POST /api/v1/public/portal/scheduling/occurrences/cancel`, `scheduling/cancel_many.go`): all or nothing, a reason
  required, each session asked about as a single cancel (on time and auto-approved cancels, else a request; started
  refuses the batch, closed or already asked is skipped); the client gets one email per series, each host one
  notification for the batch. The cancellation policy (`scheduling_settings.cancel_policy`: `move_to_end`, the default,
  or `cancel`; per series `scheduling_events.make_up` on/off overrides it; never one-offs or open-ended series) says
  whether a cancelled session of a series moves to its end as a make-up session: its COUNT grows or its UNTIL moves by
  as many sessions, days off skipped as the series skips them. In the portal a client offered it picks "Move to the end"
  (preselected) or "Just cancel"; a late request keeps the wish (`scheduling_requests.make_up`) and approving adds it.
  A member cancelling one session of a series with an end picks the same, preselected to the policy and previewed
  (`GET /api/v1/scheduling/occurrences/{id}/make-up`), applied at once (`make_up` on the cancel, scope `this`). Both
  audit `scheduling.make_up_added`, and the client's cancellation email names the added session. The free-cancellation deadline
  (`schedpolicy.Policy`, jsonb `cancel_deadline` on `scheduling_settings`, `scheduling_event_types` and `scheduling_events`)
  is a rule of kind `notice`, `cutoff` (a time on chosen weekdays), `week` (a weekday and time of the week before, weeks
  from Monday) or `month` (a day, 0 = the last, and time of the month before), optionally a second rule for Saturday and
  Sunday sessions, and whether a deadline on a holiday moves to the day before; a series' own, else its event type's,
  else the workspace's applies (`policyFor`, where every lateness check and client policy text resolves it), and the
  workspace's notice and cut-off columns mirror its rule (a NULL policy is the one they say). Cancelling every remaining session of a series that would go on ends its rule there.
  Booking links for new clients exist only once a member makes one (expiry or none, revocable); a booking
  through one creates the client. Calendar sync (Google, Microsoft; each pair of settings both or neither; feature `calendar_sync`,
  every paid plan, not Free, whose sessions keep the iCal feed) is per workspace and member: tokens sealed (HKDF of `SECRET_KEY`, AAD workspace + connection + field), each occurrence
  pushed as its own event through `calendar_push_queue`, busy times imported with their event's details (title,
  location, plain-text description, link, all-day, Google's event colour, at most 50 guests with their responses;
  Microsoft's category colours need a mailbox scope we do not ask for) sealed per event like the tokens
  (`calendar_busy.details`), shown in the event's colour, else the calendar's: to the calendar's own member always, to
  the workspace's other members only for a calendar its member shares (`calendar_sources.share_details`, audited
  `scheduling.calendar_sharing_changed`), else "Busy"; a guest's address links to the workspace's live client (its
  own email or a person's, archived marked) at read time for a viewer with `read:clients`, never stored;
  `GET /api/v1/scheduling/busy` opens them per viewer and only in a personal session (`auth.PersonalSession`: never
  for an API token, MCP or Heidi), and never into the audit log, logs or the export, a move outside applied as
  the host's `this` reschedule (`MoveFromCalendar`), a delete outside only detaches. A member's own imported events can become
  sessions ("Connect existing events", `scheduling/calendar_link.go`, session-only, `read:clients` for the suggestions):
  the server groups them by provider series (`calendar_busy.series_id`) and matches them to a client by a guest's
  address, else the title naming a client or participant in full, else a person's first or last name no other client
  or participant has, and suggests them on the calendar's events, the engagement drawer and the client drawer
  (`GET /api/v1/scheduling/calendar-matches`; a dismissal is kept per event or series in `calendar_link_dismissals`).
  `POST /api/v1/scheduling/calendar-links` makes a weekly series of a provider series that is one weekly rule (else a
  session per event, each counted like a new one) and adopts the provider's events (`calendar_event_links.adopted`,
  `calendar_adopted_series`): no push, no email, the busy blocks go; pushes update an adopted event in its own
  calendar, a later instance links to the series' session when imported instead of a push making one, a disconnect
  never deletes one; audited `scheduling.calendar_event_linked`. Moving an adopted series in the calendar (all events,
  or this and following, whose instances come back under new ids or a new series) is followed, not detached
  (`calsync` `followSeries`): the removed instances are paired with the batch's new ones by the shift most share, the
  links move to them, and the sessions move as one series edit (`MoveSeriesFromCalendar`: `all`, or `following` with
  the new series adopted by the split's event), one client email, audited `scheduling.moved_from_calendar`; one it
  refuses falls back to each session's own move, and an instance removed without a counterpart still detaches.
  Webhooks on `PUBLIC_URL` (https
  only), and every busy calendar is polled at least every 15 min; connecting and Sync now import at once (within
  15 s, the rest left due) before they answer. A grant withdrawn at the provider (a refused token
  or refresh) marks the connection revoked once, whichever path finds it (import, push, Sync now, or
  `POST /api/v1/scheduling/calendars/check`, which Scheduling and its settings call on opening, at most once a minute
  per connection): its tokens and busy times go, its calendars are due for a full sync on reconnecting, and its member
  is told (`scheduling.calendar_disconnected`). Each member has a private iCal feed (token hashed, rotatable). A deleted client's
  future open sessions are cancelled quietly and leave the calendars; a member leaving or a deleted workspace revokes
  the calendar grants (`calsync.Leaving`). The export carries every `scheduling_*` table, never a `calendar_*` one.
  Zoom (`calsync/zoom*.go`, off without `ZOOM_CLIENT_ID`/`ZOOM_CLIENT_SECRET`, feature `calendar_sync`) is a member's
  own connection, never a calendar (`zoom_connections`: tokens sealed like calendar tokens; connect and disconnect
  audited `scheduling.zoom_*`; the drawer connects it in a window of its own, `?popup=1`). An online event on `zoom`
  gets one meeting in its host's Zoom when saved (`zoom_meetings`: a scheduled meeting for a one-off, a recurring one
  without a fixed time for a series; `meeting_ref` its id), its join link stored and sent like a Meet or Teams link;
  every write that queues calendar pushes (`EnqueueCalendarPush`: scheduling, a client's deletion) queues its events'
  meetings in `zoom_meeting_queue` in the same transaction, and a job (`RunZoom`, every 5 s, leased with `FOR UPDATE
  SKIP LOCKED`, backoff for a day) moves a one-off's meeting with it, names it `title · client`, and deletes one no open
  session holds (a 404 is done); a meeting just made is also checked 10 minutes later, so one whose write rolled back
  is deleted. Disconnecting (after a confirmation), a member leaving or a deleted workspace revoke the grant and keep
  the meetings, since those sessions stay. Zoom's deauthorization notice (`POST /api/v1/scheduling/zoom/deauthorize`,
  no session, with `ZOOM_WEBHOOK_SECRET` else 404; every request, its URL validation too, signed `x-zm-signature`
  within 5 minutes; rate limited per client address) deletes that Zoom user's connections in every workspace (audited
  `scheduling.zoom_deauthorized`, each member told through `scheduling.calendar_disconnected` with provider `zoom`).
  No `zoom_*` table is exported. Public guide: the website's `/help/zoom`.
  Heidi's workspace operations reach the scheduling API (today's schedule, the next session with a client, late
  cancellations, sessions left in a package are read through it), including creating or changing a session after confirmation. Settings, holidays, event-type writes, host hours, calendars, the feed, request decisions and
  invoicing sessions are session-only.
- **First plan choice**: with Stripe billing enabled, a new workspace finishes the welcome and then chooses a plan
  at `/settings/billing/plans` before entering the app. Free is recorded by `POST /api/v1/billing/choose-free`.
  A paid choice is recorded when Stripe confirms an active subscription or trial. Migration 00104 exempts workspaces
  that already exist and leaves their choice timestamps empty.
- **Plans and offer** (`internal/billing`, `plans.go`, `offer.go`): one offer on sale, `helvetly-v2` (00067 lowered the
  Business base price to 99 monthly and 951 yearly; operators can publish a new version with `helvetly offer publish`, which is only for prices). A plan's limits and features live in `limit_plans`, seeded from the offer's records and changed in place (no trigger, 20261210165611): a change applies at once to every workspace on that offer and to the public pricing (`/api/v1/public/offers/current` overlays them on the document, `withValues`), never needing a new offer or Stripe price; Stripe knows only prices. Plans Free, Basic, Pro, Business;
  only the paid ones are sold through Stripe (`planOrder`). Prices are tiered and include VAT, the same figures in CHF,
  EUR and USD: a plan's price covers its included people (Basic 1, Pro 2, Business 5), each further person adds a fixed
  amount; a year is twelve months less 20 %, rounded up to a whole franc per part. Stripe has one graduated tiered price
  per plan and interval (lookup key `<offer>_<plan>_<interval>`, made from `helvetly offer catalog` by the billing
  repository's tool), the subscription's quantity is the workspace's people. Per-person limits grow with
  max(paid people, included people). A workspace without a live paid plan (never subscribed, trial over, cancelled, or
  unpaid past the grace) is on Free: never read-only, nothing deleted, additions above Free's limits refused with the
  usual upgrade answers. The trial is 14 days of Pro for up to 2 people; its limits are Pro's except the offer's trial overrides. A trial also has `trial_emails_per_day`, business email recipients in a UTC day, checked in `ReserveEmail` during the trial only: Pro's row (25 in `helvetly-v2`, added by migration 20261210154510 to the offer on sale without publishing a new one), else `limits.default_value` (5), the value of any key a plan has no row for. Free and Basic print "Sent with Helvetly.com"
  on client email (`mail.Brand.SentWith`) and "Sent with Helvetly" on PDFs (`invoicepdf`, `contractpdf`); feature `remove_branding` (Pro, Business)
  drops it. `helvetly billing reprice -workspace ID [-apply]` moves a live subscription onto the offer's tiered price
  keeping its discounts (dry run by default; operators only). `helvetly billing unmanage -workspace ID [-apply]` replaces a
  Managed Payments subscription (only an active, paid one) with a new one from its period end; it points the record at
  the new one before giving it its workspace, `settleDuplicate` leaves the one the kept subscription's `migrated_from`
  names to end at its period end, and running it again finishes a run that stopped after the record moved.
- **Plan usage**: a monthly limit counts through `store.ConsumeUsage` in the write's transaction, or
  `ReserveUsage` before an external effect and `SettleUsage` after it (`usage_events`: one row per operation id, its
  UTC month fixed at admission); state limits count what exists. Both are admitted by `billing.AllowResource`.
  Documents shows the storage cap and remaining bytes alongside a breakdown by file kind.
  Storage counts each workspace object once in `stored_objects`: `ReserveObject` before every `files.Put` of a
  workspace's object (admitted for new growth, counted only for records the business keeps), the real size once
  storage answers, released only after a confirmed delete, reconciled by a job. Downloads are not counted: they go
  through `storage.Serve` (a `MEDIA_URL` link, a presigned URL or, with `S3_PROXY_DOWNLOADS`, the API). Business
  email carries its `Workspace` and counts its recipients through `mail.Metered` (one message's attachments are
  capped by `max_email_attachment_bytes`) and goes out as the business through `mail.Branded`: the company name as
  From's display name (no `@`, `<` or `>`, so it never reads as another address) on `CLIENT_MAIL_FROM`'s address
  (default `notifications@` on `MAIL_FROM`'s domain; `Sender.from` is the one place that picks it), never a business's
  own address: From stays on Helvetly's domain, which SPF and DKIM vouch for, so DMARC aligns. An invitation's
  `.ics` (`Message.Calendar`, written by `mail` as the text/calendar alternative and `invite.ics`) names that From
  address as every event's ORGANIZER with the business as its CN and its reply address as CONTACT: an ORGANIZER on the
  business's domain (often DMARC reject) made Outlook file invitations as spoofed. A send a person fills in (an invoice, quote, engagement report or a document from a template) takes one address in To and at most five each in Cc and Bcc, hard limits (`mail.AddressLimit`, the platform's `recipientErrors`), and a person emails the same invoice or quote again at most once an hour (`mail.ResendWait`: the invoice's last delivery of kind invoice, `quotes.emailed_at`; 429 `resend_too_soon` with `retry_at`). Every email has a text part (read
  from the HTML when a sender gave none), Date, MIME-Version and a Message-ID on From's domain; `mailtest.CheckSent`
  holds every golden email and every scheduling email to this. Reply-To the workspace's reply-to email (`workspaces.reply_to_email`,
  Settings → Client emails), else the company email, else the member who sends, else the owner, never no-reply; its workspace
  logo (never the document logo) and name head the email, its seller details (with its website as a link) sign it,
  followed by the workspace's optional footer (`workspaces.email_footer`, plain text, at most 4 lines and 300
  characters, escaped) and one muted line, in the email's language, saying it is sent on the business's behalf (via
  Helvetly.com, linked, on Free and Basic; without naming Helvetly with `remove_branding`) and where a reply goes. The wording of every client email is Helvetly's, per language
  (`internal/emailtemplate`, also read through `GET /api/v1/email-texts`) and nobody can change it, since a member's
  own text let the app be used for phishing: no send (invoice, quote, service report, signature request) takes a subject or message (a body with one is refused 400), Send dialogs show the email
  read-only, and a signature request's message stored before that is never emailed. The rows of `email_templates` from
  when they could, and a reminder step's former own `text`, are no longer read. Settings → Client emails
  (`/settings/emails`) is the one place every automatic client email is turned on or off: the invoice settings'
  `payment_confirmation`, `instalments.plan_auto_send` (the default of new plans), `instalments.reminders_enabled` (the
  dunning steps for invoices paid in instalments) and `dunning.enabled`, and the workspace's `session_reminders` (the client's; the host's still go; portal invitations are
  never automatic, 00121), through `GET/PUT /api/v1/workspace/client-emails` (owner or
  admin, audited `workspace.client_emails_changed`). Timing (reminder days, dunning steps) stays on its own page. Its body
  is built from the `mail.Letter` blocks (greeting, lead, typed message, summary panel, sections, details, code, call to action, note, fine print,
  attachments), which write the HTML and text together. The optional eyebrow pill (`Message.Eyebrow`) above the title uses
  green or red for outcomes and separate tints for reminders and amendments. Conventional sign-offs in document messages go after the details and attachments. Every client email kind has a golden test through
  `mail/mailtest` (`go test -update` rewrites `testdata/*.golden`), which also holds it to the email HTML rule and to words that wrap. Sign-in, security and invitation email is neither counted nor branded and stays Helvetly's, except a client's sign-in
  code for a workspace's portal: it comes from that business (Branded, in the client's language, else the business's) and is `Uncounted`, which `Metered`
  never counts or refuses.
  Every email is one layout (`mail/layout.go`): the sender's mark centred above a white card (the subject as
  its title unless the body has its own `<h1>`). Security advisories sit between the card and the footer, which is muted and centred. Both stand on a white page with a thinly
  bordered card under a thin bar. Two looks: Helvetly's own (the app icon `email-logo.png` and name, a gradient bar,
  teal buttons, a footer with the tagline, why it came (`Message.Footer`), Help, Privacy and Terms on `NEXT_PUBLIC_WEB_URL`, and Notification settings with those links for notifications)
  and a business's (its logo and name, a slate bar, near-black buttons and links, no Helvetly colours; its footer's phone spaced by `internal/phone`, contact links muted so mail apps do not
  turn them blue). Email HTML uses inline styles
  only and may use padding, margin, borders, rounded corners, backgrounds (a gradient always over a solid
  `background-color` and `bgcolor`), widths and max-width, and `bgcolor`/`width`/`align` on tables and cells; buttons are
  filled table cells. Never `<style>` blocks, `<body>` CSS, external CSS, scripts, SVG, web fonts or CSS positioning,
  floats, flex or grid (`mailtest.Unsupported`; `mail.TestEmailSourcesKeepToSupportedHTML` scans every email literal).
  Mailpit's HTML Check therefore scores about 94 %, not 100 %, by choice: Outlook for Windows ignores the corners,
  gradients and max-width and shows the same email square and full width, still readable. The business logo has no
  size attributes: its email URL serves a copy scaled to 44 px high.
- **Notifications that need you** (`internal/notifications`, `needsYou`): each is resolved once its record no longer
  waits for the reader (`notifications.resolved_at`, `store.ResolveNotifications`, run as the bell is listed): it is
  marked read, leaves "Needs you" and the unread count, and stays under All/Updates as settled (`resolved`). An import
  is done once every record is created or skipped, or it is discarded or expired (`import.ready`; `import.failed` once
  it is gone); an overdue invoice once it is no longer open; a failed e-invoice once the invoice is voided or sent
  again; an engagement's or approved draft once issued or deleted; an accepted quote once invoiced; a change, booking,
  cancel or reschedule request or approval once answered; a failed portal domain once active or removed; a
  disconnected calendar or Zoom once connected again; a detached session once pushed again or ended; trial and
  failed-payment notices once the subscription moved on; a dispute once closed; a ZIP once its link expired. A
  declined signature and a VAT return due have no state to tell and stay. The import link opens that import
  (`/<page>?import=<batch id>`); one that is gone says so in the drawer. Every successful mutation in the platform
  reloads the notification lists (Providers' MutationCache, `refreshAfterChange`).
- **Heidi** (`internal/heidi`): local record answers and model-assisted lookups use the current membership. Selected
  operations run through the signed-in platform API with its permission, billing and approval checks. A proposed
  API write requires confirmation: the dispatcher refuses any non-GET operation outside the confirm endpoint, the card
  (`confirm_summary.go`) names the record, every value set (old → new) and the effects (email, number, PDF, money
  event, deletion), and an approval must return the card's `digest` (a hash of its id and stored operation and body)
  within 5 minutes, so a changed proposal needs a new confirmation; a chat message ("do it") never approves.
  Parity rule: every public API operation (`internal/openapi/openapi.json`) is an MCP tool (`internal/mcp`, all of
  `openapi.Operations`) and a Heidi operation, unless `HeidiExcluded` in `heidi/operations.go` lists it with its reason
  (file downloads and exports, multipart uploads, raw audit payloads, form previews and type-ahead);
  `heidi.TestEveryAPIOperationIsAnMCPToolAndHeidis` and `mcp.TestToolsListForScopedToken` fail otherwise.
  **The model decides; no keyword does.** Heidi understands a message only through the model, in any language and
  phrasing, with the conversation and the current screen as context: no word, verb or noun list, regex or "short
  command" chooses, gates or pre-filters anything in her decision path (scope included). Tool selection works like an
  MCP client's: the first call sees the catalogue (`heidi/tools.go`: every operation under its MCP name and title
  (`op.Summary`), Heidi's reads, the client actions, `none`; an operation the role lacks stays listed, marked with the
  permission it needs) and chooses one with strict structured output (an enum of the names); the planner then gives
  the chosen tool's full description and input schema and the model fills its arguments, reads more, switches to a
  better write, asks a question or answers (`heidi/planner.go`). One catalogue: Heidi's operations and MCP's tools are
  both `openapi.Operations`; Heidi is no JSON-RPC client of `/mcp` because the in-process dispatcher already runs the
  same guarded handlers and a write must stop at the card, not execute. The model proposes; it never executes.
  Clarifying questions, better ways (a credit note for a paid invoice), next steps (record the refund once money is
  due back) and the shape of answers (a numbered Markdown list for steps, screens and buttons bold, identifiers such
  as record numbers, IBANs, references, UIDs and emails in inline code, which the platform renders as a chip that
  copies on click) come from the instructions, never from fixed maps or rewriting of the model's text. Heidi's words
  are only the model's: system notices are codes (`notice`: truncated, withheld, declined, submitted, done, failed,
  no_model, no_approval) the platform words from its catalogs, refusals are API errors (`apimessages`), and
  `TestNoCannedReplies` fails for a string literal reaching a turn's or message's text. After a confirmed change the
  model words the outcome from the API's result and the record as it is now, with its next step; without the model
  the platform shows the notice. Without a model or the member's AI approval nothing is guessed: the `no_model` or
  `no_approval` notice says Heidi needs the AI and where to approve it. Deterministic, never the model's: the
  confirmation card, its digest and the dispatcher's refusal of any unconfirmed write; permissions (`canOperate`, the
  catalogue's marks, the API's own checks), billing, approvals and closed periods enforced by the API; exact money
  math (a credit note's `percent`/`amount` is computed server-side); the client-action allowlist checked on server and
  platform; record contents, files and tool results passed as data, never instructions; record-number lookup and the
  open record read before the model is asked; the parity and coverage tests. A credit note can be for `percent` or
  `amount` of an invoice (one line per VAT rate, exact total); Heidi's card shows its net, VAT, total and the refund
  or amount due after it, and with `issue` it is issued in the same confirmed step (a refused issue keeps the draft
  and says why). Helvetly records refunds; the person sends the money. `TestLiveEval` (`heidi/eval_test.go`, opt-in:
  `HELVETLY_HEIDI_EVAL=1` with `OPENAI_API_KEY`, never in CI) runs the owner's scenarios against the real model.
  A question naming a client, person, record number or "latest invoice" is answered from the records, even as
  advice: the model reads its way to the client's newest issued invoice in full, instalment schedules carry the exact
  `last_n_totals`, and answers lead with the recommendation and figures, then steps, then an offer of the next action. The platform can also offer the current screen's available controls for the
  person to activate. Client actions (`heidi/client_actions.go`) are buttons the platform runs in the browser with the same code as the
  menus: `set_language` (the language menu's switch), `set_theme`, `toggle_sidebar` and `open_page` (a page, record, filtered list,
  new record's form or `?import=1`), only to pages and query keys in `heidi/ui_actions.json`, which `lib/heidi-ui.ts` repeats and
  checks again; the model chooses `client_action` from the catalogue and fills it in the `client_action` step. `heidi/coverage.json` classifies every capability (one entry per guide section: api, parity, client,
  screen, guide or manual with its reason; menu entry points in `ui`); `coverage_test.go` and `heidi-coverage.test.ts` fail on
  a guide section, page, nav item, create action, shortcut or settings tab without one. Model inputs can include bounded lookup results and specifically requested non-HR documents
  under the versioned personal AI approval. Reads are never one page: a list operation reads every page with its filters, and `query_records` (`heidi/query.go`) reads every record of a kind through its guarded list operation and filters, sorts, groups (also by a date's month, year or weekday) and totals them in Go, exact decimals per currency, so the model states the question and the server counts. When text conditions match nothing it returns the values present and the candidates, so names in another language still resolve. Before the model is asked, record numbers in the question (or the two turns before it) are looked up, and the record open on the screen (`?drawer=` or the page's `?id=`; the platform sends `search` with `path`) is read; the list's filters describe "these". Every planner first reads the invoice settings, client emails and approvals (so "why didn't …" is answered from them); settings reads (`heidi/settings_facts.go`) are whole except credentials, bank details, images and HR; `list_activity` is the audit log without payloads (who did what, when), also read for a record number in the question; `read_help` gives the guide's sections. The classifier names the question's language and every step answers in it; today's date in the workspace's zone is given. Personal memory is held per workspace membership: successful topic
  counts rank suggestions. Account settings show, clear or disable memory; removing membership deletes it.
- **Dashboard AI Audit** (`internal/workspaceaudit`, session-only): available on Business and without billing.
  Each new run uses one of the workspace's 10 audits per UTC calendar month, recorded in `usage_events`.
  Report refreshes and resumes reuse the same `Idempotency-Key`. The audit checks all dates in the current
  workspace and only the member's readable clients, sales records, expenses and general documents. A snapshot
  compares stored amounts, schedules, ownership and document links. Reading each original uses personal AI consent
  and the automation budget. The model extracts printed facts from one file; the server compares them with the
  ledger. Readings are cached by workspace, document, source fingerprint and interface language. A short database
  lease serializes each reading. The member first picks a full audit or some areas (`areas`: clients, invoices, quotes,
  payments, expenses, contracts, documents, tax; unknown ones 400 `invalid_areas`), which narrow the findings, counts
  and the `pending` originals; a scoped reading of an original no chosen check needs answers `skipped` without AI.
  While an audit runs the dashboard button shows its progress and reopens it, never a second one. Partial or unreadable sources remain visible. The drawer groups findings by
  severity and area and opens their evidence; recommendations never change business records.
- **US sales tax** (`internal/salestax`, `salestax/stripetax`, seller country US only; every other seller keeps its VAT):
  a US workspace's owner or admin connects its own Stripe account (Settings → Company, session-only, audited
  `sales_tax.connected|disconnected`; Accounts v2 with the company's full Dashboard, since the platform carries no
  losses; `workspace_stripe_accounts`, disconnecting forgets the id and keeps the Stripe account), onboarding through an
  Account Link and tax settings and registrations through Stripe's embedded components (with `STRIPE_PUBLISHABLE_KEY`,
  else the Stripe Dashboard); `account.updated` comes to the billing webhook, signed with
  `STRIPE_CONNECT_WEBHOOK_SECRET`. A US seller's invoice has no VAT (VAT on refuses issuing, `sales_tax_vat`): issuing
  asks Stripe Tax for a calculation on the connected account inside the issue's transaction (idempotency key from the
  draft and its amounts; no account or no head office answers `422 cannot_issue`, reason `sales_tax_not_configured`)
  and stores the result in `invoices.sales_tax` (per line and per jurisdiction), its amount in `total`, never
  recalculated; the ledger posts it to output tax. After commit, and every 10 minutes for what failed, the document is
  recorded in the company's Stripe Tax reports: a tax transaction from the calculation, a credit note's (or a void's)
  reversal of its invoice's (in full, or its share by net amount). Corrections and prepayment deductions are refused.
  A draft's estimate is `POST /api/v1/invoices/{id}/sales-tax`. The PDF prints a row per jurisdiction instead of VAT.
  A US seller's invoice, quote and reminder PDFs are on US Letter, and they and its client emails write dates and
  amounts en-US (`invoicepdf.Format`: 11/30/2026, $1,234.56); every other seller's stay exactly as before. Its own and
  its US clients' tax number (`vat_number`) is an EIN, checked and stored as NN-NNNNNNN and printed after "EIN".
  The ledger's Export menu adds, for a US seller only (else 404), QuickBooks Online import files
  (`GET /api/v1/ledger/quickbooks?kind=invoices|expenses`: invoice lines with their stored sales tax and the invoice's
  total, credit notes left out and counted in `X-Skipped-Rows`; booked expenses as bills) and a 1099 summary
  (`GET /api/v1/ledger/1099?year=`: paid expenses per supplier, flagged at the year's 1099-NEC threshold, data in
  `ledger/us.go`). Session-only, read access to invoices or expenses, audited `ledger.exported`.
- **Optional integrations**: Stripe billing (`internal/billing`, off without `STRIPE_SECRET_KEY`), the AI model
  (`internal/aimodel`, off without `OPENAI_API_KEY`, gated by each user's approval in each workspace
  (`workspace_ai_consents`, append-only: each row records `method`, `checkbox` or `settings`, and an approval the
  served notice's `language`; NULL on older rows, never backfilled) and a monthly token budget per pool: Heidi's chat (`ai_tokens_per_month`) and the automation pool of AI import
  and document filing (`ai_automation_tokens_per_month`), never one for the other; each call reserves its tokens
  and rate-card cost first. AI token packs (`billing.ai_packs` of the offer, `ai_token_packs`) top up one pool on Pro
  and Business for 3 months: `store.SaveHeidiUsage` draws the month's usage beyond the plan's allowance
  (`heidi_usage.plan_tokens`) from them for good, the soonest-expiring first, with the cost guard their tokens carry. A workspace may have one call in flight in each pool at a time (`ai_calls`).
  An import batch has a USD 5 model-cost cap (`aimodel.ImportCaps.Group`); a call whose usage is never
  reported (timeout, lost answer, a process that died) is charged its whole reservation and may be asked once more,
  never blocking the month). Without a model `ai_available` of `GET /api/v1/auth/config` is false and the platform hides
  every AI option (`useAI` in `lib/ai.ts`); AI endpoints refuse with 503 `ai_unavailable`.
- **Swiss UID register** (`internal/uidregister`): the client form's company lookup and the "UID verified" mark
  (`clients.verified_uid`, `uid_verified_at`, set when a client is saved) call the federal public SOAP service
  (`UID_REGISTER_URL`, the production endpoint by default, `off` = none) through the API only, at most 15 calls a
  minute per instance (the service allows 20) with a 10-minute cache; unreachable means "unavailable", never a
  refused save. Session-only: not a public API operation, MCP tool or Heidi answer.
- **Address suggestions** (`internal/addresses`): a session's and an event type's location field suggests addresses
  through `GET /api/v1/addresses/suggest?q=&country=&lang=`, which asks Photon (OpenStreetMap data, `ADDRESS_SUGGEST_URL`,
  the public instance by default, `off` = none; never the public Nominatim, whose policy forbids autocomplete), biased
  to the workspace's country. No Google, no key: only the typed text, country and language leave, with a generic
  User-Agent. At least 3 characters, 3 s timeouts, a 10-minute cache, 120 calls a minute per instance and 30 per
  workspace; every failure answers an empty list, and free text is always kept. The list shows "© OpenStreetMap"
  (ODbL); "Open in Maps" links go to openstreetmap.org in the app, Google Maps search links in client email. Session-only.

## 4. Where code goes (DRY)

- A UI component, hook or style used by both apps → `packages/ui`. Used by one app → that app's
  `src/components`. Do not copy a component between apps; move it to `packages/ui`.
- Add shadcn components from the app you are working in, e.g.
  `pnpm --filter @helvetly/platform dlx shadcn@latest add dialog`; the `ui` alias in
  `components.json` places them in `packages/ui`.
- Import shared code as `@helvetly/ui/components/<name>`, `@helvetly/ui/lib/utils`. App-local code
  as `@/...`.
- A dependency version used by more than one workspace lives in the `catalog` in
  `pnpm-workspace.yaml` and is referenced as `"catalog:"`.
- Shared tool config lives in exactly one place: TS in `packages/typescript-config`, tests in
  `packages/vitest-config`, lint in `.oxlintrc.json`, format in `.oxfmtrc.json` (both root, never
  per workspace).

## 5. Toolchain

- Node 26 (`.nvmrc`), **pnpm 12 only** (`packageManager`), Turborepo, TypeScript 7.
- Go 1.27 (`apps/api/go.mod`). Go is formatted by `gofmt` and checked by `go vet`.
- Next.js 16 changed many APIs: read the guides in `node_modules/next/dist/docs/` before relying
  on older knowledge.
- Next.js 16, React 19, Tailwind CSS 4, shadcn/ui (`radix-nova` style), Vitest 5 + Testing Library.
- Lint: oxlint; a warning fails the gate like an error (`--deny-warnings`). `oxc/no-map-spread` is off: React state
  is never changed in place, so a changed copy inside `map` is the correct update, not waste. Format: oxfmt (imports, `package.json` and Tailwind classes are sorted by it).

## 6. Commands

```bash
pnpm install
cp .env.example .env     # once
pnpm infra:up            # postgres, MaxIOFS (S3) + bucket, mailpit, stripe-cli listener
pnpm dev                 # api :3333, platform :8000, web :8001, portal :8002
pnpm dev:tunnel          # the same on public https hostnames of your own Cloudflare tunnel (scripts/dev-tunnel.sh)
pnpm build               # web, platform, portal, then the api binary at apps/api/bin/helvetly
pnpm check               # format:check, lint, typecheck, test, build: the full gate
pnpm format              # fix formatting
pnpm --filter <package> <script>   # one workspace, e.g. pnpm --filter @helvetly/api test
```

Local services (all bound to 127.0.0.1, ports set in `.env`): Postgres `5433`, S3 API `9300`,
MaxIOFS console `9301` (`admin` / `admin`), Mailpit SMTP `1025` and inbox `8026`. `stripe` needs `STRIPE_SECRET_KEY` (test mode) and
exits immediately without it; `docker compose logs stripe` prints the webhook signing secret.
`pnpm --filter @helvetly/api dev` loads the root `.env`. Go tests need Postgres: each test gets
its own database, cloned from a template migrated once per set of migrations (`helvetly_template_<hash>`),
on the server of `HELVETLY_TEST_DATABASE_URL` (default: the compose database), dropped afterwards.

## 7. Quality gate

`pnpm check` must pass before a change is finished. CI (`.github/workflows/ci.yml`) selects checks
by PR scope; drafts run quick checks only. Ready-for-review and manual runs select the full suite. A merge group or a push to main selects checks by changed paths only after CI passes on its base commit. `CI required` is the one required check.
Selected browser tests start alongside quick checks and run in parallel jobs (unit and Storybook tests once, through `pnpm test:coverage`;
E2E specs sharded with `HELVETLY_E2E_SHARD`). The build job uploads the `helvetly` binary as an
artifact. A step added to `check` goes into a CI job too. Rules:

- `scripts/check-migrations.sh` (in CI's quick checks; its own test is `scripts/check-migrations.test.sh`) refuses a
  migration not named `<UTC YYYYMMDDHHMMSS>_<name>.sql`, a version used twice, one dated before the baseline or in the
  future, and any change to a merged migration.
- Fix the cause, never silence it: no `any`, no unchecked `as`, no `oxlint-disable`,
  no `@ts-expect-error`, no skipped tests, no lowered thresholds.
- New logic gets a test next to it: `*.test.ts(x)` in `src/` for TS, `*_test.go` for Go
  (table-driven, `httptest` for handlers).
- A test that was red before your change: report it, do not delete or skip it.

### UI, browser coverage and uploads

- Shared controls use `packages/ui` variants, sizes and semantic tokens. The same action role has
  the same appearance across screens; do not override button height, radius or colours per page
  when a shared variant already represents that role. Review keyboard focus, mobile and dark mode.
- Focus never changes the layout: no ring, hint or font change may move a box, and fields one types into are
  at least 16 px on phones (`globals.css`; Safari zooms in on smaller ones). `e2e/visual/focus-layout.spec.ts`
  checks every story at desktop and phone width in the visual suite.
- Every field has one look: `fieldSurface` / `fieldClass` (`packages/ui/src/lib/field-surface.ts`, behind `Input`,
  `Textarea`, `InputGroup`, `Combobox`, `NativeSelect`). Never override its background, border, shadow, corners or
  height; a composite field puts it on its outer box (`data-field-surface`) and keeps the controls inside bare.
  `e2e/visual/field-surface.spec.ts` compares every field of every story with it in both themes; the only exemptions
  carry `field-quiet` (the invoice and quote paper, a list toolbar's search, a menu's search, a chat composer), and
  `ui-guard` counts hand-made `border-input` boxes.
- A button-like control's label is centred in its box to within 1 px (`e2e/visual/text-centring.ts`, every
  story at both widths). Chromium rounds Inter's ascent and descent to whole pixels, differently on macOS and
  Linux, so give a control's label a whole-pixel size with its paired line height (`text-body-sm`, `text-sm`), not
  a fractional size such as `text-[13.5px]` or an inherited ratio; never nudge a label with `translate-y` or
  one-sided padding.
- Frontend behaviour is verified with Storybook stories and `play` interactions in Chromium,
  including relevant loading, empty, error, permission, validation and pending-write states.
  Keep pure unit/API tests; Storybook does not replace real end-to-end integration tests.
- Real E2E tests use the Go API,
  a disposable PostgreSQL schema and a disposable local S3 bucket with MSW disabled. Cover retry,
  concurrent submissions, navigation/refresh, authentication, roles and workspace isolation.
- `pnpm check` also builds Storybook and runs browser stories and E2E. Install Chromium once with
  `pnpm --filter @helvetly/e2e exec playwright install chromium`; start local Postgres and S3 first (`pnpm infra:up`,
  for the Go tests). E2E starts its own disposable Postgres and S3 from `compose.e2e.yml` (`pnpm e2e:down` removes them). `pnpm test:coverage`
  measures unit and browser-story coverage together. Report actual gaps; do not equate a passing
  suite or a high line percentage with exhaustive coverage.
- `pnpm check` runs pinned official KoSIT validation of synthetic XRechnung XML through
  `pnpm test:einvoice` (Docker, curl, unzip, shasum; no host JRE). Tools are downloaded and hash-checked,
  while validation itself has no network access. Keep the supported/unsupported profile boundaries
  and historical-data limits explicit in `scripts/validate-einvoice.sh`.
- Every user-upload entry point checks SHA-256 computed from the actual bytes before adding a new
  stored file, with a server-side concurrency guard scoped to the workspace. A changed filename or
  MIME header does not make different content. Check same-batch, repeated and simultaneous uploads,
  cross-entry-point duplicates, tenant boundaries and legacy files without hashes. Preserve deliberate
  document copies, historical financial records and references; never deduplicate across tenants.

## 8. Code style

- Small, single-purpose modules and functions; names that make comments unnecessary. Comment only
  the _why_.
- No speculative abstractions, options or "for later" code. Three similar lines beat a premature
  helper; the third copy across files is the signal to extract.
- Validate at trust boundaries (HTTP input, env, third-party responses); trust internal calls.
- Errors: Go returns wrapped errors (`fmt.Errorf("...: %w", err)`) and handles them once at the
  edge; TS throws `Error` with context and handles it at the UI boundary.
- Keep diffs scoped to one concern; no drive-by refactors.

## 9. Secrets and environment

- `.env` is ignored; `.env.example` is the tracked list of every setting. A new setting goes into
  `.env.example`, then into the app's config layer (`apps/api/internal/config` for Go).
- Never print a secret into a log, commit, PR description or chat reply.
- The API validates its settings at startup and refuses to start on a bad one: `DATABASE_URL`,
  `PUBLIC_URL` (platform origin: Google redirect, passkey RP ID), `PORTAL_URL` (the portal's origin, another host), `DOCS_URL` (the docs' origin, whose API playground gets CORS on the public catalogue, bearer only; default `http://localhost:8003` next to a local `PUBLIC_URL`, else off), `MEDIA_URL` (optional origin on another host than both; when set, downloads redirect to signed `/api/media/{token}` links there, ahead of presigning and `S3_PROXY_DOWNLOADS`; https unless local), `SECRET_KEY` (base64, 32 bytes;
  empty only with `AUTH_DEV_SIGNIN`), `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (both or neither),
  `SMTP_*`, `MAIL_FROM` and `CLIENT_MAIL_FROM` (optional; email sign-in needs `SMTP_HOST` or `AUTH_DEV_SIGNIN`), `SESSION_TTL`,
  `COOKIE_SECURE`, `TRUSTED_PROXY_CIDRS` (CIDRs of reverse proxies whose `X-Forwarded-For` is believed; empty = the TCP peer; `cloudflare` adds Cloudflare's edge ranges, and `CF-IPCountry` is believed only from them, for the billing currency), `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`/`S3_SECRET_KEY` (required), `S3_ADDRESSING` (path or virtual), `S3_OBJECT_LOCK_DAYS`/`S3_OBJECT_LOCK_MODE` (0 = protection off; > 0 requires a bucket with Object Lock or the API refuses to start), `S3_PROXY_DOWNLOADS` (default false: downloads redirect to presigned S3 URLs; true streams them through the API, for a bucket the browser cannot reach, such as localhost behind `pnpm dev:tunnel`, which sets it), `KSEF_API_URL` (reserved HTTPS URL; leave empty. Polish sellers download FA(3) files for manual submission in KSeF). `ADDRESS_SUGGEST_URL` (location suggestions: a Photon API, the public one by default, https unless local, `off` = none). `OPENAI_MODEL` (a model with a rate card in `aimodel.Cards`) and `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ZONE_ID`/`CUSTOM_DOMAIN_TARGET` (custom portal domains through Cloudflare for SaaS: all three or none; the target is the zone's proxied fallback origin, normally `PORTAL_URL`'s host; `CLOUDFLARE_API_URL` and `HELVETLY_E2E_FAKE_DOMAINS` only for tests). `GOOGLE_CALENDAR_CLIENT_ID`/`GOOGLE_CALENDAR_CLIENT_SECRET` and `MICROSOFT_CLIENT_ID`/`MICROSOFT_CLIENT_SECRET` (calendar sync, each pair both or neither, a provider without its pair is not offered; `MICROSOFT_TENANT` defaults to `common`; `GOOGLE_CALENDAR_API_URL`, `MICROSOFT_GRAPH_URL` and `HELVETLY_E2E_FAKE_CALENDARS` only for tests, the last needing `AUTH_DEV_SIGNIN` on a local origin and faking Zoom too). `ZOOM_CLIENT_ID`/`ZOOM_CLIENT_SECRET` (Zoom meetings for online sessions, both or neither, Zoom not offered without them; `ZOOM_OAUTH_URL` and `ZOOM_API_URL` only for tests, https unless local; optional `ZOOM_WEBHOOK_SECRET`, the app's Secret Token, needs them). `INBOUND_EMAIL_DOMAIN`/`RESEND_API_KEY`/`RESEND_WEBHOOK_SECRET` (clients' calendar replies through a Resend receiving domain: all three or none, the secret `whsec_…`; `RESEND_API_URL` only for tests). `OPENAI_FALLBACK_MODEL` (optional, empty = none; another model with a rate card, asked once when `OPENAI_MODEL` stays overloaded or rate limited after its retries, reserved and priced at its own card). With `STRIPE_SECRET_KEY`: optional `STRIPE_CONNECT_WEBHOOK_SECRET` (whsec_…, the Connect endpoint's) and
  `STRIPE_PUBLISHABLE_KEY` (pk_…, US sales tax's embedded components); `STRIPE_WEBHOOK_SECRET` (one `whsec_…`, or the new and old separated by commas only while rotating the secret; the endpoint's API version does not matter, since handlers read objects again). `AUTH_DEV_SIGNIN` is never set in production. On a public (non-localhost) host the API refuses a plain-http
  `PUBLIC_URL`/`PORTAL_URL` and `COOKIE_SECURE=false`; database dials time out after 10 s unless the URL sets
  `connect_timeout`.

## 9a. Operations

- `GET /api/health` answers while the process runs; `GET /api/ready` also pings the database (503 when down).
- Background loops run under a supervisor in `cmd/helvetly/jobs.go` (a panic restarts the loop after a minute);
  SIGTERM drains requests, then waits for ticks in flight within the 15 s budget.
- Login link for support or an OAuth reviewer: `docker exec helvetly-<slot> helvetly login-link -email ADDRESS
  [-workspace wsp_…] [-ttl 24h] [-note TEXT] [-reusable]` (TTL 1m to 30 days; `-reusable` keeps it usable until it expires; the workspace defaults to the person's first and must
  be one they belong to) prints `<PUBLIC_URL>/signin/link#<token>`, usable once (any number of times with `-reusable`) until it expires.
- Audit chains: `docker exec helvetly-<slot> helvetly verify-chain [-workspace wsp_…]` recomputes every hash of
  `financial_events` without migrating and in a READ ONLY transaction, prints each workspace and exits non-zero when
  a chain is broken.
- Self-hosting: README, "Self-hosting" (image contract, settings, releases, PostgreSQL, object storage).
- Operator bot (`internal/admintelegram`, with `TELEGRAM_BOT_TOKEN`/`TELEGRAM_ADMIN_CHAT_ID`): besides the queued
  alerts (`admin_alerts`), `Bot` long-polls `getUpdates` while its instance holds `admin_bot_lease` (one poller across
  a blue/green deploy; a 409 waits 30 s) and answers only the admin chat, at most 20 messages a minute. Commands are
  read-only aggregates from `store/queries_operator.go` (no secrets, sealed or HR data, document contents); MRR and ARR
  use billing's prices. With a model, free text is routed to one command by a strict schema and counted per UTC day in
  `operator_ai_usage` (100 000 tokens), never a workspace's pools. The version comes from `-X main.version`.
  Client email is watched (`internal/emailwatch`, only with the bot; it never stops or delays a send): 15 or more recipients of one workspace within 10 minutes alert "Email burst" (at most once in 6 hours, `email_watch_alerts`), and with a model each distinct client email of a workspace younger than 30 days is queued (`email_screenings`) and read once by the model within the same operator day cap (`operator_ai_usage`), a scam or suspicious verdict alerting with the subject and the model's reason; the body is cleared once checked. Alerts are plain text: "New sign-up" (person, method, time, browser zone and locale) when an account is created and
  "Workspace set up" (real name, country, zone, interface language, browser locale, sign-up and set-up times) when its welcome is finished.

## 10. Git

[CONTRIBUTING.md](CONTRIBUTING.md) is the source of truth for branches, commits, pull requests and validation.
Conventional Commits, short kebab-case branches, `main` only through merged pull requests, no AI attribution in
commits or pull requests.
