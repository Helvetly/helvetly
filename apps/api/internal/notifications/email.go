package notifications

import (
	"context"
	"encoding/json"
	"fmt"
	"html"
	"net/url"
	"strings"
	"time"

	"helvetly.com/api/internal/mail"
	"helvetly.com/api/internal/store"
)

// quiet: events of one kind for one person less than this apart make one email, sent once none has come for this
// long, so every email waits about a minute.
const quiet = time.Minute

// Run sends the due emails every 15 seconds until ctx ends. Without a mailer nothing is sent: the bell still works
// and the pending rows wait for a mail server.
func (s *Service) Run(ctx context.Context) {
	if s.mailer == nil {
		return
	}
	t := time.NewTicker(15 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.Tick(ctx)
		}
	}
}

// Tick claims the settled bursts and sends one email per person, workspace and event.
func (s *Service) Tick(ctx context.Context) {
	due, err := s.db.ClaimNotificationEmails(ctx, quiet, s.now())
	if err != nil {
		s.log.ErrorContext(ctx, "claim notification emails", "error", err)
		return
	}
	for start := 0; start < len(due); {
		end := start + 1
		for end < len(due) && due[end].UserID == due[start].UserID && due[end].WorkspaceID == due[start].WorkspaceID &&
			due[end].Event == due[start].Event {
			end++
		}
		burst := due[start:end]
		if err := s.mailer.Send(ctx, s.message(burst)); err != nil {
			// At most once: the rows are claimed, so a failed send is not retried (the bell still has them).
			s.log.ErrorContext(ctx, "send notification email", "user", burst[0].UserID, "event", burst[0].Event, "error", err)
		}
		start = end
	}
}

// message is one email for a burst (oldest first) of one event for one person in one workspace: one event leads with
// its summary and button, several are rows that each link to their page. It is written in the person's language
// (users.language, else the workspace's document language, else English).
func (s *Service) message(burst []store.Notification) mail.Message {
	first := burst[0]
	zone := store.Workspace{Timezone: first.WorkspaceTimezone}.Location()
	r := readerFor(first.Language, zone)
	rows := make([]message, 0, len(burst))
	for _, n := range burst {
		rows = append(rows, render(n, r))
	}
	lead := rows[0]
	subject, summary, action, href := lead.title, lead.body, lead.action, lead.href
	if len(rows) > 1 {
		subject, summary, action, href = burstTitle(r, first.Event, len(rows)), "", r.t("email.openNotifications"), "/notifications"
	} else {
		switch first.Event {
		case "approval.approved":
			action = r.t("email.approval.approved.action")
		case "billing.limit_near", "billing.subscription_changed":
			subject, action = r.t("email."+first.Event+".subject"), r.t("email."+first.Event+".action")
		}
	}
	prefs := s.publicURL + "/settings/notifications"
	oneClick := s.publicURL + "/api/v1/public/notifications/unsubscribe?" + url.Values{"token": {s.token(first.UserID, first.Event)}}.Encode()
	because := r.t("email.because", "workspace", first.WorkspaceName)
	esc := html.EscapeString

	var text, body strings.Builder
	fmt.Fprintf(&text, "%s\n%s\n\n", first.WorkspaceName, subject)
	fmt.Fprintf(&body, `<p style="margin:0 0 6px;font-size:13px;color:#71717a">%s</p>`+"\n", esc(first.WorkspaceName))
	body.WriteString(mail.Title(subject))
	l := mail.NewLetter(r.lang)
	if len(rows) == 1 {
		writeEmailContent(r, l, first, summary)
	} else {
		l.Lead(r.t("email.burstLead"))
	}
	text.WriteString(l.Text() + "\n")
	body.WriteString(l.HTML())
	if len(rows) > 1 {
		body.WriteString("<ul>\n")
		for i, m := range rows {
			link, meta := s.publicURL+m.href, burst[i].CreatedAt.In(zone).Format("15:04")
			if m.body != "" {
				meta = strings.TrimSuffix(m.body, ".") + " · " + meta
			}
			fmt.Fprintf(&text, "- %s\n  %s\n  %s\n", m.title, meta, link)
			fmt.Fprintf(&body, `<li><a href="%s"><strong>%s</strong></a><br><span style="font-size:14px;color:#71717a">%s</span></li>`+"\n",
				esc(link), esc(m.title), esc(meta))
		}
		body.WriteString("</ul>\n")
		text.WriteString("\n")
	}
	fmt.Fprintf(&text, "%s: %s\n\n--\n%s\n%s: %s\n", action, s.publicURL+href, because, mail.FooterWords(r.lang).Settings, prefs)
	body.WriteString(mail.Button(action, s.publicURL+href))
	label, tone := emailOutcome(r, burst)
	return mail.Message{Workspace: first.WorkspaceID, To: []string{first.Email}, Subject: subject, Text: text.String(), HTML: body.String(),
		ListUnsubscribe: oneClick, NotificationSettings: prefs, Footer: esc(because), Eyebrow: label, Tone: tone, Members: true,
		Language: r.lang}
}

// nextStep: what the email suggests doing next, more explicit than the short notification; "" for events without one.
func nextStep(r reader, event string) string {
	if _, ok := catalogs["en"]["email.next."+event]; !ok {
		return ""
	}
	return r.t("email.next." + event)
}

func writeEmailContent(r reader, l *mail.Letter, n store.Notification, summary string) {
	d := data{}
	_ = json.Unmarshal(n.Data, &d)
	plan := r.t("email.plan", "plan", d.s("plan"))
	kind := approvalArgs(d)[1]
	switch n.Event {
	case "portal.domain_active":
		l.Lead(summary)
		if host := d.s("hostname"); host != "" {
			address := "https://" + host + "/"
			l.Link(address, address)
		}
		l.Lead(nextStep(r, n.Event))
	case "approval.requested":
		l.Lead(r.t("email.approval.requested.lead")).Lead(r.t("email.approval.requested.next", "kind", kind))
		if amount := d.s("amount"); amount != "" {
			l.Summary(mail.Row{Label: r.t("email.amount"), Value: strings.TrimSpace(d.s("currency") + " " + amount)})
		}
	case "scheduling.cancel_requested", "scheduling.cancelled_by_client":
		sessions := d.sessions()
		if len(sessions) == 0 { // one session's notification from before batches
			l.Lead(summary).Lead(nextStep(r, n.Event))
			return
		}
		rows := make([]mail.Row, len(sessions))
		for i, s := range sessions {
			state := r.t("email.cancel.onTime")
			if s.s("state") == "requested" {
				state = r.t("email.cancel.waiting")
				if s.s("late") == "true" {
					state = r.t("email.cancel.lateWaiting")
				}
			}
			rows[i] = mail.Row{Label: r.when(s), Value: state, Hint: s.s("title")}
		}
		l.Lead(r.t("email.cancel.lead", "client", d.s("client_name"))).Summary(rows...)
		if reason := d.s("reason"); reason != "" {
			l.Lead(r.t("email.cancel.reason")).Note(reason)
		}
		l.Lead(makeUpLine(r, d)).Lead(nextStep(r, n.Event))
	case "approval.approved":
		l.Lead(r.t("email.approval.approved.lead", "kind", kind))
	case "approval.rejected":
		l.Lead(r.t("email.approval.rejected.lead")).Note(d.s("comment"))
	case "quote.accepted", "quote.declined":
		l.Lead(r.t("email." + n.Event + ".lead")).Lead(r.t("email." + n.Event + ".next")).Note(d.s("note"))
	case "billing.limit_near":
		l.Lead(r.t("email.billing.limit_near.lead", "plan", plan), plan).
			Lead(r.t("email.billing.limit_near.next")).
			Summary(mail.Row{Label: or(r.limit(d.s("limit")), r.t("email.usage")), Value: r.t("email.usedOf", "used", d.s("used"), "max", d.s("max"))})
	case "billing.payment_failed":
		l.Lead(r.t("email.billing.payment_failed.lead", "plan", plan), plan).Lead(r.t("email.billing.payment_failed.next"))
	case "billing.payment_disputed":
		if d.s("for") == "ai_tokens" {
			l.Lead(r.t("email.billing.payment_disputed.tokens")).Lead(r.t("email.billing.payment_disputed.tokensNext"))
		} else {
			l.Lead(r.t("email.billing.payment_disputed.subscription")).Lead(r.t("email.billing.payment_disputed.subscriptionNext"))
		}
	case "billing.subscription_changed":
		if d.s("plan") != "" {
			l.Lead(r.t("email.billing.subscription_changed.lead", "plan", plan), plan)
		}
		l.Lead(r.t("email.billing.subscription_changed.status", "status", d.s("status")))
	default:
		l.Lead(summary, d.s("number"), r.date(d.s("due_date")), r.date(d.s("trial_end")), strings.TrimSpace(d.s("currency")+" "+d.s("amount"))).
			Lead(nextStep(r, n.Event))
	}
}

func emailOutcome(r reader, burst []store.Notification) (string, mail.Tone) {
	n := burst[0]
	switch n.Event {
	case "approval.approved":
		return r.t("email.outcome.approved"), mail.Positive
	case "approval.rejected":
		return r.t("email.outcome.rejected"), mail.Negative
	case "quote.accepted":
		return r.t("email.outcome.accepted"), mail.Positive
	case "quote.declined":
		return r.t("email.outcome.declined"), mail.Negative
	case "invoice.paid":
		return r.t("email.outcome.paid"), mail.Positive
	case "scheduling.booked":
		return r.t("email.outcome.booked"), mail.Positive
	case "scheduling.proposal_answered":
		if len(burst) == 1 {
			d := data{}
			_ = json.Unmarshal(n.Data, &d)
			switch d.s("answer") {
			case "accepted":
				return r.t("email.outcome.accepted"), mail.Positive
			case "declined":
				return r.t("email.outcome.declined"), mail.Negative
			}
		}
	}
	return "", 0
}
