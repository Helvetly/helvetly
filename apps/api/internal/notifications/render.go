package notifications

import (
	"encoding/json"
	"fmt"
	"net/url"
	"slices"
	"strings"

	"helvetly.com/api/internal/store"
)

// message: what the bell and the email say. actor is who did it ("" for Helvetly's own jobs); action labels the
// email's button to href.
type message struct{ title, body, href, actor, actorID, action string }

// data is a notification's stored fields; numbers read as their text.
type data map[string]any

func (d data) s(key string) string {
	switch v := d[key].(type) {
	case nil:
		return ""
	case string:
		return v
	default:
		return fmt.Sprint(v)
	}
}

// list is a stored list of text, such as dates; anything else is none.
func (d data) list(key string) []string {
	raw, _ := d[key].([]any)
	out := make([]string, 0, len(raw))
	for _, v := range raw {
		if s, ok := v.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

// sessions is a client's batch as stored: each session's when, state (cancelled | requested) and lateness.
func (d data) sessions() []data {
	return d.maps("sessions")
}

func (d data) maps(key string) []data {
	raw, _ := d[key].([]any)
	out := make([]data, 0, len(raw))
	for _, v := range raw {
		if m, ok := v.(map[string]any); ok {
			out = append(out, m)
		}
	}
	return out
}

// when words a session: English keeps the text stored with it; other languages word its start and end, falling back
// to the stored text for notifications from before those were kept.
func (r reader) when(d data) string {
	if r.lang == "en" && d.s("when") != "" {
		return d.s("when")
	}
	return or(r.span(d.s("starts_at"), d.s("ends_at")), d.s("when"))
}

// render words a notification from its stored data in the reader's language, so wording changes reach old
// notifications too.
func render(n store.Notification, r reader) message {
	d := data{}
	_ = json.Unmarshal(n.Data, &d)
	m := words(r, n.Event, d)
	if m.actor == "" { // the photo only of the member data names, never of a client a message names instead
		m.actor, m.actorID = d.s("actor"), d.s("actor_id")
	}
	if m.href == "" {
		m.href = "/notifications"
	}
	if m.action == "" {
		m.action = r.t("action.default")
		if _, ok := catalogs["en"]["action."+n.Event]; ok {
			m.action = r.t("action." + n.Event)
		}
	}
	return m
}

func words(r reader, event string, d data) message {
	number := or(d.s("number"), r.t("noNumber"))
	invoice := "/invoices?" + url.Values{"id": {d.s("invoice_id")}}.Encode()
	money := strings.TrimSpace(d.s("currency") + " " + d.s("amount"))
	client := d.s("client")
	switch event {
	case "invoice.paid":
		m := message{title: r.t("invoice.paid.title", "number", number), href: invoice}
		if d.s("amount") != "" {
			m.body = r.t("invoice.paid.body", "money", money, "client", client)
		}
		return m
	case "invoice.partly_paid":
		body := r.t("invoice.partly_paid.body", "money", money, "client", client)
		if d.s("open") != "" {
			body += " · " + r.t("invoice.partly_paid.open", "open", d.s("currency")+" "+d.s("open"))
		}
		return message{title: r.t("invoice.partly_paid.title", "number", number), body: body, href: invoice}
	case "invoice.overdue":
		return message{title: r.t("invoice.overdue.title", "number", number),
			body: r.t("invoice.overdue.body", "money", money, "client", client, "date", r.date(d.s("due_date"))), href: invoice}
	case "dunning.sent":
		title := r.t("dunning.sent.title", "level", or(d.s("level"), "1"), "number", number)
		if d.s("title") != "" { // the step's name as sent; older events have only the level
			title = r.t("dunning.sent.titleNamed", "title", d.s("title"), "number", number)
		}
		return message{title: title, body: r.t("dunning.sent.body", "client", client, "money", money), href: invoice}
	case "instalment.issued":
		return message{title: r.t("instalment.issued.title", "position", d.s("position"), "count", d.s("count"), "number", number),
			body: r.t("instalment.issued.body", "money", money, "client", client), href: invoice}
	case "einvoice.delivery_failed":
		body := r.t("einvoice.delivery_failed.body")
		if d.s("reason") != "" {
			body = r.reason(d.s("reason"))
		}
		return message{title: r.t("einvoice.delivery_failed.title", "number", number), body: body, href: invoice}
	case "einvoice.delivered":
		return message{title: r.t("einvoice.delivered.title", "number", number),
			body: r.t("einvoice.delivered.body", "channel", d.s("channel")), href: invoice}
	case "client.change_requested":
		return message{title: r.t("client.change_requested.title", "client", d.s("client_name")),
			body:  r.t("client.change_requested.body", "contact", d.s("contact_name")),
			href:  clientHref(d.s("client_id")),
			actor: d.s("contact_name")}
	case "approval.requested":
		return message{title: r.t("approval.requested.title", approvalArgs(d)...),
			body: strings.TrimSpace(money + " · " + r.t("approval.requested.body", approvalArgs(d)...)), href: approvalHref(d, invoice)}
	case "approval.approved":
		return message{title: r.t("approval.approved.title", approvalArgs(d)...), body: r.t("approval.approved.body", approvalArgs(d)...),
			href: approvalHref(d, invoice), action: r.t("approval.approved.action", approvalArgs(d)...)}
	case "approval.rejected":
		body := r.t("approval.rejected.body")
		if d.s("comment") != "" {
			body = "“" + d.s("comment") + "”"
		}
		return message{title: r.t("approval.rejected.title", approvalArgs(d)...), body: body, href: approvalHref(d, invoice)}
	case "quote.accepted", "quote.declined":
		body := r.t("quote.answered.body")
		if d.s("note") != "" {
			body = "“" + d.s("note") + "”"
		}
		return message{title: r.t(event+".title", "client", d.s("client_name"), "number", or(d.s("quote_number"), r.t("noNumber"))),
			body: body, href: "/quotes?" + url.Values{"id": {d.s("quote_id")}}.Encode()}
	case "scheduling.booked", "scheduling.booking_requested", "scheduling.cancel_requested", "scheduling.reschedule_requested",
		"scheduling.cancelled_by_client", "scheduling.proposal_answered", "scheduling.event_detached", "scheduling.client_replied":
		return schedulingWords(r, event, d)
	case "scheduling.calendar_disconnected":
		m := message{title: r.t("scheduling.calendar_disconnected.title", "provider", d.s("provider")),
			body: r.t("scheduling.calendar_disconnected.body"), href: "/settings/scheduling#calendars"}
		if d.s("provider") == "zoom" {
			m.title, m.body = r.t("scheduling.calendar_disconnected.zoomTitle"), r.t("scheduling.calendar_disconnected.zoomBody")
		}
		if e := d.s("account_email"); e != "" {
			m.body = e + " · " + m.body
		}
		return m
	case "portal.first_sign_in":
		return message{title: r.t("portal.first_sign_in.title", "contact", d.s("contact_name")),
			body: r.t("portal.first_sign_in.body", "client", d.s("client_name")),
			href: clientHref(d.s("client_id")), actor: d.s("contact_name")}
	case "portal.domain_active":
		return message{title: r.t("portal.domain_active.title", "hostname", d.s("hostname")),
			body: r.t("portal.domain_active.body"), href: "/settings/workspace"}
	case "portal.domain_failed":
		return message{title: r.t("portal.domain_failed.title", "hostname", d.s("hostname")),
			body: r.t("portal.domain_failed.body"), href: "/settings/workspace"}
	case "portal.domain_released":
		body := r.t("portal.domain_released.body")
		if d.s("reason") == "claimed" {
			body = r.t("portal.domain_released.bodyClaimed")
		}
		return message{title: r.t("portal.domain_released.title", "hostname", d.s("hostname")), body: body, href: "/settings/workspace"}
	case "portal.document_viewed":
		return message{title: r.t("portal.document_viewed.title", "contact", d.s("contact_name"), "document", d.s("document_name")),
			body: r.t("portal.document_viewed.body", "client", d.s("client_name")),
			href: "/documents?" + url.Values{"file": {d.s("document_id")}}.Encode(), actor: d.s("contact_name")}
	case "signature.viewed":
		return message{title: r.t("signature.viewed.title", "signer", d.s("signer"), "title", d.s("title")),
			body: r.t("signature.viewed.body"), href: signatureHref(d.s("request_id")), actor: d.s("signer")}
	case "signature.signed":
		return message{title: r.t("signature.signed.title", "signer", d.s("signer"), "title", d.s("title")),
			body: r.t("signature.signed.body", "remaining", d.s("remaining")), href: signatureHref(d.s("request_id")), actor: d.s("signer")}
	case "signature.completed":
		return message{title: r.t("signature.completed.title", "title", d.s("title")), body: r.t("signature.completed.body"),
			href: signatureHref(d.s("request_id"))}
	case "signature.declined":
		return message{title: r.t("signature.declined.title", "signer", d.s("signer"), "title", d.s("title")), body: d.s("reason"),
			href: signatureHref(d.s("request_id")), actor: d.s("signer")}
	case "expense.reimbursed":
		return message{title: r.t("expense.reimbursed.title", "description", d.s("description")),
			body: r.t("expense.reimbursed.body", "money", money, "date", r.date(d.s("reimbursed_on"))),
			href: "/expenses?" + url.Values{"id": {d.s("expense_id")}}.Encode()}
	case "engagement.draft_created":
		details := strings.Trim(strings.TrimSpace(client+" · "+r.period(d.s("period"))), "· ")
		return message{title: r.t("engagement.draft_created.title", "engagement", d.s("engagement")),
			body: r.t("engagement.draft_created.body", "details", details), href: invoice}
	case "engagement.over_committed":
		return message{title: r.t("engagement.over_committed.title", "engagement", d.s("engagement")),
			body: r.t("engagement.over_committed.body", "overage", d.s("overage"), "unit", d.s("unit"), "period", r.period(d.s("period")),
				"client", client),
			href: "/engagements?" + url.Values{"id": {d.s("engagement_id")}}.Encode()}
	case "member.invited":
		return message{title: r.t("member.invited.title", "actor", d.s("actor"), "email", d.s("email")),
			body: r.t("member.role", "role", d.s("role")), href: "/members"}
	case "member.joined":
		return message{title: r.t("member.joined.title", "name", or(d.s("name"), d.s("email"))), body: r.t("member.role", "role", d.s("role")),
			href: "/members", actor: or(d.s("name"), d.s("email"))}
	case "member.role_changed":
		return message{title: r.t("member.role_changed.title", "role", d.s("role")), body: r.t("member.role_changed.body", "actor", d.s("actor")),
			href: "/members"}
	case "member.removed":
		return message{title: r.t("member.removed.title", "name", or(d.s("name"), d.s("email"))),
			body: r.t("member.removed.body", "actor", d.s("actor")), href: "/members"}
	case "billing.trial_ending":
		return message{title: r.t("billing.trial_ending.title", "date", r.date(d.s("trial_end"))),
			body: r.t("billing.trial_ending.body"), href: "/settings/billing"}
	case "billing.payment_failed":
		return message{title: r.t("billing.payment_failed.title"), body: r.t("billing.payment_failed.body", "plan", d.s("plan")),
			href: "/settings/billing"}
	case "billing.payment_disputed":
		return message{title: r.t("billing.payment_disputed.title"), body: r.t("billing.payment_disputed.body", "for", d.s("for")),
			href: "/settings/billing"}
	case "billing.subscription_changed":
		return message{title: r.t("billing.subscription_changed.title", "plan", d.s("plan")),
			body: r.t("billing.subscription_changed.body", "status", d.s("status")), href: "/settings/billing"}
	case "billing.limit_near":
		return message{title: r.t("billing.limit_near.title", "used", d.s("used"), "max", d.s("max"), "limit", r.limit(d.s("limit"))),
			body: r.t("billing.limit_near.body", "plan", d.s("plan")), href: "/settings/billing"}
	case "period.closed", "period.reopened":
		return message{title: r.t(event+".title", "month", r.month(d.s("month"))), body: r.t(event + ".body"), href: "/books"}
	case "vat.return_due":
		return message{title: r.t("vat.return_due.title", "period", d.s("period")),
			body: r.t("vat.return_due.body", "date", r.date(d.s("last"))),
			href: "/books/vat-return?" + url.Values{"period": {d.s("period")}}.Encode()}
	case "import.ready":
		return message{title: r.t("import.ready.title", "kind", d.s("kind")),
			body: r.t("import.ready.body", "records", or(d.s("records"), "0"), "files", or(d.s("files"), "1")),
			href: importHref(d.s("path"), d.s("batch_id"))}
	case "documents.zip_ready":
		href := "/documents?" + url.Values{"zip": {d.s("export_id")}}.Encode()
		if d.s("failed") == "true" {
			body := r.t("documents.zip_ready.failedBody")
			if d.s("reason") != "" {
				body = r.reason(d.s("reason"))
			}
			return message{title: r.t("documents.zip_ready.failedTitle"), body: body, href: "/documents",
				action: r.t("action.openDocuments")}
		}
		return message{title: r.t("documents.zip_ready.title"),
			body: r.t("documents.zip_ready.body", "name", or(d.s("name"), "documents.zip"), "files", or(d.s("files"), "1")), href: href}
	case "import.failed":
		body := r.t("import.failed.body")
		switch reason := d.s("reason"); reason {
		case "":
		case noRecords:
			body = r.t("import.failed.noRecords")
		default:
			body = r.reason(reason)
		}
		return message{title: r.t("import.failed.title", "kind", d.s("kind")), body: body, href: importHref(d.s("path"), d.s("batch_id"))}
	}
	return message{title: r.t("fallback.title"), href: "/"}
}

// noRecords is the reason internal/imports stores when its files held nothing to import.
const noRecords = "No records were found in the files."

// approvalArgs name a draft waiting for approval for the approval templates: its type (quote, expense, or the invoice's
// kind), its client and who acted.
func approvalArgs(d data) []string {
	kind := d.s("doc_type")
	if kind != "quote" && kind != "expense" {
		kind = d.s("kind")
	}
	return []string{"kind", kind, "client", d.s("client"), "actor", d.s("actor")}
}

// approvalHref opens the document; notifications from before quotes and expenses name only invoice_id.
func approvalHref(d data, invoice string) string {
	switch d.s("doc_type") {
	case "quote":
		return "/quotes?" + url.Values{"id": {d.s("doc_id")}}.Encode()
	case "expense":
		return "/expenses?" + url.Values{"id": {d.s("doc_id")}}.Encode()
	}
	return invoice
}

// period words an engagement period stored as "2026-01-01 – 2026-01-31".
func (r reader) period(s string) string {
	from, to, ok := strings.Cut(s, " – ")
	if !ok {
		return r.date(s)
	}
	return r.date(from) + " – " + r.date(to)
}

// limits: the billing limits by the English noun billing stores (billing.limitNouns), to their catalog keys.
var limits = map[string]string{"member seats": "members", "clients": "clients", "invoices this month": "invoices",
	"quotes this month": "quotes", "expenses this month": "expenses", "products and services": "products",
	"running engagements": "engagements", "signature requests this month": "signatures", "storage": "storage",
	"AI tokens this month": "ai_tokens", "invoice drafts": "invoice_drafts", "quotes": "quotes_retained",
	"automatic actions this month": "automation_actions", "business emails this month": "emails",
	"scheduled sessions this month": "scheduled_events", "business emails today": "emails_today"}

// limit words a stored limit noun; one it does not know stays as stored.
func (r reader) limit(noun string) string {
	if noun == "" {
		return r.t("limit.items")
	}
	if key, ok := limits[noun]; ok {
		return r.t("limit." + key)
	}
	return noun
}

func clientHref(id string) string { return "/clients?" + url.Values{"id": {id}}.Encode() }

// importHref opens that import's drawer on its page (?import=<batch id>); without the batch, the import drawer.
func importHref(path, batch string) string {
	return or(path, "/") + "?" + url.Values{"import": {or(batch, "1")}}.Encode()
}

func signatureHref(id string) string {
	return "/documents?" + url.Values{"view": {"signatures"}, "request": {id}}.Encode()
}

func or(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

// burstTitle is the subject of one email for several events of a kind.
func burstTitle(r reader, event string, n int) string {
	key := "burst." + event
	if _, ok := catalogs["en"][key]; !ok {
		key = "burst.other"
	}
	return r.t(key, "count", fmt.Sprint(n))
}

// schedulingWords: what a client did about a session (scheduling-contract.md, "Notifications"); body names when.
func schedulingWords(r reader, event string, d data) message {
	who := []string{"client", d.s("client_name"), "title", d.s("title")}
	when := r.when(d)
	// session=: the key the platform opens as the session's drawer over any page (record-link.tsx).
	href := "/scheduling?" + url.Values{"session": {d.s("occurrence_id")}}.Encode()
	m := message{href: href, body: when, title: r.t(event+".title", who...)}
	batch := d.s("count") != "" && d.s("count") != "1"
	switch event {
	case "scheduling.booking_requested":
		m.body = when + " · " + r.t("scheduling.booking_requested.body")
	case "scheduling.cancel_requested":
		if d.s("late") == "true" {
			m.body = when + " · " + r.t("scheduling.cancel_requested.late")
		}
		if batch {
			m.title = r.t("scheduling.cancel_requested.batchTitle", "client", d.s("client_name"), "count", d.s("count"))
			m.body = r.t("sessions", "count", d.s("count"))
			if late := d.s("late_count"); late != "" && late != "0" {
				m.body += " · " + r.t("scheduling.cancel_requested.batchLate", "count", late)
			}
		}
		m.body = withCancelDetails(r, m.body, d)
	case "scheduling.cancelled_by_client":
		m.body = when + " · " + r.t("scheduling.cancelled_by_client.body")
		if batch {
			m.title = r.t("scheduling.cancelled_by_client.batchTitle", "client", d.s("client_name"), "count", d.s("count"))
			m.body = r.t("scheduling.cancelled_by_client.batchBody")
		}
		m.body = withCancelDetails(r, m.body, d)
	case "scheduling.proposal_answered":
		m.title = r.t(event+".title", append(who, "answer", d.s("answer"))...)
	case "scheduling.client_replied":
		answer := d.s("answer")
		m.title = r.t(event+".title", append(who, "answer", answer)...)
		if batch {
			m.title = r.t(event+".batchTitle", "client", d.s("client_name"), "answer", answer, "count", d.s("count"))
			m.body = r.t("sessions", "count", d.s("count"))
		}
		switch {
		case answer != "declined":
			m.body += " · " + r.t(event+".tentative")
		case d.s("pending_count") == "0":
			m.body += " · " + r.t("scheduling.cancelled_by_client.body")
		case d.s("late") == "true":
			m.body += " · " + r.t("scheduling.cancel_requested.late")
		default:
			m.body += " · " + r.t(event+".waiting")
		}
		if reason := d.s("reason"); reason != "" {
			m.body += " · “" + reason + "”"
		}
	case "scheduling.event_detached":
		m.title = r.t(event+".title", "provider", d.s("provider"))
		m.body = r.t("scheduling.event_detached.body")
	}
	return m
}

// withCancelDetails adds what a client's portal cancellation said: the reason and what became of the make-up sessions.
func withCancelDetails(r reader, body string, d data) string {
	parts := []string{body}
	if reason := d.s("reason"); reason != "" {
		parts = append(parts, "“"+reason+"”")
	}
	parts = append(parts, makeUpLine(r, d))
	return strings.Join(slices.DeleteFunc(parts, func(p string) bool { return p == "" }), " · ")
}

// makeUpLine says whether the client took the make-up sessions at the end of the series; "" when none was offered.
func makeUpLine(r reader, d data) string {
	switch d.s("make_up") {
	case "added":
		line := ""
		if dates := makeUpDates(r, d); len(dates) > 0 {
			line = r.t("makeUp.added", "dates", strings.Join(dates, "; "))
		}
		if p := d.s("make_up_pending"); p != "" && p != "0" {
			line = strings.TrimSpace(line + " " + r.t("makeUp.pending", "count", p))
		}
		return line
	case "declined":
		return r.t("makeUp.declined")
	}
	return ""
}

// makeUpDates: the sessions added at the end of the series, worded from their times (make_ups), else as stored.
func makeUpDates(r reader, d data) []string {
	stored := d.list("make_up_dates")
	if r.lang == "en" && len(stored) > 0 {
		return stored
	}
	var out []string
	for _, s := range d.maps("make_ups") {
		out = append(out, r.when(s))
	}
	if len(out) == 0 {
		return stored
	}
	return out
}
