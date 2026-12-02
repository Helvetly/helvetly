package dunning

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
)

// schedule splits the issued invoice id (CHF 1'081.00, due in 10 days) into three instalments due on its due date and
// 30 and 60 days after it, with their own references.
func (e *env) schedule(id string) {
	e.t.Helper()
	ctx := context.Background()
	var due time.Time
	if err := e.pool.QueryRow(ctx, `SELECT due_date FROM invoices WHERE id = $1`, id).Scan(&due); err != nil {
		e.t.Fatal(err)
	}
	ref := func(s string) *string { return &s }
	items := []store.InstalmentItem{
		{Seq: 1, DueDate: due.Format(time.DateOnly), Amount: 36000, Reference: ref("RF18539007547034")},
		{Seq: 2, DueDate: due.AddDate(0, 0, 30).Format(time.DateOnly), Amount: 36000},
		{Seq: 3, DueDate: due.AddDate(0, 0, 60).Format(time.DateOnly), Amount: 36100},
	}
	if err := e.st.SetInstalments(ctx, id, "monthly", items); err != nil {
		e.t.Fatal(err)
	}
}

// notices: "seq/level open fee" of the invoice's notices.
func (e *env) notices(b *browser, id string) []string {
	e.t.Helper()
	var out []string
	for _, n := range e.status(b, id).Notices {
		out = append(out, fmt.Sprintf("%d/%d %s %s", n.Seq, n.Level, n.Open, n.Fee))
	}
	return out
}

func equal(a, b []string) bool { return strings.Join(a, "|") == strings.Join(b, "|") }

// Each open instalment runs the steps from its own due date, for what is open of it, and is named in the notice.
func TestInstalmentsAreDunnedEachFromItsOwnDueDate(t *testing.T) {
	e := newEnv(t)
	b := e.ready(nil) // after due 10, after previous 14 (fee 20), after previous 14 (fee 30)
	id := e.invoice(b, nil)
	e.schedule(id)
	if st := e.status(b, id); !st.Applies || !st.Enabled || st.Next == nil || st.Next.Seq != 1 || st.Next.Level != 1 {
		t.Fatalf("before any: %+v", st)
	}
	e.tickAt(10)
	e.tickAt(10)
	if got := e.notices(b, id); !equal(got, []string{"1/1 360.00 0.00"}) {
		t.Fatalf("day 10: %v", got)
	}
	e.mail.mu.Lock()
	first := e.mail.sent[0]
	e.mail.mu.Unlock()
	if !strings.Contains(first.Subject, "Rate 1/3") || !strings.Contains(first.Text, "CHF 360.00") ||
		!strings.HasSuffix(first.Attachments[0].Name, "-1.pdf") || !bytes.HasPrefix(first.Attachments[0].Data, []byte("%PDF-")) {
		t.Fatalf("instalment notice %q %q %s", first.Subject, first.Text, first.Attachments[0].Name)
	}
	// Day 40: instalment 1's second step (day 24) and instalment 2's first (30 + 10) are both due: one notice each.
	e.tickAt(40)
	if got := e.notices(b, id); !equal(got, []string{"1/1 360.00 0.00", "1/2 360.00 20.00", "2/1 360.00 0.00"}) {
		t.Fatalf("day 40: %v", got)
	}
	// Both next steps fall on day 54: the earlier instalment is the most pressing.
	if st := e.status(b, id); st.Next == nil || st.Next.Seq != 1 || st.Next.Level != 3 {
		t.Fatalf("next after day 40: %+v", st.Next)
	}
	// Instalment 1 paid: it gets no more; instalment 2 goes on.
	if _, err := e.pool.Exec(context.Background(), `UPDATE invoices SET amount_paid = 36000 WHERE id = $1`, id); err != nil {
		t.Fatal(err)
	}
	e.tickAt(54)
	if got := e.notices(b, id); !equal(got, []string{"1/1 360.00 0.00", "1/2 360.00 20.00", "2/1 360.00 0.00", "2/2 360.00 20.00"}) {
		t.Fatalf("day 54 after instalment 1 was paid: %v", got)
	}
	resp, raw := e.send(b, "GET", "/api/v1/invoices/"+id+"/dunning/2/pdf?seq=2", nil)
	if resp.StatusCode != http.StatusOK || !bytes.HasPrefix(raw, []byte("%PDF-")) {
		t.Fatalf("letter of instalment 2: %d", resp.StatusCode)
	}
	e.fails(b, "GET", "/api/v1/invoices/"+id+"/dunning/2/pdf?seq=3", http.StatusNotFound, "not_found")
	e.fails(b, "GET", "/api/v1/invoices/"+id+"/dunning/2/pdf", http.StatusNotFound, "not_found")
}

// Off for instalments (settings instalments.reminders_enabled), nothing goes out by itself; by hand it still does. An
// instalment invoice's own reminders switched off is a pause.
func TestInstalmentsOffSendsOnlyByHand(t *testing.T) {
	e := newEnv(t)
	b := e.ready(nil)
	id := e.invoice(b, nil)
	e.schedule(id)
	e.do(b, "PUT", "/api/v1/invoice-settings", map[string]any{"instalments": map[string]any{"reminders_enabled": false}}, http.StatusOK, nil)
	e.tickAt(60)
	if st := e.status(b, id); st.Enabled || len(st.Notices) != 0 || len(e.mail.subjects()) != 0 {
		t.Fatalf("off: %+v", st)
	}
	e.do(b, "POST", "/api/v1/invoices/"+id+"/dunning/send", nil, http.StatusOK, nil)
	if got := e.notices(b, id); !equal(got, []string{"1/1 360.00 0.00"}) {
		t.Fatalf("by hand: %v", got)
	}
	e.do(b, "PUT", "/api/v1/invoice-settings", map[string]any{"instalments": map[string]any{"reminders_enabled": true}}, http.StatusOK, nil)
	if _, err := e.pool.Exec(context.Background(), `UPDATE invoices SET reminders_enabled = false WHERE id = $1`, id); err != nil {
		t.Fatal(err)
	}
	if st := e.status(b, id); !st.Enabled || !st.Paused {
		t.Fatalf("reminders off on the invoice: %+v", st)
	}
	e.do(b, "POST", "/api/v1/invoices/"+id+"/dunning/resume", nil, http.StatusOK, nil)
	if st := e.status(b, id); st.Paused {
		t.Fatalf("resumed: %+v", st)
	}
}

// Reminders sent before instalments were dunned count as the steps up to their day: none goes out twice.
func TestRemindersSentBeforeCountAsSteps(t *testing.T) {
	e := newEnv(t)
	// the steps the migration makes of the default reminder days: 5 before, 3 after, 10 after
	b := e.ready(map[string]any{"steps": []any{step("before_due", 5, "0.00"), step("after_due", 3, "0.00"), step("after_previous", 7, "0.00")}})
	id := e.invoice(b, nil)
	e.schedule(id)
	sent := time.Now().AddDate(0, 0, 13) // three days after instalment 1's due date
	if _, err := e.pool.Exec(context.Background(), `INSERT INTO reminder_log (workspace_id, target_id, seq, kind, offset_days, sent_at)
		VALUES ($1, $2, 1, 'before', 5, $3), ($1, $2, 1, 'after', 3, $4)`, b.workspace, id, sent.AddDate(0, 0, -8), sent); err != nil {
		t.Fatal(err)
	}
	e.tickAt(3)
	e.tickAt(9)
	if got := e.mail.subjects(); len(got) != 0 {
		t.Fatalf("sent again what went before: %v", got)
	}
	if st := e.status(b, id); st.Next == nil || st.Next.Seq != 1 || st.Next.Level != 3 {
		t.Fatalf("next: %+v", st.Next)
	}
	e.tickAt(10) // 7 days after the old reminder
	e.tickAt(25) // instalment 2's note, 5 days before its due date
	if got := e.notices(b, id); !equal(got, []string{"1/3 360.00 0.00", "2/1 360.00 0.00"}) {
		t.Fatalf("after: %v", got)
	}
}
