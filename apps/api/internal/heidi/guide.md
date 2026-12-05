# Helvetly user guide

## Get around Helvetly (sidebar, Quick Actions, + button, Heidi)

Keywords: navigate, menu, sidebar, search, shortcut, command palette, cmd k, quick actions, plus, create, theme, dark mode, mobile
Pages: /

1. The left sidebar starts with **Dashboard**, **Scheduling** and **Documents**. **Sales** holds Clients, Quotes, Engagements, Invoices, Products & services, Expenses and Books. **Dashboard** has two tabs at the top: **Dashboard** and **Statistics**. **Team** holds Members and Employees. **Ask Heidi**, **API & MCP** and **Notifications** sit at the bottom.
2. To open **Quick Actions**, click the button at the top of the sidebar, or press ⌘K (Ctrl+K on Windows) or `/`. Type to find a page, a client (by name or number) or an action.
3. Quick Actions has three groups. **Go to** lists the pages, plus Account settings and Notification preferences. **Create** has New invoice, New expense, New client, New engagement and New product, plus Ask Heidi, Help & feedback and Keyboard shortcuts. **Theme** switches between Light, Dark and System.
4. To ask the assistant, press ⌘J (Ctrl+J) or click **Ask Heidi** in the sidebar. Press it again to close the panel.
5. To switch workspace, click the workspace name at the top left. Click your name at the bottom left for **Settings**, **Help & feedback**, **Keyboard shortcuts**, **Theme** (Light, Dark or System) and **Log out**.
6. On a phone, the bottom bar shows Home, Invoices, a **+** button, Clients and **Menu**. **Menu** opens the full sidebar. **+** runs the current page's main action, such as New invoice on Invoices; on pages without one, it lists what you can create.
   You only see pages your access allows; a module your plan lacks opens its upgrade offer. "Upload document" and "Invite member" in Quick Actions, and "Save a view" on list pages, only say "coming soon": use the Documents and Members pages instead.

## Keyboard shortcuts

Keywords: keyboard, shortcut, shortcuts, hotkey, keys, cmd b, ctrl b, hide sidebar, toggle sidebar, switch theme
Pages: /

1. Press `?` to see every shortcut, or click your name at the bottom left and choose **Keyboard shortcuts**.
2. ⌘K or `/` opens Quick Actions. ⌘J opens or closes Heidi. ⌘B shows or hides the sidebar. ⌘, opens Settings. On Windows and Linux, use Ctrl instead of ⌘.
3. `H` opens Help & feedback. `G` then `N` goes to Notifications. `D` switches the theme: light, dark, then system. `N` starts a new record, like the page's **New** button.
4. Single keys only work when you are not typing in a field and no dialog or menu is open.

## Add a client

Keywords: client, customer, new client, kunde, add customer, address, VAT number, UID
Pages: /clients

1. Go to **Clients** and click **New client**, or use Quick Actions → New client.
2. Choose the **Client type** (**Company** or **Person**) and enter the name. Only the name is required.
3. For a Swiss company, type its name or CHE number: matches from the Swiss UID register appear. Pick one to fill in the address, UID and VAT number (**Undo** puts back what you had).
4. Add the **Email**. Fill in **Invoices go to** only if invoices should go to another address.
5. Under **Address**, fill in the street, number, ZIP, city and country. You need the address before you can issue an invoice to this client. **VAT / UID number** and **Business registration number** are here too.
6. Under **Billing defaults**, set the **Document language**, **Currency** and **Payment terms**, and whether overdue invoices get **Payment reminders**. Click **Add client**.
7. To change it later, open the client and choose **More actions** (…) → **Edit details**, or click a value on the **Overview** tab to change it in place.
   A client without a full address shows **Missing address** and is listed under **Drafts**: you can draft invoices for it but not issue them. A green **UID verified** badge means the register knows the UID as an active company.

## Deactivate, archive or delete a client

Pages: /clients

1. Open the client and click **More actions** (…), or right-click its row on **Clients**.
2. **Deactivate** hides the client from pickers; **Activate** brings it back.
3. **Archive** is for clients you no longer work with. They leave your lists and pickers; their invoices, documents and history stay. Find them on the **Archived** tab. **Unarchive** brings a client back as inactive.
4. **Delete** removes the client for good. Invoices and documents keep their copy of its details.
   Anyone who can edit clients can deactivate and archive; only owners and admins can delete. Unarchive a client before you issue an invoice to it.

## Find clients and change several at once

Pages: /clients

1. On **Clients**, use the tabs **All clients**, **Active**, **Drafts**, **Inactive** and **Archived**.
2. Search by name, email, city, VAT or number. **Filters** narrows by status, type, tag, country or date added. **Customize** chooses the columns.
3. Tick rows. The bar at the bottom offers **Status** (Activate, Deactivate, Archive, Unarchive), **Portal** (Enable portal, Disable portal, Send portal invitation), **Export CSV** and **Delete**.
4. **Export CSV** in the page's **…** menu downloads the whole list as filtered.
   A **Changes pending** badge means the client asked for changes in the portal. Export CSV needs the Pro or Business plan. Only owners and admins can delete.

## Add contact persons and participants to a client

Keywords: contact, contact person, people, primary contact, ansprechpartner, email, phone
Pages: /clients

1. Open the client and go to the **People** tab.
2. Under **Contacts**, click **Add contact** and enter a name and email, plus a role and phone if you like. Contacts get your invoices, quotes and documents.
3. For a company, **Participants** are the people who take the service, for example attend sessions. Click **Add participant**. A participant can have a private address and no email.
4. The person's **Actions** (…) menu has **Edit**, **Make primary**, **Make a contact** or **Make a participant** (and **No longer a …**), **Turn on portal access** and **Delete**.
5. For a company, **Invoices and documents go to** is **Company** or **Participants**. With Participants, an invoice for a participant's sessions or engagement is addressed and emailed to that participant.
   A contact needs an email. When you remove the primary contact, the longest-standing other contact becomes primary. Switching where documents go never changes issued invoices.

## Make a person client a participant of a company

Pages: /clients

1. Open the person client and choose **More actions** (…) → **Make participant of…**.
2. Choose the **Company** and, under **Person at the company**, an existing person, or leave it empty to match by email or name (or add them).
3. Check the counts of invoices, quotes, engagements, sessions and files that will move, then click **Make participant**.
4. If asked, choose **Switch to Participants** so new invoices go to participants.
   Only owners and admins can do this. The person client is removed. Issued invoices keep their number, buyer and PDF.

## Keep files for a client

Pages: /clients

1. Open the client and go to the **Files** tab.
2. Click **Upload**, or drop files onto the tab: PDF, images, Office, CSV or text, up to 10 at once and 25 MB each.
3. Each file can be previewed in Documents, shared, downloaded or deleted. Deleted files go to the Trash in Documents for 30 days.
4. The **Invoices**, **Quotes** and **Engagements** tabs list the client's records, each with a **New …** button. **Prepare document** fills a template for this client.
   Uploading and deleting files need Edit access to clients, and a **New …** button needs Edit access to its records. Files linked to a booked invoice or expense are kept and can't be deleted. Prepare document needs the Pro or Business plan.

## Give a client access to the client portal

Keywords: portal, client portal, customer login, give access, kundenportal, share invoices with client
Pages: /clients

1. Open the client. On the **Overview** tab, turn on the **Client portal** switch. Or tick clients on **Clients** and choose **Portal** → **Enable portal**.
2. The client signs in with a code sent to its email, or to its billing email when it has no email, so it needs one of the two.
3. Turning the portal on emails nobody. When you are ready, click **Send invitation** in the **Invitation** row, or tick clients and choose **Portal** → **Send portal invitation**. The row shows **Not sent**, **Sent** or **Signed in** with the date; **Resend invitation** emails it again.
4. **View as client** opens the client's portal read-only in a new tab, so you see what they see.
5. The **Portal** row shows the portal's address, with buttons to copy or open it. The client sees its invoices, engagements, the documents you shared and its own details.
6. For a participant of a company, open **People**, choose **Turn on portal access** in their **Actions** (…) menu, then click **Send invitation** on their row. The company's portal must be on.
   The client portal needs the Business plan. Turning a switch off, or changing the client's email, signs them out at once. Owners and admins can turn the whole portal off in **Settings → Workspace → Client portal address**; then nobody can sign in.

## Share a document with a client

Keywords: share, share document, portal, send file to client, client files, freigeben
Pages: /documents

1. In **Documents**, click the file's **Share document** icon, or right-click it and choose **Share…**.
2. On **Client portal**, choose the client under **Add a client**; the client the file belongs to (its invoice's or quote's client, its **Clients** folder's, or a linked one) is already chosen. Set **Visible for** (**No expiry**, or 1, 7, 30 or 90 days) and click **Share**. For a company you can pick one **Participant** instead of **The whole company**. Sharing with another client than the file's own asks first.
3. The file appears in the client's portal; no email is sent. **People with access** lists who sees it. There you can change the time, open **View as client**, or click **×** to stop sharing.
4. In the file's preview, each client under **Clients** also has a **Visible in portal** switch.
5. A client's contracts are shared by themselves: a file in the client's **Contracts** folder (**Clients** → client → **Documents** → year → **Contracts**) is in their portal at once, for a company that sends documents to its participants to the one participant the file name names. Not shared by themselves: files whose name says template, sample or draft, contracts made from a quote (they reach the portal when emailed), contracts sent for signature (the portal shows them with the request), bank statements and payment confirmations. Turn the **Visible in portal** switch off to hide a contract; it stays hidden. Moving it out of the folder ends the automatic share, not one you made.
   The client portal needs the Business plan, the client's **Client portal** switch on and an email address. HR files can't be shared. Files in the Trash are not shown.

## Share a file by download link

Pages: /documents

1. In **Documents**, right-click the file, choose **Share…** and switch to **Share by link**.
2. Choose how long the link works: **No expiry**, 1 hour, or 1, 7 (the default), 30 or 90 days. Turn on **One-time download** if it should work only once.
3. Click **Create link**, then **Copy link** and send it yourself. Copy it before you close the window: it is shown only once.
4. **Created links** shows each link's status. **Revoke link** stops it at once.
   The person opens the link and clicks **Download**; no account is needed. Sharing needs Edit access to Documents. HR files can't be shared.

## Share a whole folder

Keywords: share folder, share all files, folder link, client folder, ordner freigeben
Pages: /documents

1. In **Documents**, right-click a folder (in the list or the sidebar) and choose **Share…**.
2. On **Client portal**, the folder's client (for a folder under **Clients**) is already chosen; sharing with another client asks first. Set **Visible for** and click **Share**.
3. The client sees every file in the folder and in all its subfolders in their portal. It stays live: a file added later appears, a file moved out or to the Trash disappears. No email is sent.
4. On **Share by link**, **Create link** makes a link to the folder: the person browses its subfolders and downloads each file, without an account. A folder link is never one-time; choose how long it works and revoke it in **Created links**.
   The folder shows only files you could share one by one: never HR files, files in the Trash, or records (invoices, quotes, receipts) you can't open. Sharing needs Edit access to Documents.

## Approve or reject a client's change request

Keywords: change request, client changed address, portal request, approve, reject, update billing details
Pages: /clients

1. When a client asks in the portal to change its name, contact person, billing email, phone, website, address, VAT or registration number, owners and admins get a notification, and the client shows **Changes pending** on **Clients**.
2. Open the client and click **Review** in the banner.
3. Untick any change you don't want, then click **Approve N changes**. Or click **Reject**, optionally add a **Reason for the client**, and confirm.
   Only owners and admins can decide; others can see the request. Issued invoices keep the old details.

## Record a self-billing agreement with a client

Pages: /clients

1. Open the client. On the **Overview** tab, under **Self-billing agreements**, click **Add agreement**.
2. Enter **Starts on**, an optional **Ends on**, when the supplier accepted (**Supplier accepted at**), who accepted it (**Accepted by**) and a **Note**, for example where the signed copy is filed.
3. Click **Save agreement**.
   A self-billed invoice needs an agreement that covers its issue date. Only owners and admins add or delete agreements, and one already used can't be deleted.

## Add products and services to your catalogue

Keywords: product, service, catalogue, price list, item, SKU, artikel, leistung, archive product
Pages: /products

1. Go to **Products & services** and click **New item**.
2. Choose the **Item type**: **Service** or **Product**.
3. Enter the **Name** and an optional **Description**, which is printed under the name on invoice lines.
4. Under **Price**, enter the **Unit price** and choose **Net** or **Gross**. Then set the currency, VAT category and VAT rate.
5. Under **Details**, you can set a **Unit**, an **SKU** and a **GTIN / EAN**. Click **Add item**.
6. In an invoice, click **Add from catalogue** to insert the item as a line.
7. Use the tabs **All**, **Products**, **Services** and **Archived**. Open an item for **Edit**, **Duplicate**, **Archive** or **Restore**, and **Delete**.
   To hide an item without deleting it, archive it; **Restore** brings it back, unless another active item uses its SKU. Only owners and admins can archive, restore or delete. Deleting keeps the lines already on invoices. If an item's currency differs from the invoice's, you type the price yourself.

## Create and issue an invoice

Keywords: invoice, issue, bill, new invoice, rechnung, faktura, draft, create invoice, number
Pages: /invoices, /invoices/new, /invoices/edit

1. Go to **Invoices** and click **New invoice**. You can also use Quick Actions or the **Invoice** button on a client.
2. Under **Bill to**, click **Choose a client**.
3. Check the **Issue date**, **Due date**, **Service** dates and an optional **Reference** (PO number). Under **Details**, **Add field** adds a **Client no.**, a **Contract no.** (typed, or a contract linked from Documents) or an **Engagement** to link the invoice to.
4. Add lines with **Add line** (or press Enter) or **Add from catalogue**. In the catalogue, type a name that isn't there yet and choose **Add "…" to catalogue** to save it as a new item too. A line's **…** menu has **Move up**, **Move down**, **Duplicate line** and **Delete line**; **Line discounts** under the lines adds a discount per line.
5. Above the document you can set **Currency**, **Document language** and **VAT**. You can also add a **Discount**, an introduction, a footer and an **Internal note** (never printed).
6. The draft saves by itself (⌘S saves now). Click **Preview** (⌘P) to see the PDF.
7. Click **Issue invoice** and confirm. The invoice gets the next number and its PDF is stored.
   Issuing cannot be undone. An issued invoice can't be edited, so fixes go through a credit note or a correction. If anything is missing, Helvetly lists what to fix with a link, such as **Open invoice settings** or **Complete the client**.

## Duplicate an invoice

Pages: /invoices

1. On **Invoices**, open the invoice's **…** menu (or right-click its row) and choose **Duplicate**.
2. A new draft for the same client opens in the editor with the same lines. Check the dates and issue it.
   This works for invoices, partial, prepayment, proforma and self-billed invoices. To change an issued invoice, use a credit note or **Correct** instead.

## Find invoices and act on several at once (filters, bulk actions, PDFs)

Pages: /invoices

1. On **Invoices**, pick a tab, then use **Filters**: status (Draft, Open, Overdue, Paid, Void, Replaced, Refund due), client, issued from and until, and minimum or maximum amount. Or type a number, client or reference in the search. Click a column header to sort.
2. Tick rows to see the selection bar: **Mark … paid** (records a bank transfer of the full amount due, dated today), **Issue … drafts**, **Export CSV**, **Download PDFs** (one file each; your browser may ask to allow several downloads) and **Delete draft(s)**.
3. Right-click a row for the same menu as its **…** button.
   Bulk actions skip the invoices they can't apply to and say why, for example a draft that still needs approval. Export CSV needs the Pro or Business plan.

## Make a quote (Offerte) and turn it into an invoice

Keywords: quote, quotation, offer, offerte, offerta, offre, estimate, angebot, accept quote, decline quote, revise quote, quote to invoice
Pages: /quotes

1. Go to **Quotes** and click **New quote**, or click **New quote** in the Quotes section on a client's page.
2. Choose the **Client**, check the **Date** and **Valid until** (30 days by default), and add lines like on an invoice. **Currency**, **Document language**, **VAT**, an **Introduction** and a **Reference** are optional. Below the document, **Pay in instalments** sets due dates; the invoice made from the quote keeps them.
3. Click **Save draft**, then **Send**. Check the email in **Send quote** and click **Send**. The quote gets its number and the client gets the PDF. **Mark as sent** records it as sent without an email, when you hand it over yourself.
4. The client can **Accept** or **Decline** it, with a note, in the client portal; owners and admins are notified. You can also record the answer yourself with **Accept** or **Decline**.
5. Open an accepted quote and click **Create invoice**. An invoice draft opens with the same lines; each quote becomes one invoice.
6. **Duplicate** in the quote's **…** menu copies any quote into a new draft. The tabs are All quotes, Drafts, Sent, Accepted, Declined and Expired; select rows for **Download PDFs**, **Mark … as sent**, **Mark … accepted**, **Mark … declined**, **Duplicate** and **Delete draft**.
   After **Valid until** a sent quote shows as expired and the client can no longer accept it. Click **Revise** on a sent, expired or declined quote to change it and send it again under the same number (Rev. 2); the **History** tab lists each sent revision with its PDF, and **Compare with current** shows what changed. Only drafts never sent can be deleted. With approvals on, a draft shows **Submit for approval** instead of **Send**.

## Create a contract from a quote

Pages: /quotes

1. Open the quote and choose **Create contract** in its **…** menu (or the row's menu on **Quotes**).
2. Choose how: **Write it with AI**, **Based on an example document** (pick a PDF from Documents) or **Fill a template**.
3. Under **Instructions**, optionally tell the AI what to include and check the **Governing law** (your company's country by default). With an example, choose **Adapt it with AI** or **Skip AI – use this document as it is**.
4. Under **Review**, edit the title, introduction and sections. **Regenerate** writes it again; amounts or dates not in the quote are flagged.
5. Under **Send**, choose **Save to Documents**, **Email it to the client** or **Send for signature**. Your saved signature (see "Add your signature for contracts") is printed on your side, or choose **Continue unsigned**.
6. The contract gets the next contract number and is filed in the client's **Contracts** folder. The quote lists it under **Contract**, with **Open** and **Send for signature**.
   This needs the Pro or Business plan and Edit access to Documents. The AI ways need your AI approval and use the monthly AI allowance. It is not legal advice.

## Choose another document type (credit note, proforma, prepayment and more)

Keywords: credit note, gutschrift, proforma, prepayment, deposit, anzahlung, partial invoice, debit note, corrected invoice, correction, self-billed, document type, convert proforma
Pages: /invoices, /invoices/new

1. To start a partial invoice, prepayment invoice, proforma invoice or self-billed invoice, click the arrow next to **New invoice** on **Invoices** and pick the type.
2. A credit note, debit note or corrected invoice is always made from an issued invoice. Open that invoice, open the **…** menu and choose **Create credit note**, **Debit note** or **Correct**. Or click the arrow next to **New invoice**, pick **Credit note**, **Debit note** or **Corrected invoice** and choose the issued invoice. A draft opens for you to adjust and issue.
   For part of an invoice, for example half of an order cancelled, credit only those lines or ask Heidi: "Create a credit note for 50% of 2026/IN/020" credits that share at the invoice's VAT rates, and after you confirm it is issued with its number and PDF.
3. To turn a proforma into a real invoice, open it and click **Convert to invoice** or **Convert to prepayment**. The proforma itself stays as it is.
4. To deduct a paid prepayment, create a normal invoice for the same client and pick the prepayment below the document. It is subtracted from the amount due.
5. Each type has its own tab at the top of **Invoices**: Invoices, Partial invoices, Prepayments, Debit notes, Corrections, Credit notes, Proforma and Self-billed.
   A corrected invoice replaces the original once you issue it, and any payments move over. A self-billed invoice is paid out by you; record the self-billing agreement on the client's **Overview** tab first. Credit notes, debit notes and corrections need the Pro or Business plan.

## Get a Swiss QR bill on your invoices

Keywords: QR bill, QR-Rechnung, Einzahlungsschein, payment slip, QR-IBAN, QR reference, swiss qr
Pages: /settings/documents

1. Go to **Settings → Documents**.
2. Under **Bank details**, enter your **IBAN**. A CH or LI IBAN is needed for a QR bill.
3. Under **Payment methods**, turn on **Swiss QR bill**.
4. New CHF and EUR invoices then get a payment slip on its own page. In the invoice editor, the **Payment** note says "QR bill attached".
   With a QR-IBAN, CHF invoices get a QR reference your bank matches automatically. A QR-IBAN works for CHF only, so EUR invoices need a normal IBAN. Each invoice can turn payment methods on or off above the document. Owners, admins and members with Edit on invoice settings can change this.

## Send an invoice by email

Keywords: send, email invoice, mail, deliver, resend, send again, recipients, cc, mark as sent, sent without email
Pages: /invoices

1. Open the issued invoice from **Invoices**.
2. Click **Send**, or choose **Send by email** / **Send again** in the **…** menu.
3. Check **To**, which defaults to the client's billing email. Optionally fill in **Cc**, **Bcc**, **Subject** and **Message**, then send.
4. The **Emails** tab of the invoice shows each email that went out, when and by whom. The **PDF** tab has **Open in Documents**, **Open in new tab** and **Download**.
   You can add up to 10 addresses each in To, Cc and Bcc. To hand over the PDF yourself, download it, then click **Mark as sent** in the Send dialog: the invoice shows as sent and no email goes out.

## Record a payment

Keywords: payment, paid, mark as paid, received money, zahlung, bezahlt, record payment
Pages: /invoices

1. Open the invoice and click **Record payment**. You can also find it in the row's **…** menu on the list.
2. The amount due and today's date are filled in; change the **Amount** and **Paid on** date if needed. For an instalment, **Use instalment N amount** fills in that instalment.
3. Optionally choose the **Payment method** and add a note that only your team sees. **Send payment confirmation to the client** is ticked when your Client emails settings say so.
4. Click **Record payment**. The status changes to Paid once nothing is due.
   The amount can't be more than what is still due, and the date can't be in the future. To fix a mistake, an owner or admin opens the **Payments** tab and deletes the payment.

## Attach a bank statement or payment confirmation to a payment

Pages: /invoices

1. Open the invoice and go to the **Payments** tab.
2. Point at the payment (or refund) and click the paperclip, **Attach a statement or confirmation**.
3. Upload a PDF, or pick a file already in **Documents**.
4. The file shows as a chip under the payment. Click it to **Preview**, **Open in Documents** or **Unlink from payment**.
   An upload is filed in the client's **Documents → year → Bank Statements** folder. While linked, the file can't be moved or put in the Trash. This needs Edit access to invoices and documents.

## Record a refund

Keywords: refund, pay back, overpaid, rückerstattung, money back, refund due
Pages: /invoices

1. When a client paid more than they owe, for example after a credit note, the invoice shows a refund due.
2. Open the invoice and click **Record refund**.
3. Enter the **Amount**, the **Refunded on** date and optionally the **Refund method** and a note.
4. Click **Record refund**.
   Helvetly records the refund; you send the money yourself from your bank. Record it once it is sent: the date can't be in the future. Heidi can record it too, for example "I paid back CHF 805.80 today for 2026/IN/020".
   Use the **Refund due** filter on **Invoices** to find these invoices.

## Void an invoice

Keywords: void, cancel invoice, storno, stornieren, annul, delete issued invoice
Pages: /invoices

1. Open the issued invoice and open the **…** menu.
2. Choose **Void** and confirm with **Void invoice**.
3. A full credit note is issued against it and nothing is owed any more.
   Only owners and admins can void, and only open invoices with no payments and no credit notes. Voiding needs the Pro or Business plan and cannot be undone. Drafts are not voided: use **Delete draft** instead. A draft has no number, so nothing goes missing in your numbering.

## Let a client pay in instalments (one invoice, several due dates)

Keywords: instalments, installments, payment schedule, raten, ratenzahlung, pay in parts, due dates
Pages: /invoices/new, /invoices/edit

1. In the invoice editor, turn on **Pay in instalments** below the document.
2. Set the number of instalments, the interval and the **First due date**. You can adjust the rows.
3. Optionally keep **Payment reminders** on. The client is then emailed before and after each due date.
4. Issue the invoice as usual. The invoice detail shows the instalment schedule.
   You set the defaults in **Settings → Documents → Instalments**. Invoices with instalments are not part of dunning. Instalments need the Pro or Business plan.

## Split an invoice into instalment invoices (instalment plan)

Keywords: instalment plan, split invoice, one invoice per instalment, partial invoices, teilrechnungen
Pages: /invoices/edit

1. Create a draft invoice with its client and lines. Leave **Pay in instalments** off.
2. Click **Split into instalment invoices**, either below the document or in the draft's **…** menu.
3. Set **Instalments** (2 to 12), **Every**, **First due date** and **Issue days before due**. Choose whether to **Send automatically**.
4. Click **Create plan**. Helvetly issues one partial invoice per instalment on schedule.
5. Manage the plan from the **Instalment plan** card on the invoice: pause, resume or cancel.
   Cancelling a plan leaves already issued invoices as they are. While a plan exists, its source draft can't be edited or issued. Instalment plans need the Pro or Business plan, and **Pause**, **Resume** and **Cancel plan** need Edit access to invoices.

## Send payment reminders (dunning)

Keywords: dunning, reminder, mahnung, overdue, late payment, payment reminder, fee, interest
Pages: /invoices, /settings/documents, /settings/emails

1. Go to **Settings → Documents → Dunning**, click **Add a reminder** and set its **Name**, **When** (days before the due date, after it, or after the previous reminder), **Fee** and whether to **Attach to the letter** a QR bill, then **Add reminder**. You can add up to ten. Optionally turn on **Default interest**, then save the section.
2. Turn on **Reminders for overdue invoices** in **Settings → Client emails**.
3. Overdue invoices then get each reminder once, by email to the client's billing address. The wording is Helvetly's standard text in the client's language.
4. To act on one invoice, open it. The reminders card has **Send reminder** (or **Send final reminder**), **Pause** and **Resume** for anyone with Edit access to invoices. Each sent letter opens as a PDF.
5. To leave a client out, edit the client and turn off **Payment reminders**.
   Dunning applies only to invoices without instalments. Reminders need the Pro or Business plan. You can send a reminder by hand even when automatic sending is off.

## Export an e-invoice (XRechnung, Peppol, ZUGFeRD / Factur-X, e-Factura, KSeF)

Keywords: e-invoice, xml, xrechnung, peppol, zugferd, factur-x, facturx, pdf/a-3, e-factura, ksef, einvoice, electronic invoice, leitweg
Pages: /invoices

1. First enter your business registration number in **Settings → Company**, and the e-invoice address scheme and electronic address in **Settings → Documents → Electronic invoicing**.
2. Open an issued invoice and open the **…** menu.
3. Under **E-invoice XML**, pick **XRechnung (UBL)**, **XRechnung (CII)**, **Peppol BIS 3.0** or **ZUGFeRD / Factur-X (PDF)**: the issued PDF as PDF/A-3 with the EN 16931 XML inside, one file for people and software. You also see **e-Factura (CIUS-RO)** for a Romanian client and **KSeF FA(3)** if your company is Polish.
4. Upload the downloaded file in the receiving portal yourself, for example SPV for e-Factura or Aplikacja Podatnika for KSeF.
5. To attach the XML automatically when you email invoices, edit the client and choose the format under **E-invoice**. With ZUGFeRD / Factur-X the email carries that PDF in place of the plain one. For a German public body, also enter the **Leitweg-ID**.
   E-invoice XML needs the Business plan. Helvetly does not send e-invoices through a Peppol network or government API: the XML export is only a file. If a transmission exists, it shows in **E-invoice transmissions** on the invoice.

## Set up an engagement (retainer or recurring work)

Keywords: engagement, retainer, recurring, contract, abo, hours package, subscription work, mandat
Pages: /engagements

1. Go to **Engagements** and click **New engagement**, or click **New engagement** on a client's **Engagements** tab.
2. Under **Client & service**, pick the **Client** and enter a **Title**. **Add from catalogue** copies a product's price.
3. Under **Scope**, set the **Quantity** per period and the **Unit**, for example 30 hours.
4. Under **Schedule**, choose **One-off** (a fixed period: set **Starts** and **Ends**) or **Recurring** (set **Every** and **Starts**; leave **Ends** empty to run until you cancel).
5. Under **Invoicing**, choose **Billing**: **Advance** (invoice the period upfront), **Arrears** (invoice what was delivered) or **Paid separately** (only track the work). Then set the price, Net or Gross, and VAT.
6. In the same section, choose **Carry unused quantity to the next period**, **Create invoice drafts automatically** and **Usage on invoices** (**One summary line** or **One line per entry**).
7. Under **Details**, add a **Reference** (PO number), a **Contract document** and, for a company with participants, the **Participant**. Click **Create engagement**.
   Nothing is sent or issued without you; automatic drafts still wait for you to issue them, and they need the Pro or Business plan.

## Log work on an engagement

Keywords: log work, log hours, time tracking, entry, delivery, stunden erfassen, timesheet
Pages: /engagements

1. Open the engagement from **Engagements**.
2. In its **Entries** card, click **Log delivery**. In the dialog, enter the **Quantity**, check the **Date** and **Performed by**, and add a **Note** ("What was done?"). Then click **Log** or press Enter; the dialog closes once the entry is saved. The **…** menu of an engagement's row in the list also has **Log delivery**.
3. Optionally write a **Client performance** note; the client sees it in the portal. On per-entry invoices you can also tick **Also print on the invoice line**.
4. Logged entries appear under **Entries**. Use the edit and delete icons to fix one; **Export CSV** downloads the log.
5. The **Current period** card shows what was used, what is left and the pace.
   Anything beyond what is left is saved as overage. If the engagement is done or the date is past its end, Helvetly asks first: click **Log anyway** to save it. An entry already on an invoice can't be deleted. You can also ask Heidi to log work; she shows what she will save and asks you to confirm.

## Invoice an engagement and send a service report

Keywords: invoice engagement, invoice upfront, invoice usage, arrears, advance, service report, leistungsnachweis, report
Pages: /engagements

1. Open the engagement and scroll to **Periods**.
2. Click **Invoice upfront** (Advance billing) or **Invoice usage** on a period. A draft invoice opens: check it and issue it.
3. The period's **…** menu has the other line style (**Invoice usage, one line per entry** or **one summary line**), **Download report** and **Send report…**.
4. In **Send report…**, check **To**, **Cc**, **Subject** and **Message**, then click **Send**.
   Invoicing needs Edit access to engagements and invoices. If part of an upfront period was not delivered, click **Issue a credit note?**.

## Renew, cancel, finish or delete an engagement

Pages: /engagements

1. Open the engagement and click its status badge next to the client name, or use the row's **…** menu on **Engagements**.
2. **Mark as done** closes an active or ended engagement; **Reopen** takes that back.
3. **Cancel engagement** ends it on the last day of the current period; **Resume** undoes that until the day comes.
4. **Renew** (in the engagement's **…** menu) starts a new one-off engagement of the same length the day after this one ends.
5. **Delete** removes the engagement with its log and periods.
   Only owners and admins can cancel, resume or delete, and an engagement with invoices can't be deleted. Renew is for one-off engagements. The tabs **Active**, **Ending soon**, **Behind pace**, **Needs invoicing** and **Ended** help you find engagements.

## Add an expense with a receipt

Keywords: expense, receipt, beleg, quittung, ausgabe, spesen, cost, supplier invoice, book expense
Pages: /expenses

1. Go to **Expenses** and click **New expense**.
2. Drop the receipt or click to choose it: PDF or photo, up to 25 MB each and up to 10 files. On a phone, tap **Take a photo**.
3. Leave **Read with AI** on to fill in the form from the receipt and click **Continue**, or click **Enter manually**.
4. Check **Details** (**Supplier**, **Receipt date**, **Category**, **What for**, an optional **Due date**), **Amounts** (**Incl. VAT** or **Excl. VAT**, **One amount** or **Items**) and **Input tax** (**Full**, **Partial** or **None**).
5. Under **Payment**, choose **Paid** or **Not paid yet**. If you paid it yourself, turn on **I paid this myself**.
6. Click **Save draft**, or **Save and book** when everything is complete.
   No receipt? Fill in **No receipt?** under **Notes** as a substitute receipt. To read a draft's receipt again, open it and click **Read again with AI**, tick what to take and apply it. Reading with AI needs the Pro or Business plan and your AI approval.

## Book, void or copy an expense

Pages: /expenses

1. Open a draft marked **Ready to book** and click **Book**. To book several, select them on **Expenses** and click **Book**.
2. To cancel a booked expense, open it, click **…** → **Void…**, enter a **Reason** and click **Void expense**. It stays on the **Void** tab.
3. To fix a booked expense, click **…** → **Duplicate**. A draft copy opens without receipt or dates; correct it, attach the receipt and book it.
4. Remove a draft with **Delete draft**. Booked expenses can't be deleted.
   Only owners and admins can void. Booked expenses and their receipts are locked and kept for 10 years. Nothing dated in a closed month can be booked or voided.

## Turn receipts into expenses automatically

Keywords: upload receipts, scan receipts, ai receipts, bulk receipts, read receipts, import expenses
Pages: /expenses

1. Go to **Expenses**, open the page's **…** menu and choose **Import receipts**, or drop the files onto the page. In **New expense**, adding several files and choosing **One expense per file** does the same.
2. Click **Process with AI**. AI reads each file into a draft expense.
3. Check the rows, edit any that need it, untick what you don't want and click **Import**.
4. The drafts wait on the **To review** tab. Open each one and click **Book**, or select them and click **Book**.
   This needs the Pro or Business plan and AI approved for you (see "Use Heidi"). It uses the monthly AI allowance for import and filing.

## Mark expenses paid or reimbursed

Keywords: mark paid, unpaid, reimburse, out of pocket, pay back employee, to reimburse, overdue expense
Pages: /expenses

1. Go to **Expenses**. The tabs **To review**, **Unpaid** and **To reimburse** show what needs action.
2. Select expenses and click **Mark paid** or **Mark unpaid**. This records today's date and a bank transfer. For another date or method, open the expense, click **Edit** and change **Payment**.
3. When the company has paid back an out-of-pocket expense, choose **Mark reimbursed** in its **…** menu, or edit it and fill in **Reimbursed on**. The member who paid is notified.
   Unpaid expenses past their due date show as overdue.

## Find, filter and export expenses

Pages: /expenses

1. Go to **Expenses**. The tabs are **All**, **To review**, **Unpaid**, **To reimburse** and **Void**. The figures at the top show this month's spending, what is unpaid or to reimburse, reclaimable input VAT and the top category.
2. Search by supplier, description, reference or #number. **Filters** has **Category**, **From** and **To** dates, **Currency**, **Min. amount** and **Max. amount**, and **Receipt**.
3. Click a column header to sort.
4. Choose **Export CSV** in the page's **…** menu for the current view, or on selected rows.
   Export CSV needs the Pro or Business plan.

## Manage expense categories

Pages: /expenses

1. Go to **Expenses**, open the page's **…** menu and choose **Expense categories**.
2. Click **Add category**. Enter the **Category name**, pick a **Group**, the **Account code** it books to and an optional **Default VAT rate**, then click **Save category**.
3. Click **Edit** to change one. **Archive** hides it from new expenses; turn on **Show archived** and click **Unarchive** to bring it back.
   Only owners and admins manage categories. They can also add one from an expense's **Category** field.

## Get expenses approved before they are booked

Pages: /expenses, /settings/approvals

1. An owner or admin turns it on in **Settings → Approvals**, under **Spending → Expenses**, with approver groups and an optional minimum total.
2. Open the draft expense and click **Submit for approval**. Approvers are notified.
3. Approvers find it under **Needs my approval** at the top of **Expenses**, open it and click **Approve**, or **Request changes** with a comment.
4. Once it is approved, click **Book**.
   Business plan. Whoever created the expense, or is paid back for it, can't approve it. Any edit starts the approval again. **Withdraw request** cancels a submission.

## Organize documents (upload, folders, move, star)

Keywords: documents, files, upload, folder, dokumente, ablage, move file, rename, star, storage
Pages: /documents

1. Go to **Documents** and click **Upload**, or drag files onto the page. Each file can be up to 25 MB. A file already in Documents shows **Already in Documents** and isn't added again. If the name is taken in that folder, choose **Keep both**, **Replace** or **Skip**.
2. To make a folder, click **Create → New folder**, or **+** next to **Folders** in the left panel. Right-click a folder for **Star**, **Rename**, **New folder inside** or **Move to Trash**.
3. Right-click a file, or several selected files, for **Preview**, **Download**, **Share…**, **Rename** (F2), **Move to…**, **Copy to…**, **Cut** (⌘X, then ⌘V in another folder) or **Move to Trash**. You can also drag files onto a folder. ⌘A selects everything shown.
4. The left panel has **All documents**, **Recent**, **Templates**, **Signatures**, your **Starred** folders, **Folders** and **Trash**. Right-click Recent, Templates, Signatures or Trash and choose **Add as tab** to keep it as a tab at the top.
5. To find files, use **Search all files**, **Filters** (Type, Year, Client, Kind, Uploaded, By me) and **Sort**. **Grid** and **List** switch the layout.
   You can also upload files on a client's **Files** tab; they are linked to that client. Uploading, moving and renaming need Edit access to Documents.

## Preview a file and see its details

Pages: /documents

1. In **Documents**, click a file to preview it. ← and → go to the previous or next file.
2. **Download** saves it. **More** has **Share…**, **Send for signature…**, **Rename**, **Move to…**, **Make a copy** and **Move to Trash**.
3. **Details** shows who uploaded it, its kind, size, location and dates, and its SHA-256 fingerprint under **Integrity**.
   A file marked **Business record** belongs to an invoice or expense. It stays in its folder and can't go to the Trash until the date shown.

## Let Helvetly file documents for you (Clients, Expenses and Tax Documents folders)

Pages: /documents

1. Helvetly keeps the folders **Clients**, **Expenses** and **Tax Documents** up to date: issued invoices and sent quotes go to **Clients › client › Invoices** or **Quotes › year**, receipts to **Expenses › year › category**, and files a client uploads in the portal to the client's **Documents › year**.
2. You can put files and your own folders inside them, but these folders can't be renamed, moved or deleted.
3. With AI allowed, each new upload gets tags. A file uploaded at **All documents** is also moved into a fitting folder, and a message says where, with **Undo**. The preview shows **Sorted by AI into …** with **Undo** too.
   AI filing needs the Pro or Business plan and your own AI approval (see "Use Heidi"). It uses the monthly AI allowance for import and filing.

## Choose where new uploads go (Just upload or AI smart grouping)

Pages: /documents

1. In **Documents**, open the folder you want and click **Upload**.
2. When the files are up, the **Uploaded … files** window opens. Click **Just upload** to put them in the folder you are in.
3. Or click **AI smart grouping**: Heidi proposes a folder and tags for each file. Untick any file that should stay where you are, then click **File … files**.
   This window appears only after you have approved AI. Closing it discards the uploaded files.

## Tidy up existing documents with AI (Organize with AI)

Pages: /documents

1. In **Documents**, open the folder to tidy, or stay at **All documents** to tidy everything.
2. Click **Organize with AI**, then **Suggest an organization**.
3. Check the **Proposed changes** and untick any you don't want. **Show the ones already in place** lists the files that stay.
4. Click **Apply … changes**. **Undo** in the message puts the files back.
   Nothing moves until you apply. This needs the Pro or Business plan and your AI approval, and it uses the monthly AI allowance.

## Add tags to a file or link it to a client

Pages: /documents

1. In **Documents**, click the file to open its preview.
2. Under **Tags**, click **Edit**, type a tag and press Enter. You can add up to 10 tags of your own.
3. Outlined tags are set by Helvetly from the file's record or filing, such as kind, client, number, date and **signed**. Kind, date, number and signed tags can't be removed or typed by hand.
4. Under **Clients**, click **+ Client** and pick a client; the file then shows on that client's page. Point at the link and click **×** to unlink it.
   A lock icon means a record keeps the file, so it can't be unlinked.

## See documents grouped by type, year or client (Group by)

Pages: /documents

1. In **Documents**, click **Group: Folders** above the files.
2. Pick **Invoices by year**, **Quotes by year**, **Receipts by year** or **By client**, or build your own under **Custom grouping** with **Add level** (type, year, client; up to three).
3. Click a group to open it. The breadcrumb goes back a level.
4. **Reset to folders** shows your folders again.
   A grouping is only a view: no file moves. Helvetly remembers your last choice.

## Download many files as a ZIP

Pages: /documents

1. Open the folder, group or filtered view you want and choose **Download as ZIP** in the page's **…** menu. In a grouped view you can also right-click a group and choose **Download all (ZIP)**.
2. A small ZIP downloads at once. A bigger one is prepared in the background; a notification tells you when it's ready, and it stays available for 7 days.
   One ZIP holds up to 1000 files and 500 MB. For a few files, select them and choose **Download**.

## Turn a stored file into records (Extract with AI)

Pages: /documents

1. In **Documents**, right-click up to 25 files and choose **Extract with AI**, or click **Extract with AI** in a file's preview.
2. Review what Heidi found, untick what you don't want and click **Import**.
   Nothing is saved until you import. This needs the Pro or Business plan and your AI approval. The page's **…** menu also has **Import invoices, contracts…**.

## See how much storage you use

Pages: /documents

1. Go to **Documents**, click **All documents** and clear any search or filter.
2. **Storage overview** at the top shows the space used of your plan's total, split by file kind, and how much the Trash holds.
   Files in the Trash count until they are deleted for good. For more space, see "Choose or change a plan".

## Restore or permanently delete files (Trash)

Keywords: trash, deleted files, restore, recycle bin, papierkorb, delete forever, empty trash
Pages: /documents

1. Go to **Documents** and click **Trash** at the bottom of the left panel.
2. Select items and click **Restore** to put them back where they were.
3. Owners and admins can also click **Delete forever**, or **Empty Trash** to remove everything.
   Items are deleted for good 30 days after they were moved to the Trash. A folder goes with everything inside it. Business records stay until their keep-until date.

## Make a template and fill it for a client

Keywords: template, vorlage, contract template, letter, offer, fill template, generate document, mail merge
Pages: /documents

1. Upload the contract or letter as a PDF in **Documents**. Export it from Word or Google Docs as a PDF first.
2. Click **Templates** in the left panel, then **New template**. Or right-click the PDF and choose **Make a template…**.
3. Go through **Document** (the PDF, a name and a description) and **Signing** (**No signatures** or **Ask for signatures**, and who signs).
4. Under **Place fields**, drag client data, custom fields and signature fields onto the page. Select a field to change its font size and alignment, or turn on **Auto-fit**. Click **Save**.
5. To use it, click **Create → Document from template…**, choose **Use template** in the template's menu, or click **Prepare document** on a client.
6. Under **Template & client**, pick the template, the **Document type** and the client. Under **Fill in**, check the details and the **Document title**.
7. Under **Send**, choose one: **Save to Documents**, **Email it to the client** or **Send for signature**. For email or signature, write the message in the last step.
   The document is always saved to Documents. The template's menu also has **Edit template**, **Rename**, **Duplicate**, **Download source PDF** and **Delete**; deleting a template keeps the documents made from it. Templates need the Pro or Business plan.

## Send a PDF for signature

Keywords: signature, e-signature, sign, unterschrift, sign pdf, signing, docusign, remind signer, revoke
Pages: /documents

1. In **Documents**, click **Create → PDF for signature…**, or right-click a PDF and choose **Send for signature…**. In **Signatures**, use **Send for signature**.
2. Under **Document**, choose **A PDF** (pick one, or **Upload PDF**) or **From a template** (pick the template and client, then check **Fill in**).
3. Under **Signers**, click **Add signer** and type a name or email, or pick a client's contact or a team member. Set the **Signing order** (**Everyone at once** or **One after another**) and **Expires after**.
4. Under **Place fields**, drag each signer's fields onto the pages. Every signer needs a signature field.
5. Under **Message**, enter the **Title** and the email text for the signers.
6. Under **Review & send**, check everything and click **Send for signature**.
7. Follow progress under **Signatures**, where you can filter by status. Open a request for **Send reminder**, **Revoke**, **Download signed PDF** and the **Audit trail**.
   Signers need no account: they tick **I agree to sign electronically**, fill each **Sign here** field and click **Finish**, or **Decline**. When everyone has signed, the signed PDF with a certificate is saved next to the original and emailed to everyone. A sent request can't be edited, only revoked. Up to 10 signers. It is a simple electronic signature, not a qualified one. Signatures need the Pro or Business plan, which also sets a monthly number of requests.

## Import records with AI (clients, products, engagements, invoices, quotes, expenses)

Keywords: import, ai import, migrate, spreadsheet, csv, excel, bulk upload, bring data, from old system
Pages: /clients, /products, /engagements, /invoices, /quotes

1. On **Clients**, **Products & services**, **Engagements**, **Invoices** or **Quotes**, choose **Import** in the page's **…** menu, or drop files anywhere on the page. For expenses, use **Import receipts**. For a mix of files, use **Import invoices, contracts…** in **Documents**. To import invoices for one client, open the client and click the arrow next to **New invoice** → **Import invoices**.
2. Drop spreadsheets, PDFs, photos, Word or text files, or a ZIP of them, then click **Process with AI**. One import takes up to 25 files of 25 MB each, 95 MB in all; a ZIP may hold up to 250 files.
3. Review the rows found. Click a row to fix it, untick rows you don't want, and choose a client for rows that need one.
4. Click **Import N**. If invoice numbers already exist, choose **Overwrite** or **Skip** for each row. Then click **Done**.
5. An unfinished import waits for you: **Continue import**, **Start a new one** or **Discard**.
6. You can also attach files in Heidi and pick "Import as". The import drawer then opens with those files.
   AI import needs the Pro or Business plan, and each member approves AI use for themselves once per workspace. It uses the monthly AI allowance for import and filing. If your old system already declared VAT for imported invoices, close those months in **Books → Closing** first; Helvetly offers to close them after the import.

## Set up company details (name, legal form, address, VAT)

Keywords: company settings, company details, seller, legal form, Rechtsform, GmbH, AG, Einzelunternehmen, sole proprietor, address, UID, registration number, logo, IBAN, QR-IBAN, bank, VAT registered, MWST
Pages: /settings/company

1. Go to **Settings → Company** (⌘, or Ctrl+, opens Settings; Company is the tab after Workspace).
2. Fill in **Company**: name, **Legal form** (from the forms of your country), business registration number, address, email and phone. Invoices, quotes, payroll, e-invoices and the client portal all use these details.
3. Under **VAT**, turn on **Registered for VAT**, then add your UID with MWST, the default rate and whether prices are entered net or gross.
4. In **Settings → Documents → Bank details**, enter your **IBAN** and bank.
5. When the checklist shows **Ready to issue invoices**, you're done.
   Owners, admins and members with Edit on invoice settings can change these; others see them read-only.

## Charge US sales tax (Stripe Tax, for US companies)

Pages: /settings/company, /invoices

1. Set your company's country to United States in **Settings → Company**. The **Sales tax** section then appears.
2. Click **Connect Stripe** and finish Stripe's onboarding; **Continue in Stripe** picks it up again.
3. When it shows **Connected**, add your head office and **State registrations**, or use **Manage tax settings and registrations in Stripe**.
4. Make invoices with VAT off. A draft shows a **Sales tax** estimate; Stripe Tax calculates the exact tax per state, county and city when you issue it, and records it in your Stripe Tax reports. The PDF shows a row per jurisdiction.
5. **Disconnect** stops this for new invoices.
   Only owners and admins connect Stripe. A US company's invoices carry no VAT, and its tax number is the **EIN**. Corrections and prepayment deductions are not available with sales tax. "Not available on this server" means this installation has no Stripe setup.

## Set up document settings (numbering, payment methods, defaults, dunning)

Keywords: invoice settings, numbering, number format, footer, defaults, payment terms, Revolut, QR bill, e-invoice address, instalments, dunning
Pages: /settings/documents, /settings/invoices

1. Go to **Settings → Documents**, or **Document settings** in the **Invoices** page menu.
2. Upload a **Logo** and enter **Bank details**, then under **Payment methods** turn on **Swiss QR bill** and/or **Revolut**. Under **Electronic invoicing**, add the e-invoice address your provider registered.
3. Under **Numbering**, pick a **Number format** usual in your company's country (for example 2026-001 in Switzerland or INV-0001 in the US), or choose **Custom format** and build your own from text and placeholders: {YYYY} or {YY} (year), {MM} (month), {DD} (day), {TYPE} (the document type code) and a running number from {N} to {NNNNNN} (1 to 6 digits, zero-padded). The running number is required. With a year in the format it restarts every year; without one it never restarts. **Next numbers** shows what each type gets next. After importing invoices into a new workspace, the welcome offers to keep numbering like them.
4. To change what {TYPE} prints (INV, PP, DN, COR, CN, PF, SB, Q, C), click the cog **Document type codes** beside the format, edit the codes and click **Save**. Numbers already issued keep theirs.
5. Set **Defaults** (currency, **Document language**, **Payment terms**, **Show phone in the footer**, **Show email in the footer**), **Instalments**, **Dunning**, **Header** and **Footer**. Each section has its own **Save**.
   Owners, admins and members with Edit on invoice settings can change these; others see them read-only. Numbers are given at issue, without gaps. Invoices, credit notes, proforma and self-billed invoices each have their own series. The currency can't change once an invoice is issued or an expense booked.

## Add your signature for contracts

Keywords: contract signature, my signature, sign contracts, unterschrift, place of signing, signature image, document settings
Pages: /settings/documents

1. Go to **Settings → Documents**.
2. Under **Your signature for contracts**, click **Add signature** or **Change signature**, then draw, type or upload it, and set the **Place of signing** (your workspace's city by default).
3. Contracts you create from quotes then print it on your side with the place and the date; the client signs alone. It is yours only: nobody else in the workspace sees or uses it.

## Require approval before documents are issued, sent or booked (approvals, approver groups)

Keywords: approval, approve, approver, four-eyes, Vier-Augen-Prinzip, sign-off, review before issuing, approval groups, needs my approval, reject
Pages: /settings/approvals

1. Go to **Settings → Approvals** (owners and admins, on the Business plan).
2. Under **Approver groups**, create groups such as Accountants or Management and add team members to them.
3. Each document type has its own policy: **Invoices**, **Credit notes**, **Debit notes** and **Corrections** (before issuing), **Quotes** (before sending; a revised quote needs approval again) and **Expenses** (before booking). Turn it on, optionally only from a minimum total, and add who must approve: at least a number of people from a group, or from anyone who can see those documents (expenses for the **Expenses** policy, invoices for the others). Every rule must be met.
4. A draft then shows **Submit for approval** instead of **Issue** or **Send**. Approvers are notified and find it under **Needs my approval** on the **Invoices**, **Quotes** or **Expenses** page. They click **Approve**, or **Request changes** with a comment and **Send back**. Once approved, the author (or anyone who can edit those documents) issues, sends or books it.
   The author never approves their own document, one person counts once, and any change to the draft ends the request so it is submitted again. **Withdraw request** cancels a submission. Every step is kept in the audit log.

## Client emails: text, footer and automatic emails

Keywords: email template, email text, send by email, subject, message, wording, invoice email, quote email, credit note email, email footer, signature, automatic emails, payment confirmation, portal invitation, session reminders, turn off emails
Pages: /settings/emails

Helvetly writes every email to your clients in the client's language; the wording cannot be changed in Settings.

1. To change the text of one email, open the document and click **Send by email**. The dialog opens with the subject and message filled in; change them before you click **Send**. The change applies to that email only.
2. To turn an automatic email on or off, go to **Settings → Client emails**. Under **Automatic emails** each one has a switch: payment confirmations, instalment invoices when issued, instalment reminders, reminders for overdue invoices and session reminders. Their timing (reminder days, reminder steps, reminder times) stays on its own page, linked from each row.
3. On the same page, under **Replies to client emails**, set the **Reply-to email for client emails**, and an optional **Email footer**: up to 4 lines of plain text shown under every email, after your company details.
   Portal invitations are never sent automatically: you send them from the client. Only owners and admins change the footer, the reply address and the session switch; the invoice switches need Edit on invoice settings.

## Close a month (month-end close, periods)

Keywords: close period, close month, month-end, lock books, periods, abschluss, reopen month, accounting period
Pages: /books, /settings/periods

1. Go to **Books → Closing**. Each month shows the invoices issued and expenses booked in it, and a warning when drafts are still dated in it.
2. Click **Close through …** at the top to close every open month up to the latest one that ended (the arrow beside it picks an earlier month), then confirm. Each ended month's **…** menu also has **Close** for that month alone.
3. To make changes again, open the month's **…** menu, choose **Reopen**, and give a reason; it is kept in the audit log.
   While a month is closed, nothing dated in it can be issued, paid, voided or booked. Owners and admins can close or reopen months, and so can members with Edit on period closing.

## View the audit log

Keywords: audit log, audit trail, history, who changed, compliance, protokoll, financial events
Pages: /settings/audit-log

1. Go to **Settings → Audit log**. The tab is shown to owners, admins and members with View on the audit log.
2. Scroll through every financial event in order, with who did it. Click **Load more** for older entries.
3. Search by number, person or text, or use **Type**, **Person** and **Date**. Click an entry to see what was recorded and its **Technical details**.
4. **Export CSV** at the top right downloads the log.
5. A check at the top confirms the chain is intact, or shows where it broke.
   Entries can never be changed or removed. Export needs the Pro or Business plan.

## Prepare the Swiss VAT return (MWST, ESTV, eCH-0217)

Keywords: VAT return, MWST, mehrwertsteuer, ESTV, abrechnung, eCH-0217, tax return, net tax rate, saldosteuersatz
Pages: /books/vat-return, /settings/vat-return

1. Go to **Books → VAT return**. The tab shows only when your company is registered for VAT.
2. Under **How you settle VAT**, click **Edit** and set the **Method** (effective or net tax rate), the **Return period** and the **Basis** (**Agreed consideration** or **Received consideration**). With net tax rates, click **Add a rate** for your approved rates. Click **Save**.
3. The **To file now** card shows the latest period that ended. **Periods** lists earlier ones; click one to see all its figures and any warnings.
4. Click **Export ESTV file (XML)** to get the eCH-0217 file. **More exports** has **PDF summary** and **CSV**.
5. In the ESTV ePortal, open MWST-Abrechnung pro → Import and upload the file.
   Figures come from issued invoices and booked expenses. Helvetly does not submit the return for you. The VAT return needs the Pro or Business plan. Owners, admins and members with Edit on VAT return can change the settings.

## See the ledger and export it for your accountant (Saldenliste, Hauptbuch, Treuhänder)

Keywords: ledger, saldenliste, hauptbuch, buchhaltung, trial balance, general ledger, kontenplan, chart of accounts, treuhänder, accountant, banana, bexio, abacus, journal export
Pages: /books/ledger, /settings/ledger

1. Go to **Books → Ledger**. The **Saldenliste** lists every account with **Opening**, **Debit**, **Credit** and **Closing**. Choose the **Year** and **Period**.
2. Click an account to see its **Hauptbuch**: every posting with the **Contra** account and a running **Balance**.
3. Click **Export** and choose **Banana**, **bexio**, **Abacus** or **CSV** to download the journal of the period for your Treuhänder. Banana takes only your base currency, so other currencies are skipped. A US company also gets **QuickBooks: invoices**, **QuickBooks: expenses as bills** and **1099 summary**.
4. To change which account a posting uses, click **Accounts**, choose a **Chart** (your country's chart by default; choosing another replaces the numbers), change numbers in that chart's format and click **Save changes**.
   The ledger is calculated from your invoices, payments and expenses, so changing an account also changes past periods: export closed periods first. Self-billed invoices and expenses without a category are listed as not in the ledger. Ledger exports need the Pro or Business plan. Owners, admins and members with Edit on ledger can change the accounts.

## Create or switch workspaces

Keywords: workspace, new workspace, switch company, add workspace, second company, mandant, firma wechseln
Pages: /welcome

1. Click the workspace name at the top left of the sidebar.
2. To switch, pick another workspace from the list.
3. To create one, click **Add workspace**, enter a **Name** and click **Create workspace**. The welcome opens for it.
   You are its owner. Each workspace has its own members, data and plan.

## Join a workspace you were invited to

Pages: /invite

1. Open the invitation link from the email, or the link someone sent you.
2. Sign in with the email address the invitation was sent to.
3. Click **Accept**. The workspace is added to your account and opens.
4. To move between workspaces later, click the workspace name at the top left.
   A link works for 7 days. If you are signed in with another address, click **Sign out** and sign in with the invited one. A used, withdrawn or expired link needs a new invitation.

## Rename a workspace, or change its time zone or logo

Keywords: rename workspace, workspace name, time zone, timezone, zeitzone
Pages: /settings/workspace

1. Go to **Settings → Workspace**.
2. Change the **Workspace name** and/or **Time zone**.
3. Click **Save**.
4. Under **Workspace logo**, click **Choose file** (later **Replace** or **Remove**): PNG, JPG, WebP, SVG or GIF, up to 2 MB. It shows next to the workspace name in the sidebar and at the top of your client emails. The logo on invoices and quotes is separate, in **Settings → Documents → Logo**.
   Only an owner can rename the workspace. Owners and admins can change the time zone and the logo. The time zone sets today's date, due dates and engagement periods; issued invoices keep their dates.

## Change how numbers and dates are written

Pages: /settings/workspace

1. Go to **Settings → Workspace**.
2. Under **Name and time zone**, pick a region in **Number and date format**, or **Automatic (browser)** to follow each person's browser.
3. Click **Save**. Everyone in the workspace then sees amounts and dates written that way.
   Only owners and admins can change it. Each person keeps their own interface language, and PDFs and emails keep their own format.

## Change the client portal address or turn the portal off

Pages: /settings/workspace

1. Go to **Settings → Workspace → Client portal address**.
2. Edit the part after /w/ (3 to 32 lowercase letters, digits and hyphens). Once it shows **Available**, click **Save**. Old addresses keep working and lead to the new one.
3. Use the copy icon to copy the address for your clients.
4. To close the portal for every client, turn off **Client portal** and confirm with **Turn off**. Everyone is signed out, nobody can sign in and no invitations go out. Each client's own portal switch is kept.
   Owners and admins only. The client portal comes with the Business plan.

## Show the client portal on your own domain

Pages: /settings/workspace

1. Go to **Settings → Workspace → Client portal address → Your own domain**.
2. Enter a subdomain you own, such as portal.yourcompany.com, in **Domain** and click **Add domain**.
3. Where your domain's DNS is managed, add the two records shown (CNAME and TXT), using **Copy name** and **Copy value**.
4. Helvetly checks by itself: **Waiting for DNS**, then **Issuing certificate**, then **Active**. **Re-check** checks now. Finish by the date shown, or the domain is released.
5. **Remove** switches clients back to the Helvetly address.
   Owners and admins, on the Business plan, and only when this installation offers custom domains. Keep the CNAME record; the TXT record can go once the domain is active.

## Delete a workspace

Keywords: delete workspace, remove workspace, close company, workspace löschen
Pages: /settings/workspace

1. Go to **Settings → Workspace**. This is for owners only.
2. Under **Delete workspace**, start the deletion.
3. Type the workspace name to confirm, then click **Delete workspace**.
   Everyone loses access at once and a paid plan is cancelled without a refund. The owner who deleted it can bring it back, with its members, within 30 days (see "Restore a deleted workspace"). After that its data is removed.

## Invite a team member

Keywords: invite, member, team, add user, colleague, accountant, invitation, einladen, benutzer
Pages: /members, /invite

1. Go to **Members** and click **Invite member**.
2. Enter their **Email**.
3. Under **How to invite**, choose **By email** or **By link** (you share the link yourself).
4. Pick a **Role**: Owner, Admin or Member. For a Member, set their **Access**: Read only, Full access or Custom. Custom sets No access, View or Edit per area, with each settings page its own area: invoice settings, VAT return, ledger, period closing, audit log, workspace, billing and API & MCP. The audit log, workspace, billing, members and API & MCP stop at View; View of API & MCP lets them create and use personal tokens.
5. Click **Send invitation** or **Create link**. Open invitations are on the **Invited** tab, where you can resend or revoke them.
   Only owners and admins can invite. A link works for 7 days, and only for someone signed in with that email address. Access to **Employees and payroll** is set separately, and only the owner changes it.
   Plans are priced per person: on a per-person plan the invite dialog shows what the new member adds (for example "Adds CHF 49 / month incl. VAT"). The cost starts when the invitation is accepted, prorated for the rest of the billing period. Free includes one person, so inviting needs a paid plan.

## Change a member's role or access, or remove them

Keywords: role, permissions, access, scopes, admin, change role, remove member, leave workspace, rechte
Pages: /members

1. Go to **Members** and open the row's **Actions** (…) menu. Use the search box and **Filters** (role) to find people.
2. Pick a new role. Owners can give any role; admins can make someone Admin or Member, but can't change or remove an owner.
3. For a Member, choose **Change access…** and set each area to **No access**, **View** or **Edit**.
4. To take someone out, choose **Remove from workspace**. To leave yourself, choose **Leave workspace**.
5. The **Invited** tab has **Resend**, **Copy link** and **Revoke** for open invitations.
   Managing members and billing stays with owners and admins. The last owner can't leave.
   On a per-person plan, removing someone or leaving lowers the price from then on; the unused part of the period is credited on the next invoice.

## Choose or change a plan (billing, trial, limits)

Keywords: billing, plan, subscription, trial, upgrade, pricing, per person, per seat, per user, team size, abo, limit reached, read-only, cancel subscription, promotion code, invoice from helvetly
Pages: /settings/billing, /settings/billing/plans, /choose-plan, /activating

1. Go to **Settings → Billing**. **Plan & billing** shows your plan, its price and what happens next, **Usage** against the plan's limits, **AI tokens**, your **Payment method** and Helvetly's **Invoices** to you (each as PDF).
2. **Free** includes one person. **Start 14-day free trial** tries **Pro** for up to two people; a card is required. When the trial ends without a paid plan, Free applies. Existing records stay; adding beyond Free's limits needs an upgrade.
3. To change plan, click **Upgrade to …**, **Change plan** or **Compare plans**. Pick **Monthly** or **Yearly**, then the plan's button. **Compare every feature** shows the full table. The base price includes one person on Basic, two on Pro or five on Business; each extra person adds the plan's extra-person price.
4. For a discount, click **Have a promotion code?** above the plans, enter it and click **Apply**, then choose the plan.
5. You pay in Stripe. Back in Helvetly, **Activating your plan…** shows until Stripe confirms; click **Check again** if it takes long.
6. **Manage billing** opens Stripe to change the card, see invoices or cancel. **Update** or **Add card** under **Payment method** opens it too.
   Only owners and admins change the plan. An upgrade is charged now, prorated; a downgrade starts when the paid period ends, and **Keep …** cancels it. A new workspace chooses a plan, or **Continue with Free**, right after the welcome. The card under the sidebar shows the trial countdown, a failed payment or a plan ending.

## Buy more AI tokens

Pages: /settings/billing

1. Go to **Settings → Billing** and find **AI tokens**. **Heidi** (chat and writing with AI) and **AI automation** (import, document filing, audits and contracts) each have their own monthly tokens.
2. Click **Buy tokens** next to the one running out, or **Buy more** where Helvetly says the AI budget is used up this month.
3. **Choose a pack** and click **Continue to payment**. After paying in Stripe, the tokens are added in a moment.
   Owners and admins only, on Pro or Business, not during the trial. A pack lasts 3 months and is used once the plan's monthly tokens run out, the soonest-expiring pack first. On other plans, **Buy more** opens the plans.

## Update your profile

Keywords: profile, name, avatar, my account, account settings, personal settings
Pages: /account, /settings/security

1. Click your name at the bottom left, choose **Settings**, then the **Account** tab.
2. Under **Profile**, change your **Full name** and click **Save**.
3. To add a photo, click **Upload photo**, choose a PNG, JPEG or WebP image, drag and zoom it, then click **Save photo**. **Change photo** replaces it; **Remove** deletes it.
   Your email is your sign-in address and can't be changed. Without your own photo, your Google picture (if Google is connected) or your initials show. Your profile is the same in every workspace.

## Change the language of Helvetly

Keywords: language, change language, switch language, interface language, sprache, langue, lingua, taal, språk, jazyk, język, translate, english, german, deutsch, french, italian, dutch, swedish, czech, polish, number format, date format
Pages: /account, /settings/workspace

1. Click your name at the bottom left, choose **Settings**, then the **Account** tab.
2. Under **Language**, click **Change** and pick English, Deutsch, Français, Italiano, Nederlands, Čeština or Svenska. The page reloads in it. The sign-in page has the same language button.
   The language is kept in this browser, so set it again on another device. Invoices, quotes and client emails do not follow it: each uses its client's document language.
3. Owners and admins set how amounts and dates are written in **Settings → Workspace → Number and date format** (see "Change how numbers and dates are written").
4. Or ask Heidi ("switch to German", "Sprache auf Französisch"): she answers with a button for that language, which does the same as **Change**.
   The interface has these seven languages only. Heidi answers in the language you write in, also in one the interface does not have, such as Polish.

## Manage sign-in methods and passkeys

Keywords: sign in, login, passkey, google login, password, face id, touch id, email code, connect google
Pages: /account, /settings/security

1. Go to **Settings → Account → Sign-in methods** (click your name at the bottom left, then **Settings**, then the **Account** tab).
2. **Email code** sends a 6-digit code to your email. There are no passwords.
3. Connect **Google** for one-click sign-in, or click **Disconnect** to remove it.
4. Under **Passkeys**, click **Add passkey** to sign in with your fingerprint, face or device PIN. Remove a passkey with its remove icon.
   **Connect** for Google appears only when this installation has Google sign-in set up. Passkeys need a browser that supports them.

## Turn on two-factor authentication (2FA) in your account

Keywords: 2FA, two-factor, authenticator, TOTP, security, recovery codes, zwei-faktor
Pages: /account, /settings/security

1. Go to **Settings → Account → Two-factor authentication** and click **Turn on**.
2. Scan the code with an authenticator app such as 1Password, Google Authenticator or Authy.
3. Type the 6-digit **Code from the app** and click **Turn on**.
4. Save your recovery codes. Each one signs you in once if you lose your phone.
   To turn it off, click **Turn off** and enter a code from the app or a recovery code. Recovery codes are shown only once.

## See and end active sessions

Keywords: sessions, devices, sign out everywhere, logged in devices, log out other devices, security
Pages: /account, /settings/security

1. Go to **Settings → Account → Active sessions**.
2. Check the browsers and devices signed in to your account.
3. Click **Sign out** next to a session, or **Sign out of all other sessions**.
   To sign out of the current browser, click your name at the bottom left → **Log out**.

## Connect Claude or your own scripts (API tokens, MCP, API)

Keywords: api, api token, access token, personal access token, mcp, claude, chatgpt, integration, automation, openapi, developer, zapier, script
Pages: /developers, /settings/api

1. Click **API & MCP** in the sidebar (under **Ask Heidi**) and click **Create token**.
2. Give it a name, choose its access (**Read everything**, **Full access**, or **Custom** to tick Read and Write per area such as Clients or Invoices) and an expiry (30 days, 90 days, 1 year or never). The panel shows what the token can do before you create it.
3. Copy the token right away. It is shown only once.
4. Use it as `Authorization: Bearer <token>`: with the API (see **API reference**, where **Try in Playground** on each operation sends a real request with a token you paste), or in an AI tool: **Connect an AI assistant** on the same page has ready-to-paste setups for Claude Code, Claude Desktop and Cursor.
   A token acts as you, with your permissions, in the workspace where you created it. Revoke it with its revoke icon when you no longer need it. New tokens need the Basic, Pro or Business plan (tokens you already have keep working on Free), and members need View on API & MCP.

What a token can do: read and change clients and contacts, invoices (drafts, issue, send, PDF, e-invoice XML, payments, refunds, void, credit notes, reminders), quotes, instalment plans, expenses and receipts, documents and folders, engagements and their delivery log, products and services, and the books (periods, audit log, VAT return, ledger). It can never manage members, invitations, billing, API tokens, your account or the workspace itself, and it cannot use Heidi.

## Delete your account

Keywords: delete account, close account, remove me, konto löschen, gdpr delete
Pages: /account

1. Go to **Settings → Account → Delete account**.
2. Type your email to confirm and click **Delete account**.
   You leave every workspace and are signed out everywhere. This can't be undone. Transfer ownership, or delete workspaces where you are the last owner, first.

## Restore a deleted workspace

Pages: /account

1. Click your name at the bottom left, choose **Settings**, then the **Account** tab.
2. Under **Deleted workspaces**, click **Restore** next to the workspace. It opens again with its members.
   Only the owner who deleted it can restore it, within 30 days of deleting; after that its data is removed for good. The section shows only while something can be restored.

## Manage notifications

Keywords: notifications, bell, email notifications, alerts, unread, mark as read, digest
Pages: /notifications, /settings/notifications, /account/notifications

1. Click **Notifications** in the sidebar to open the bell. Filter it with **All**, **Needs you** or **Updates**, or click **View all notifications** for the full page.
2. On the Notifications page, click **Mark all as read**, or **Mark as read** / **Mark as unread** on one item.
3. To choose what reaches you, go to **Settings → Notifications** (or **Preferences** on the Notifications page). Switch **Email** and **Bell** on or off per event (a group's box sets the whole group), then click **Save**.
4. Owners and admins also set the **Workspace roundup email**: **Off**, **Daily**, **Weekly**, **Every two weeks** or **Monthly, on the 1st**, plus the **Roundup day**. It saves at once.
   Your choices are yours alone. Each notification email has a link to stop emails of that kind. The roundup email needs the Pro or Business plan.

## Export your data

Keywords: export, backup, download data, data export, zip, json, csv, gdpr, datenexport
Pages: /settings/workspace, /account

1. To export a whole workspace (owners only), go to **Settings → Workspace → Export all data** and click **Download export**. You get a ZIP of the workspace's business records (with CSV for invoices, credit notes and quotes), documents in their folders with the saved PDFs, and basic settings.
2. To export your personal data, go to **Settings → Account → Your data** and click **Download my data** (JSON).
3. For lists, use **Export CSV** in the page menu or on selected rows of Clients, Invoices, Quotes, Products & services and Expenses.
   The workspace export and Export CSV need the Pro or Business plan. Large workspaces take a while.

## Use Heidi, the assistant

Keywords: heidi, assistant, ai, chat, ask, chatbot, openai, consent, allow ai, withdraw ai approval, revoke ai consent, token budget, ai allowance, what can heidi do
Pages: /account

1. Press ⌘J (Ctrl+J) or click **Ask Heidi**. Ask in your own language and include the client, record or date range when relevant. For example, “What was our latest issued invoice?” returns the invoice from this workspace.
2. Heidi looks up permitted records such as clients, invoices, quotes, expenses, documents and sessions, and does what the API & MCP can do: for example create a credit note (also for a percent or an amount), record a payment or refund, void an invoice, send a reminder, create an expense or book a session. For a change, review the proposed operation, its values and amounts before confirming. If something is not allowed, Heidi says why: your role, the plan, a closed period or a pending approval. The same permissions, plan limits and approval rules apply as on the corresponding page. When Heidi offers a button for the current screen, you choose whether to activate it.
   Heidi also does what you would otherwise click: ask her to switch the interface language or the theme (light, dark, system), show or hide the sidebar, open a page or a record by its number ("open invoice 2026/IN/020"), a filtered list ("show overdue invoices"), a new record's form ("new expense") or an import ("import clients"). Her answer has a button for it; nothing happens until you click it, and a change to your data still goes through the confirmation card. Passwords, passkeys, two-factor authentication, payment cards and deleting an account or a workspace stay with you: Heidi tells you where to click.
3. Add up to four PDFs, images, text or CSV files, Word documents (.docx) or Excel workbooks (.xlsx) per message, up to 8 MiB each. Heidi can also read a supported file already in Documents when you ask. To import records from attached files, ask Heidi to import them, in your own words. Employee and payroll records are excluded from AI lookups.
4. Each member approves model use for themselves in the current workspace (**Approve and continue**) before requests go to the AI provider. Without approval Heidi cannot answer: she understands your messages only through the AI model, and says so with a link to approve it. The footer shows the chat token allowance, which is separate from AI import and filing.
   To withdraw it, go to **Settings → Account → AI approval** and click **Withdraw approval**. Heidi's AI answers, AI import, reading receipts and automatic filing of your uploads then stop for you in this workspace; nothing already processed is undone, and you are asked again before your next AI use.
5. **Chats** lists your earlier chats and searches them; the search icon finds words in the open chat. **New chat** starts a conversation with its own history. **Max view** widens the panel, or drag its edge. **Stop** ends an answer.
6. Right-click a message for **Quote in reply**, **Copy message** or **Copy as Markdown**, or select text and click **Quote**.
7. **Settings → Account → Heidi memory** shows your frequently used topics in this workspace. They personalise **Try asking** across chats. Clear memory or switch learning off there.
   Heidi comes with the Pro and Business plans and needs AI on this installation.

## Write or improve text with AI

Pages: /products, /clients, /engagements, /expenses, /quotes, /scheduling

1. In a description or message field, such as a product description or an email message, click **Write with AI**.
2. Type what Heidi should write, or pick **Write a draft** for an empty field. For existing text, pick **Improve**, **Shorter**, **More formal**, **Friendlier** or **Translate to …**.
3. Refine the suggestion by typing more, or click **Use this** to put it in the field. **Undo** in the message that follows brings your text back.
   Nothing changes until you click **Use this**. It needs Heidi (Pro or Business) and your AI approval, and uses Heidi's monthly AI tokens.

## Get help or send feedback

Keywords: help, feedback, support, report bug, problem, feature request, suggestion, contact support, screenshot
Pages: /

1. Click your name at the bottom left and choose **Help & feedback**, press `H`, or use Quick Actions.
2. For a how-to question, click **Ask Heidi** at the top: Heidi's panel opens.
3. To tell the team something, choose **Report a problem** or **Suggest an idea**.
4. Write a **Description**. Optionally add **Screenshots** (drop, paste or browse): up to 5 PNG, JPEG or WebP images, 5 MB each.
5. Click **Send feedback**.
   Your account, workspace and the page you are on are included, but your screen is not recorded. Remove any private information from screenshots first.

## Read the dashboard

Keywords: dashboard, home, overview, key figures, cash flow, needs attention, start page
Pages: /

1. Click **Dashboard** at the top of the sidebar (**Home** on a phone). It opens after sign-in.
2. **Key figures** show what is outstanding and overdue, what was paid, the collection rate and this month's spending. Pick the period with the date button at the top: **This month**, **Last month**, **This quarter**, **This year** or **Last 12 months**.
3. **Cash flow** shows invoice payments and refunds against paid expenses. Switch between **30D**, **90D** and **12M** and pick the currency. **Year over year** compares this year with earlier ones.
4. **Needs attention** lists what to do next: VAT returns, months to close, missing company details, overdue invoices, instalments, refunds and invoices due soon. Click **View all** for everything.
5. **Spending by category**, **Today** (sessions) and **Engagements** show more. **New invoice** starts an invoice.
   You only see the cards your access allows. The period is remembered in this browser.

## Show, hide or reorder dashboard cards

Pages: /

1. On the **Dashboard**, click **Customize**.
2. Tick the cards to show. Use the arrows to reorder them, or drag a card by the grip at its top left.
3. **Reset layout** brings back the default.
   The layout is kept for you in this workspace, in this browser only.

## Check your records with the AI Audit

Pages: /

1. On the **Dashboard**, click **AI Audit**.
2. Choose **Full audit**, or **Choose areas** and tick what to check, such as **Invoices and amounts**, **Payments and bank**, **Expenses and receipts** or **Tax documents**. Click **Start audit**.
3. The audit compares your records with their original files. **Pause audit** stops it and **Continue audit** goes on later; the button shows the progress.
4. Findings are grouped by severity (**Critical**, **High**, **Medium**, **Low**) and area. Open a group to see the records and click through to them.
   Business plan, 10 audits a month. It needs your AI approval and uses the AI automation allowance. The audit only points to records; it never changes them.

## See your year in statistics

Keywords: statistics, stats, yearly, annual, year, revenue, turnover, profit, result, top clients, suppliers, ageing
Pages: /statistics

1. Click **Dashboard** in the sidebar, then the **Statistics** tab at the top.
2. Pick the year with the **Year** button. The top shows **Revenue**, **Expenses** and the **Estimated result**, each compared with the year before.
3. Below come **VAT to pay**, **Month by month**, **Where money comes from**, **Main clients**, **Where money goes**, **Main suppliers** and **Unpaid invoices by age**.
4. In **Month by month**, click **Show the figures** for a table of every month; **Hide figures** returns to the chart.
   Revenue is without VAT and less credit notes, by invoice date; expenses are booked business expenses only, never private deductions. The result is an estimate before your accountant closes the books. You only see the figures your access allows.

## Set up your workspace (welcome)

Keywords: welcome, onboarding, get started, first steps, setup, first invoice
Pages: /welcome

1. A new workspace, also one you add, starts on the welcome page: **Welcome** (your name and the workspace name), **Your company** (name, legal form, address, bank details, VAT), **Your logo** (workspace and document logo), **Invoice defaults** (invoice language, currency, number format, payment terms) and a last step.
2. On larger screens, the **Invoice preview** on the right shows what you fill in, down to the QR bill, exactly as clients will see it.
3. The logo and defaults steps can be skipped. On the last step, accept the Terms of Service and Privacy Policy to finish, then pick **Add your first client**, **Create an invoice**, **Import your clients** or **Ask Heidi**.
   Where plans are sold, you then choose a plan (or Free). Change everything later in **Settings**; the interface language is under **Settings → Account → Language**.

## Keep employee records

Keywords: employees, staff, employee, personnel, mitarbeiter, pracownicy, department, pay terms, hr
Pages: /employees

1. Go to **Employees** (sidebar, under **Team**) and click **New employee**. Fill in **Person**, **Employment & contract**, **Where they work**, **Pay & insurance** and **Protected details**, then click **Save**.
2. Use the tabs **Active**, **Upcoming**, **Ended**, **Archived** and **All**, the search (name, number or email) and **Filters** (department, start date).
3. Open an employee to see **Employment**, **Pay**, **Documents** and **History**. Click **Edit** to change the details.
4. On **Pay**, click **Add pay terms**: the effective date, monthly salary or hourly rate, the amount and how often it is paid.
5. On **Documents**, under **Add a document**, choose the **File**, **Type** and **Document date**, then click **Upload**.
6. Under **Protected details** (bank account, tax ID, social security number), click **Reveal** to see them.
7. **Export employee data** in the page's menu (owner only) opens **Settings → Workspace → Export all data**; the ZIP has an employees folder.
   Employees are your company's staff, not members: adding one gives no access to Helvetly, sends no invitation and adds no paid seat. Business plan. Adding or editing needs Employees edit access, the **Pay** tab needs Payroll access, and **Reveal** needs the owner or Payroll edit access (each reveal is recorded). A document can be deleted only within a day of upload or after its retention date.

## Archive an employee, set a legal hold or erase personal data

Pages: /employees

1. Open the employee and click **…** (More actions).
2. **Archive** moves them to the **Archived** tab; **Restore from archive** brings them back.
3. **Set legal hold** (with a **Reason**) stops anything of theirs from being deleted; **Lift legal hold** ends it. A single document can be held from its own menu.
4. **Erase personal data** removes contact, bank and ID details and deletes documents past retention. Pay terms and payroll are kept. This can't be undone.
5. **Retention review** in the **Employees** page menu lists what erasing each former employee would delete today.
   Archiving needs Employees edit access. Legal holds, erasing and the retention review are for the owner only.

## Record payroll (payroll register)

Keywords: payroll, salary, lohn, wages, payslip, payroll register, lohnbuchhaltung, net pay, approve payroll
Pages: /employees/payroll

1. Go to **Employees** → **Payroll**. Use the arrows to change month.
2. Click **New entry**. Choose the **Employee**, the period, **Pay date** and **Currency**, enter the figures your payroll provider computed (leave unknown ones empty) and click **Save**. It starts as a draft.
3. Or click **Import** and upload a payroll CSV; the help icon lists its columns. Imported entries start as drafts.
4. Open an entry and click **Approve**. After paying, set the **Payment date** and click **Mark as paid**.
5. To change an approved entry, click **Correct**. A draft opens that replaces it once approved; **Show corrected entries** shows the old ones.
6. Click **Bookings**, pick **Up to** a date and click **Book** to turn approved entries into journal lines. Download each booking as CSV, Banana, bexio or Abacus. **Export CSV** downloads the month's register.
   Helvetly records pay; it does not calculate pay, taxes or contributions. Payroll view access shows this page; Payroll edit access is needed to enter, approve or book. When a second approver is required (Settings → Employment), whoever entered an entry can't approve it.

## Set up employment (employer and payroll approval)

Keywords: employment, employer, employing company, payroll approval, second approver, employment profile
Pages: /settings/employment

1. Go to **Settings → Employment**.
2. The **Company employment profile** pre-fills the employing company and country of work for new employees. Each employee keeps their own place of work.
3. Turn on **Require a second person to approve payroll** so whoever entered an entry cannot approve it. If nobody else has Payroll edit access, **Open Members** to give it.
   The tab shows on the Business plan. Only people with Employees and Payroll edit access can change this.

## Schedule client sessions (scheduling)

Keywords: scheduling, calendar, session, appointment, booking, termin, termine, kalender, recurring, no-show, cancellation, reschedule
Pages: /scheduling

1. Click **Scheduling** in the sidebar. The number next to it counts clients' requests waiting.
2. Use **Today** and the arrows to move in time. The view button picks **Day**, **Week** or **Month**, and **Calendar** or **List**; the same menu has **Show hours** (**Full day** or **Working hours**), **Weekdays only** and **Show cancelled sessions**.
3. **My sessions** switches to **Everyone** or to the members you tick; with 2 to 4 members ticked, Day and Week show them side by side.
4. Click **New session**, or click an empty time in the calendar. Choose the **Client**, optionally an **Engagement** (each attended session then counts on it) and an **Event type**, the **Host**, the date, **Start** and **Duration**.
5. **Repeat** makes it weekly, every 2 weeks, monthly or **Custom…**, ending **Never**, **On a date** or **After** a number of sessions; **Skip holidays** leaves out days off.
6. Choose **In person** with a location, or **Online** (see "Hold online sessions"). Add a **Note for the client** or an **Internal note**, keep **Email the client** on to send an invitation with a calendar file, and click **Schedule**.
7. Click a session for a short card, then **Session details** to open it. In List you can filter by status, client or engagement, or search; **Export CSV** in the page's **…** menu downloads what is shown.
   A warning lists overlaps with the host's sessions, busy calendar times, days off or working hours; **Start at …** picks the next free time. An engagement's **Sessions** panel also has **Schedule session**. Times show in your own time zone (Settings → Scheduling → Weekly hours). How many sessions you can create each month depends on the plan.

## Move, change or cancel a session or a series

Pages: /scheduling

1. In Day or Week, drag a session to a new time or day, or drag its bottom edge to change its length. With the keyboard, Alt+arrow keys move it and Alt+Shift+Up/Down change its length.
2. Or open the session, open **…** and choose **Edit session**, change it and click **Save changes**.
3. For a repeating session, choose **This session**, **This and following** or **All sessions**, then **Apply**.
4. If moving the series affects other sessions, **Check these sessions first** lists them. For each, choose **Leave as it is**, **Skip this date**, **Move anyway**, **Move with the series** or **Pick another time…**, then click **Apply**.
5. To cancel, open the session and click **Cancel session**. Choose **On time** or **Late** (the policy preselects it), which sessions, an optional reason and whether to **Email the client**, then click **Cancel session**.
6. For one session of a series with an end, **What happens to it** offers **Move to the end of the series** (a session is added at the end) or **Just cancel**. The session's **If cancelled** row sets this series' default.
   A session that has started keeps its time. A session placed on a day off asks you to confirm it. The **…** menu also has **Download .ics** and **Open engagement**.

## Mark sessions attended or no-show, and waive a charge

Pages: /scheduling

1. Once a session has started, open it and click **Attended** or **No-show**. **Back to scheduled** undoes this.
2. **N sessions to mark** above the calendar lists past sessions nobody marked yet.
3. An attended session on an engagement adds an entry there. Late cancellations and no-shows count too when your cancellation policy says so.
4. To stop a no-show or late cancellation from counting, click **Waive**, add an optional reason and confirm.
   Only owners and admins can waive. Marking a session on an engagement also needs Edit access to engagements. **Mark as attended automatically** in Settings → Scheduling → Reminders marks forgotten sessions for you.

## Answer clients' requests to book, move or cancel a session

Pages: /scheduling

1. Go to **Scheduling** and click **N requests waiting** above the calendar. A session with an open request also shows it in its details.
2. A booking: click **Approve** or **Decline**.
3. A new time wanted: pick one of the client's times or **Another time**, then click **Approve**, or **Propose this time** to suggest it to the client.
4. A cancellation: click **Cancel on time** or **Cancel as late** (the deadline decides which is offered first), or **Decline**. If the client asked to move it to the end of the series, approving adds that session.
   The client is emailed your answer. If the host is busy then, you can still **Approve anyway**. Clients send requests from the client portal when Settings → Scheduling → Booking lets clients schedule.

## Hold online sessions (Google Meet, Microsoft Teams, Zoom)

Pages: /scheduling, /settings/scheduling

1. The host first connects the account that makes the meeting link in **Settings → Scheduling → Your calendars**: Google Calendar for Google Meet, Outlook Calendar for Teams, or **Zoom** → **Connect**.
2. In the session, choose **Online** and pick the **Meeting platform**: **Google Meet**, **Microsoft Teams**, **Zoom** or **My own link** (paste any link).
3. Click **Schedule**. The meeting is made in the host's account and its link goes into the client's invitation.
   Only the platforms this installation offers are listed, and they need a paid plan. Teams needs a work or school Microsoft account. Disconnecting Zoom keeps the meetings already made.

## Connect your Google or Outlook calendar, or subscribe to a calendar feed

Pages: /settings/scheduling

1. Go to **Settings → Scheduling → Your calendars** and click **Connect** next to Google Calendar or Outlook Calendar, then allow access.
2. Under **New sessions are added to**, pick the calendar your sessions go into. Under **Check these calendars for conflicts**, tick the calendars whose busy times block booking; they also show in Day and Week.
3. **Let other members see event details** shows a calendar's event details to your team; otherwise they see only "Busy".
4. The refresh icon syncs now. **…** → **Disconnect** lets you keep or remove the events Helvetly added.
5. For Apple Calendar or any other app, click **Calendar feed** → **Create feed**, then **Copy feed address** and subscribe to it there. **Rotate address** or **Remove feed** if the address leaks.
   Each member connects their own calendars in each workspace. Calendar sync and the feed need a paid plan and appear only when this installation offers them. Owners and admins choose whether feeds show **Full** details or **Busy only** (Settings → Scheduling → Calendar → **Details shown**).

## Set your working hours and time off

Pages: /settings/scheduling

1. Go to **Settings → Scheduling → Weekly hours**. Set your **Time zone** and turn on **I can be booked** if clients may pick you.
2. Set each day's time ranges, or mark the day **Unavailable**. **Copy to other days** repeats a day's hours.
3. Under **Exceptions**, click **Add exception**, pick the dates and choose **Day off** or **Other hours**.
4. Click **Save**.
   Until you save your hours once, clients can't book you. Days off for the whole workspace are under **Holidays and days off**.

## Create event types (the kinds of session you offer)

Pages: /settings/scheduling

1. Go to **Settings → Scheduling → Event types** and click **New event type**.
2. Under **Basics**, enter a **Name**, an optional **Description** and the **Duration**.
3. Under **Location**, choose **Online** with a **Video meeting** platform, or **In person** with a **Location**.
4. Under **Who hosts**, pick the **Hosts** or **Anyone on the team**.
5. Under **Booking rules**, set **Free time before** and **Free time after**, **Book at least** (notice) and **Book at most** (days ahead).
6. Under **Visibility**, keep **Clients can book it** on to offer it in the client portal. Click **Save event type**.
   Only owners and admins create, edit or delete event types. Deleting one keeps it on existing sessions.

## Set up booking and cancellation rules (scheduling settings)

Keywords: scheduling settings, booking rules, cancellation policy, event type, holiday, day off, reminder, buffer, notice, late cancellation
Pages: /settings/scheduling

1. Go to **Settings → Scheduling**. Your own calendars, feed and hours come first. The workspace rules below them are changed by owners and admins and only read by others. Click **Save** in each section.
2. **Booking**: **Who schedules** is **Only our team** or **Clients too**. For clients, **Client requests** are **Confirm automatically** or **Review each one**.
3. **Cancellation policy**: **When a session of a series is cancelled** chooses **Move it to the end of the series** or **Just cancel it**. **Free cancellation until** sets the notice, and **Weekday cut-off** a time on chosen days. Choose whether late cancellations, no-shows and late reschedules count as used, and whether to **Approve on-time cancellations** without review.
4. **Reminders**: add times under **Remind clients** and **Remind hosts** (such as 2h or 1d). **Mark as attended automatically** marks forgotten sessions after a delay.
5. **Calendar**: **Details shown** in calendar feeds and a **Default location** for in-person sessions.
6. **Holidays and days off**: click **Add day off**, or choose your canton under **Public holidays** and click **Suggest … holidays**. No sessions can be booked on these days.
   Notice, buffers and how far ahead clients can book are set per event type. Client session reminders can be turned off in Settings → Client emails.

## Open a private invoice or expense

Keywords: private invoice, private expense, encrypted snapshot, unlock file, key backup
Pages: /invoices/snapshot, /expenses/snapshot

In the experimental private workspace screens, select your 32-byte unlock file to open an encrypted record in your browser. For a shared expense, open the link from the sender and confirm their fingerprint through a separate channel. Keep the unlock file and your encrypted key backup for recovery on another device.
