package instalments

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/mail"
	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
)

type email struct {
	ID        string
	Kind      string
	SentAt    time.Time `json:"sent_at"`
	To        []string
	Cc        []string
	SentBy    *struct{ ID, Name string } `json:"sent_by"`
	Confirmed bool
	Seq       *int
	Level     *int
	Title     *string
}

func (e *env) emails(b *browser, invoiceID string) []email {
	e.t.Helper()
	var out struct{ Data []email }
	e.do(b, "GET", "/api/v1/invoices/"+invoiceID+"/emails", nil, http.StatusOK, &out)
	return out.Data
}

// issuedPartial: a plan of 3 whose first partial (falling due in 20 days) is issued and not sent.
func (e *env) issuedPartial(b *browser) string {
	e.t.Helper()
	p := e.plan(b, e.client(b, "ap@kunde.ch"), map[string]any{"first_due_date": days(20).In(zone).Format(time.DateOnly),
		"lead_days": 20, "auto_send": false})
	e.tick(time.Now())
	return *e.get(b, p.ID).Items[0].InvoiceID
}

// remind posts body to path with an Idempotency-Key, as the platform does for this send.
func (e *env) remind(b *browser, path string, body any, key string) (*http.Response, []byte) {
	e.t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		e.t.Fatal(err)
	}
	req, err := http.NewRequest("POST", e.srv.URL+path, bytes.NewReader(raw))
	if err != nil {
		e.t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Idempotency-Key", key)
	req.Header.Set("X-CSRF-Token", b.csrf)
	req.AddCookie(&http.Cookie{Name: "helvetly_session", Value: b.token})
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer resp.Body.Close()
	out, _ := io.ReadAll(resp.Body)
	return resp, out
}

// A member's reminder goes out with the automatic job's text, to the addresses confirmed in the dialog, and shows in
// the invoice's one email history as sent by them, beside the job's own reminders and dunning, newest first.
func TestManualReminderInHistory(t *testing.T) {
	e := newEnv(t)
	b := e.ready()
	id := e.issuedPartial(b)
	path := "/api/v1/invoices/" + id + "/instalments/1/remind"

	var preview struct {
		Data struct {
			To      []string
			Subject string
			HTML    string
			Timing  string
		}
	}
	e.do(b, "GET", path, nil, http.StatusOK, &preview)
	if !slices.Equal(preview.Data.To, []string{"ap@kunde.ch"}) || !strings.HasPrefix(preview.Data.Subject, "Payment reminder") &&
		!strings.HasPrefix(preview.Data.Subject, "Zahlungserinnerung") || !strings.Contains(preview.Data.HTML, "<") || preview.Data.Timing != "before" {
		t.Fatalf("preview %+v", preview.Data)
	}

	var sent struct{ Data email }
	resp, raw := e.send(b, "POST", path, map[string]any{"to": []string{"AP@kunde.ch"}, "cc": []string{"boss@kunde.ch", "ap@kunde.ch"}})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("remind: %d %s", resp.StatusCode, raw)
	}
	if err := json.Unmarshal(raw, &sent); err != nil {
		t.Fatal(err)
	}
	got := e.mail.with(preview.Data.Subject)
	if len(got) != 1 || !slices.Equal(got[0].To, []string{"ap@kunde.ch"}) || !slices.Equal(got[0].Cc, []string{"boss@kunde.ch"}) ||
		len(got[0].Attachments) != 1 || got[0].Workspace != b.workspace {
		t.Fatalf("sent %+v", got)
	}
	if sent.Data.Kind != "instalment_reminder" || sent.Data.SentBy == nil || sent.Data.SentBy.Name != "Anna" || !sent.Data.Confirmed ||
		sent.Data.Seq == nil || *sent.Data.Seq != 1 {
		t.Fatalf("answer %+v", sent.Data)
	}
	if n := e.count(`SELECT count(*) FROM financial_events WHERE workspace_id = $1 AND kind = 'invoice.instalment_reminder_sent'
		AND subject_id = $2 AND actor_id IS NOT NULL`, b.workspace, id); n != 1 {
		t.Fatalf("%d audit events", n)
	}

	// A dunning notice recorded before titles were stored, and the job's reminder five days before the due date.
	if _, err := e.pool.Exec(context.Background(), `INSERT INTO dunning_notices (workspace_id, invoice_id, level, levels, sent_at, sent_on,
		open_amount, fee, interest, interest_rate, total, email) VALUES ($1, $2, 1, 3, now() + interval '1 day', current_date, 1, 0, 0, 0, 1,
		'ap@kunde.ch')`, b.workspace, id); err != nil {
		t.Fatal(err)
	}
	e.tick(days(16))
	list := e.emails(b, id)
	kinds := make([]string, len(list))
	for i, m := range list {
		kinds[i] = m.Kind
	}
	if !slices.Equal(kinds, []string{"instalment_reminder", "dunning", "instalment_reminder"}) {
		t.Fatalf("history %v", kinds)
	}
	auto, dun, manual := list[0], list[1], list[2]
	if auto.SentBy != nil || !slices.Equal(auto.To, []string{"ap@kunde.ch"}) || *auto.Seq != 1 || !auto.Confirmed {
		t.Fatalf("automatic %+v", auto)
	}
	if dun.Title == nil || *dun.Title == "" || *dun.Level != 1 {
		t.Fatalf("dunning %+v", dun)
	}
	if manual.ID != sent.Data.ID || manual.SentBy == nil || !slices.Equal(manual.Cc, []string{"boss@kunde.ch"}) {
		t.Fatalf("manual %+v", manual)
	}
	// The deliveries list keeps its contract: the invoice and payment confirmations only.
	var deliveries struct{ Data []email }
	e.do(b, "GET", "/api/v1/invoices/"+id+"/deliveries", nil, http.StatusOK, &deliveries)
	if len(deliveries.Data) != 0 {
		t.Fatalf("deliveries %+v", deliveries.Data)
	}
}

// A retried request with the same Idempotency-Key answers the reminder it made; a second click while the first is
// unconfirmed is refused; neither sends again.
func TestManualReminderSendsOnce(t *testing.T) {
	e := newEnv(t)
	b := e.ready()
	id := e.issuedPartial(b)
	path := "/api/v1/invoices/" + id + "/instalments/1/remind"
	body := map[string]any{"to": []string{"ap@kunde.ch"}}

	first, raw := e.remind(b, path, body, "retry-1")
	if first.StatusCode != http.StatusCreated {
		t.Fatalf("first: %d %s", first.StatusCode, raw)
	}
	again, raw := e.remind(b, path, body, "retry-1")
	if again.StatusCode != http.StatusOK || len(e.mail.with("")) != 1 {
		t.Fatalf("retry: %d %s, %d sent", again.StatusCode, raw, len(e.mail.with("")))
	}

	e.mail.sendError = mail.ErrUncertain
	e.fails2(b, path, body, http.StatusBadGateway, "delivery_uncertain")
	e.mail.sendError = nil
	e.fails2(b, path, body, http.StatusConflict, "invalid_state") // the unconfirmed one may have gone
	if e.mail.attempts != 2 {
		t.Fatalf("%d attempts", e.mail.attempts)
	}
	list := e.emails(b, id)
	if len(list) != 2 || list[0].Confirmed || !list[1].Confirmed {
		t.Fatalf("history %+v", list)
	}
}

func (e *env) fails2(b *browser, path string, body any, want int, code string) {
	e.t.Helper()
	resp, raw := e.send(b, "POST", path, body)
	if resp.StatusCode != want || !strings.Contains(string(raw), `"`+code+`"`) {
		e.t.Fatalf("POST %s: %d %s, want %d %s", path, resp.StatusCode, raw, want, code)
	}
}

func TestManualReminderRefusals(t *testing.T) {
	e := newEnv(t)
	b := e.ready()
	id := e.issuedPartial(b)
	path := "/api/v1/invoices/" + id + "/instalments/"
	body := map[string]any{"to": []string{"ap@kunde.ch"}}

	e.fails2(b, path+"2/remind", body, http.StatusNotFound, "not_found") // a partial is its own instalment only
	e.fails2(b, path+"x/remind", body, http.StatusNotFound, "not_found")
	e.fails2(b, path+"1/remind", map[string]any{"to": []string{"nope"}}, http.StatusUnprocessableEntity, "validation_failed")
	e.fails2(b, path+"1/remind", map[string]any{"to": []string{}}, http.StatusUnprocessableEntity, "validation_failed")

	// Refused by the mail server: nothing recorded, so it can be sent again.
	e.mail.fail = true
	if resp, raw := e.send(b, "POST", path+"1/remind", body); resp.StatusCode < 500 {
		t.Fatalf("refused send: %d %s", resp.StatusCode, raw)
	}
	e.mail.fail = false
	if n := len(e.emails(b, id)); n != 0 {
		t.Fatalf("%d emails recorded for a refused send", n)
	}

	// Another workspace sees nothing of it.
	other := e.ready()
	e.fails(other, "GET", "/api/v1/invoices/"+id+"/emails", http.StatusNotFound, "not_found")
	e.fails2(other, path+"1/remind", body, http.StatusNotFound, "not_found")

	// Without a mail server.
	e.svc.mailer = nil
	e.fails2(b, path+"1/remind", body, http.StatusServiceUnavailable, "mail_unavailable")
	e.svc.mailer = e.mail

	// Paid: nothing open to remind of.
	e.do(b, "POST", "/api/v1/invoices/"+id+"/mark-paid", map[string]any{}, http.StatusOK, nil)
	e.fails2(b, path+"1/remind", body, http.StatusConflict, "invalid_state")
	e.fails(b, "GET", path+"1/remind", http.StatusConflict, "invalid_state")

	// An invoice imported as issued elsewhere is never emailed from Helvetly.
	if _, err := e.pool.Exec(context.Background(), `UPDATE invoices SET origin = 'imported', status = 'open', amount_paid = 0,
		source_document_id = (SELECT d.id FROM documents d WHERE d.workspace_id = invoices.workspace_id LIMIT 1) WHERE id = $1`, id); err != nil {
		t.Fatal(err)
	}
	e.fails2(b, path+"1/remind", body, http.StatusConflict, "issued_elsewhere")
	if len(e.mail.with("")) != 0 {
		t.Fatalf("sent %d", len(e.mail.with("")))
	}
}

// Reading the history needs read access to invoices; sending a reminder needs write access.
func TestReminderPermissions(t *testing.T) {
	for _, tc := range []struct{ method, path, want string }{
		{"GET", "/api/v1/invoices/inv_1/emails", "read:invoices"},
		{"GET", "/api/v1/invoices/inv_1/instalments/1/remind", "read:invoices"},
		{"POST", "/api/v1/invoices/inv_1/instalments/1/remind", "write:invoices"},
	} {
		need := permissions.Required(tc.method, tc.path)
		if !slices.Equal(need, []string{tc.want}) {
			t.Fatalf("%s %s needs %v", tc.method, tc.path, need)
		}
	}
	if permissions.Allows("member", []string{"read:invoices"}, "write:invoices") {
		t.Fatal("a reader may send reminders")
	}
}

// The instalment of a scheduled invoice is found by its seq; a plan's partial is its own seq only.
func TestTargetOf(t *testing.T) {
	scheduled := store.Invoice{Status: "open", AmountDue: 300, Instalments: &store.InstalmentSchedule{Items: []store.InstalmentItem{
		{Seq: 1, DueDate: "2026-11-01", Amount: 100}, {Seq: 2, DueDate: "2026-12-01", Amount: 100}, {Seq: 3, DueDate: "2027-01-01", Amount: 100}}}}
	partial := store.Invoice{Status: "open", DueDate: "2026-12-10", Plan: &store.PlanRef{ID: "pln", Seq: 2, Count: 4}}
	for _, tc := range []struct {
		name     string
		inv      store.Invoice
		seq      int
		count    int
		due, how string
		missing  bool
	}{
		{"overdue instalment", scheduled, 1, 3, "2026-11-01", "after", false},
		{"due today", scheduled, 2, 3, "2026-12-01", "before", false},
		{"no such instalment", scheduled, 4, 0, "", "", true},
		{"plan partial", partial, 2, 4, "2026-12-10", "before", false},
		{"another partial's seq", partial, 1, 0, "", "", true},
	} {
		got, err := targetOf(tc.inv, "wsp", tc.seq, "2026-12-01")
		if tc.missing != (err != nil) || !tc.missing && (got.Count != tc.count || got.DueDate != tc.due || got.Kind != tc.how) {
			t.Errorf("%s: %+v, %v", tc.name, got, err)
		}
	}
}
