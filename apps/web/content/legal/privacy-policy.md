# Privacy policy

## 1. Who we are

Helvetly ("Helvetly", "we") runs the
website helvetly.com, the documentation at docs.helvetly.com, the Helvetly platform and the client
portal. Contact for data protection: [support@helvetly.com](mailto:support@helvetly.com).

Helvetly is a service for businesses. It is not directed at children.

## 2. Two roles

- **Controller** for the data of people who use Helvetly: account and sign-in data, billing of
  Helvetly plans, security data, feedback and support requests, and the website.
- **Processor** for the business data our customers keep in their workspaces: their clients and
  contacts (including the people who sign in to a customer's client portal), invoices, expenses,
  documents, signature requests and signers, engagements, AI imports, Heidi conversations, and the
  personnel and payroll records of their employees. The customer is the controller of that data; we
  process it only on their instructions, under the [data processing agreement](dpa.md). If you are a
  customer's client, contact, signer or employee, please contact that customer about your data.

**Employee and payroll data.** A customer on the Business plan can keep its personnel and payroll
records in Helvetly: identity (name, employee number), contact details, employment details
(position, department, contract type, dates, notice period, working time, place and country of
work, residence and social-security country, cross-border status), pay terms and the payroll figures
the customer enters or imports, social-security numbers (such as the Swiss AHV/AVS number), tax
identifiers, bank details, withholding-tax status and canton, and the documents the customer uploads
for an employee (such as contracts, payslips or permits). Helvetly does not calculate pay, tax or
contributions, stores no health or absence data, and has no fields for other special categories of
data; documents the customer uploads may contain such data, which is the customer's responsibility.
Helvetly does not fetch employee or payroll records for OpenAI requests. These records are not
available through MCP or personal API tokens. Which legal basis applies (for example under GDPR Art. 6(1)(b) and (c) and Art. 88, the nDSG,
Art. 328b of the Swiss Code of Obligations, or Art. 50e–50g AHVG for the AHV number) is for the
customer to determine as controller; the [data processing agreement](dpa.md) describes the details.

## 3. What we process as controller, why, and on what basis

| Data                                                                                                                                                                                                            | Purpose                                             | Basis (GDPR)                                                         | Kept for                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Email address, name, profile picture (from Google, if used, or a photo you upload), sign-in identities, passkeys (public keys only), two-factor settings (secret encrypted with AES-GCM; recovery codes hashed) | Creating and securing your account, signing you in  | Contract (Art. 6(1)(b))                                              | Until you delete your account; then sign-in data is deleted and the profile anonymised (email replaced, name and photo removed) |
| Sessions: browser, operating system, IP address, sign-in time, last activity                                                                                                                                    | Showing your active sessions, ending them, security | Legitimate interest in security (Art. 6(1)(f))                       | Until the session ends or expires (30 days by default); expired sessions are removed                                            |
| One-time sign-in codes and failed two-factor attempts                                                                                                                                                           | Preventing account takeover                         | Legitimate interest (Art. 6(1)(f))                                   | Codes: valid for minutes, removed after 24 hours; failed attempts: until the next successful sign-in                            |
| Personal API tokens: name, scopes, first characters, creation and last use (the token itself only as a SHA-256 hash)                                                                                            | Letting you connect your own tools                  | Contract                                                             | Until you revoke the token or it expires; refused once your account is closed                                                   |
| Workspace owner's email, workspace name, billing address and tax number entered at checkout, plan, seats and payment status (card data stays with Stripe)                                                       | Billing Helvetly plans                              | Contract; legal obligation to keep accounting records (Art. 6(1)(c)) | 10 years for accounting records (Swiss Code of Obligations Art. 958f)                                                           |
| Who started a free trial, as one-way digests of the account, its email and the card's fingerprint (never the card)                                                                                              | Giving each customer one trial                      | Legitimate interest in preventing trial abuse (Art. 6(1)(f))         | 24 months from the trial's start, then deleted                                                                                  |
| Feedback and problem reports: your description, the page you were on, up to five screenshots, your account and workspace                                                                                        | Answering you and improving Helvetly                | Legitimate interest (Art. 6(1)(f))                                   | 2 years after the report is closed; reports are also emailed to our team's inbox                                                |
| Emails we send you: sign-in codes, invitations, notices, security alerts, digests                                                                                                                               | Running the service                                 | Contract                                                             | As long as the email provider keeps its delivery logs                                                                           |
| Error logs (route, error, time) and the logs of our hosting provider (which can contain IP addresses)                                                                                                           | Operating and securing the service                  | Legitimate interest                                                  | 30 days. The application itself writes no access log; it logs errors without tokens from URLs                                   |

We do not sell personal data, do not personalise advertising, do not profile you and make no decisions
about you by automated means alone (nDSG Art. 21, GDPR Art. 22).

**Optional ad measurement.** If you agree, Google Ads can link an ad click to a new Helvetly registration. Google receives the ad click identifier, browser and network information and a random conversion ID. The event contains no email address or workspace content. Google uses first-party attribution cookies (`_gcl_*`). Helvetly stores your choice for 180 days and the registration marker for up to ten minutes. You can decline or withdraw consent in “Ad measurement” in the website footer (GDPR Art. 6(1)(a)).

If you agree to measure your first paid subscription too, Helvetly links a random browser consent identifier to your new workspace for up to 90 days. After Stripe confirms payment, your browser can send Google a separate random conversion ID. The amount and payment details stay with Helvetly and its payment provider.

**Cookieless visit statistics.** The website also uses Ahrefs Web Analytics (Ahrefs Pte. Ltd., Singapore) to count visits and see which pages and search queries bring visitors. It sets no cookies and stores nothing in your browser. Ahrefs receives the page address, the referring page, the browser, device type and language, and the IP address, which it uses only to derive the country and does not store (legitimate interest, Art. 6(1)(f); transfer under standard contractual clauses). Blocking scripts in your browser turns it off.

**Cookies and browser storage.** The website (www.helvetly.com) uses Google Analytics 4 to count visits and see
which pages and channels bring visitors; it sets Google's `_ga` cookies (up to 2 years) and sends page views and device
data to Google, which uses the IP address only to derive an approximate location and does not store it (legitimate interest, Art. 6(1)(f)). Blocking
cookies or scripts in your browser turns it off. The documentation sets no cookies and uses no analytics,
advertising or tracking. The platform (app.helvetly.com) uses Google Analytics 4 the same way, but sends only the
address of each page without its query or fragment, never what you enter or the data in your workspace. When you are signed in, it adds a pseudonym of your account
and of the workspace (a keyed hash Google cannot trace back to you) along with your role. The pseudonyms let us count visits from several devices as one person.
It also sends the workspace’s plan when available, including whether it is on trial. The client
portal loads no analytics. Apart from optional ad measurement and Google's `_ga` cookies, the platform and the client portal set only cookies
that are strictly necessary for signing in:

| Name                      | Set by        | Purpose                                                | Lifetime                       |
| ------------------------- | ------------- | ------------------------------------------------------ | ------------------------------ |
| `helvetly_session`        | Platform      | Keeps you signed in                                    | Until you sign out, or 30 days |
| `helvetly_login`          | Platform      | Protects a sign-in with Google while it is in progress | 10 minutes                     |
| `helvetly_portal_session` | Client portal | Keeps a customer's client signed in to the portal      | Until sign-out or expiry       |

The platform also keeps display preferences in your browser's local storage (for example a
collapsed sidebar, chosen table columns, the dashboard period, a dismissed notice). They never leave
your browser. The documentation's API playground keeps an API token you paste only in that browser
tab's session storage.

## 4. Heidi, AI import and OpenAI

You approve AI use once for yourself in each workspace. Your approval covers all AI tools in that
workspace; it does not approve another member or carry over to another workspace. Declining or
closing the approval dialog starts no AI action. Helvetly records which version of this notice you
approved: when the notice changes, earlier approvals stop counting, and each member approves the
new version once before their content is sent again. You can withdraw your approval at any time;
from then on nothing you send or upload in that workspace goes to OpenAI.

Heidi answers many questions from your workspace's records without any outside service. For other
questions, for **AI import** (reading uploaded files and proposing records), for receipt reading,
for the workspace-name suggestion and for **automatic filing** of documents you upload, Helvetly
uses OpenAI's API (OpenAI, USA) only after your own approval for this workspace. AI import, receipt
reading and automatic filing are available on the plans that include AI import.

What is sent:

- Heidi sends the message you write, up to 20 earlier messages of that conversation (which can
  contain figures Heidi showed you) and files you attach to that message. A short check of whether
  the message is about Helvetly or your business is sent to OpenAI as well.
- Depending on your request, Heidi also sends limited results from workspace records you can access (including business and client data), the contents of a document you ask her to read, current page and available control identifiers, and your chosen reply style.
- AI import sends the content of the files you choose, part by part; receipt reading sends the
  receipt you choose.
- The workspace-name suggestion sends only the company name you enter.
- **Automatic filing:** after you upload a file to Documents, Helvetly sends in the background the
  file's name and type, the start of its text (up to about 6,000 bytes) or, when it has no readable
  text, the PDF or image itself (up to 4 MiB; a larger file only by its name), together with the
  names of up to 200 of the workspace's folders and up to 50 tags in use. The model suggests tags
  and a folder; you can undo the result.
- Before each request, the same content is also sent to OpenAI's token-counting endpoint, to check
  it against the workspace's AI allowance.

Helvetly does not fetch Employees or Payroll records, or the files kept with an employee, for AI
requests, and payroll imports are read without AI. If you paste such data into a message, attach
it, or upload it to Documents instead of the employee's record, it is sent like any other content,
so please do not.

We ask OpenAI not to keep requests and responses as stored application state (`store: false`). This
is separate from OpenAI's own retention: under OpenAI's API terms, API data may be kept for up to 30
days to detect abuse, and it is not used to train models unless the API customer opts in to share
data with OpenAI. Helvetly keeps its own data separately: Heidi conversations are stored in Helvetly,
without a fixed deletion period yet, until you delete your account (in a deleted workspace they stay
stored with its other records); imported files, records and filed documents stay in the workspace
like any other data. Heidi is labelled as an AI assistant; its answers, imported records and filing
suggestions can be wrong and are suggestions for you to check.

Helvetly keeps topic counts for completed lookups and actions to personalise suggestions across your chats in this workspace. In Account settings you can view and clear these counts and your reply style, or turn memory off. The counts stay in Helvetly.

## 5. Calendar and Zoom connections

Any member can connect their own Google Calendar, Microsoft 365 or Outlook calendar, or Zoom account under
Scheduling. Each connection is optional, made by that member only, and can be disconnected at any time in
Helvetly or in the provider's account settings.

- **Google Calendar** asks for two permissions: `calendar.events`, to create, update and delete the events of the
  member's Helvetly sessions and to read events in the calendars the member chooses, so they show as busy times;
  and `calendar.calendarlist.readonly`, to list the member's calendars so the member can choose them. Microsoft is
  asked for the equivalent permissions. **Zoom** is used only to create, change and delete meetings for online
  sessions in the member's own Zoom account.
- Helvetly stores the access tokens and, for each imported event, its time and details (title, location, description,
  link, the event's colour and its guests: their names, email addresses and responses), encrypted. The details are
  shown to the member who connected the calendar, and to other members of the workspace only if that member shares
  them for that calendar; everyone else sees "Busy". Guests' email addresses are compared only with the workspace's
  own clients, to show which client an event is with; the match is not stored.
- The data is used only to show availability, prevent double bookings and keep sessions in sync with the member's
  calendar. It is not sold, not used for advertising, not shared with anyone else unless the law requires it, not
  included in the workspace export, and never sent to OpenAI, Heidi or any other AI model.
- Disconnecting deletes the tokens and the imported events. Events that have ended are deleted automatically.
  Leaving or deleting a workspace revokes the connection.

Helvetly's use and transfer to any other app of information received from Google APIs will adhere to the
[Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements. Data received from Google Workspace APIs is not used to develop,
improve or train generalised or non-personalised AI or machine-learning models.

## 6. Recipients and transfers abroad

The services that process data for us are listed in [subprocessors.md](subprocessors.md). Some are
in the USA (Stripe, Google, OpenAI, Cloudflare). We disclose data abroad only where nDSG Art. 16–17
and GDPR Chapter V allow it: to countries the Federal Council or the European Commission recognise
as adequate (for the USA, companies certified under the Swiss–US and EU–US Data Privacy Framework),
or under the standard contractual clauses recognised by the FDPIC and the European Commission.

Helvetly sends nothing to tax authorities or e-invoicing networks: customers download VAT returns
and e-invoice files and submit them themselves.

## 7. Your rights

You can ask for access to your data (nDSG Art. 25, GDPR Art. 15), have it corrected or deleted, object
to or restrict processing, and receive it in a common machine-readable format (nDSG Art. 28, GDPR
Art. 20). We answer within 30 days (GDPR: one month, extendable where the law allows). Most of this
you can do yourself:

- **Download your data:** Account settings → Your data gives a JSON file with your profile,
  sign-in methods, passkeys, sessions, API tokens (without the tokens), workspaces, your Heidi
  messages and the feedback you sent.
- **Workspace data:** An owner can download the workspace ZIP from **Settings → Workspace → Export all data**. The workspace ZIP includes Documents files and folders, clients and their contacts, products and services, invoices, quotes and credit notes (saved PDFs and CSV), expenses and receipts, payments, engagements and time entries, basic workspace settings, and employee and payroll records if present.
- **Delete your account:** Account settings → Delete account. Your sign-in methods, sessions and
  memberships are deleted, your Heidi conversations are deleted and your profile anonymised. Records
  you created in a workspace belong to that workspace and stay there without your name or address;
  ask the workspace's owner, or us, if you want them removed.

The owner who deleted the workspace can restore it from their account during the 30-day recovery period. Members regain access and the subscription stays cancelled. Helvetly may keep a private recovery copy during that period.

Restoration ends 30 days after deletion. Helvetly then permanently removes the workspace’s database records, stored files and their versions, and the temporary archive. If a storage lock or legal hold blocks removal of a file, Helvetly removes it once the restriction lifts. Download the workspace ZIP before deleting the workspace.

Write to [support@helvetly.com](mailto:support@helvetly.com) to have data erased earlier where the law
allows, or for anything else; we may
ask you to confirm your identity first. You may complain to the Federal Data Protection and
Information Commissioner (FDPIC, www.edoeb.admin.ch) or, in the EU, to your national data protection
authority.

## 8. California residents (CCPA)

If you live in California, the California Consumer Privacy Act, as amended by the California Privacy
Rights Act (CCPA), gives you the rights below for the personal information Helvetly handles as a
business (the controller data in section 3).

**What we collect, from where and why.** In the CCPA's categories: identifiers (name, email address,
IP address, account and workspace pseudonyms), commercial information (plan, seats and billing
records), internet or other electronic network activity (sessions, pages visited on our website and
platform, error logs), approximate location derived from the IP address, and the content of feedback
you send us. We collect it from you, from your browser and, if you sign in with Google, from Google.
We use it for the purposes listed in section 3 and keep it for the periods listed there.

**Sale and sharing.** We do not sell personal information and do not share it for cross-context
behavioural advertising. The only exception would be the optional ad measurement described in section
3, which runs only after you agree to it and which you can turn off at any time under “Ad measurement”
in the website footer. We do not use or disclose sensitive personal information for any purpose that
would give you a right to limit it, and we do not knowingly collect personal information of anyone
under 16.

**Disclosures.** We disclose personal information for business purposes only to the service providers
listed in [subprocessors.md](subprocessors.md), under contracts that restrict its use to providing
their service to us.

**Customer data.** For the business data our customers keep in their workspaces (section 2), Helvetly
acts as a service provider of that customer. If you are a customer's client, contact, signer or
employee, please send your request to that customer; we will help them answer it.

**Your rights.** You can ask us to tell you what personal information we have collected about you,
from which sources, for what purposes and to whom we disclosed it; to give you a copy of it; to delete
it; and to correct it. You can also opt out of any sale or sharing. Write to
[support@helvetly.com](mailto:support@helvetly.com), or use the self-service options in section 6.
We will confirm your request within 10 business days and answer within 45 days (extendable once by
another 45 days, with notice). We verify your identity by asking you to confirm the request from the
email address of your Helvetly account. An authorised agent can make a request for you with your
signed permission; we may ask you to confirm your identity with us directly. We will not discriminate
against you for exercising any of these rights.

## 9. Security

Passwordless sign-in (Google, email codes, passkeys) with optional two-factor authentication;
session and API tokens stored only as SHA-256 hashes; encrypted connections; every workspace's data
is separated in every query; financial records in an append-only, hash-chained log; where storage is
configured for it, issued invoices and booked receipts are locked against deletion (S3 Object Lock);
data at rest is encrypted and backed up regularly.

## 10. Changes

We publish changes here with their date. Last change: 8 December 2026.
