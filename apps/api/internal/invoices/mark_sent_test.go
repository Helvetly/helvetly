package invoices

import (
	"context"
	"net/http"
	"slices"
	"testing"
	"time"
)

var noEmail = map[string]any{"email": false}

// sentAt is the invoice's sent_at as the API answers it.
func (e *env) sentAt(b *browser, id string) *time.Time {
	e.t.Helper()
	var out struct {
		Data struct {
			SentAt *time.Time `json:"sent_at"`
		}
	}
	e.do(b, "GET", path(id), nil, http.StatusOK, &out)
	return out.Data.SentAt
}

// The owner sends the PDF themselves: email false marks the invoice sent, no email goes out and no delivery is
// recorded, even on a server without email. A repeat keeps the first date.
func TestMarkSentWithoutEmail(t *testing.T) {
	for _, tt := range []struct {
		name   string
		mailOn bool
	}{{"mail set up", true}, {"mail not set up", false}} {
		t.Run(tt.name, func(t *testing.T) {
			e := newEnv(t)
			if !tt.mailOn {
				e.svc.mail = nil
			}
			b, clientID := e.ready()
			inv := e.issued(b, clientID, nil)
			e.do(b, "POST", path(inv.ID, "send"), noEmail, http.StatusOK, nil)
			first := e.sentAt(b, inv.ID)
			if first == nil {
				t.Fatal("sent_at not set")
			}
			e.do(b, "POST", path(inv.ID, "send"), noEmail, http.StatusOK, nil)
			if again := e.sentAt(b, inv.ID); again == nil || !again.Equal(*first) {
				t.Fatalf("a repeat moved sent_at from %v to %v", first, again)
			}
			if d, err := e.st.Deliveries(context.Background(), inv.ID); err != nil || len(d) != 0 {
				t.Fatalf("deliveries %v, %v", d, err)
			}
			if len(e.mail.sent) != 0 {
				t.Fatalf("%d mails sent", len(e.mail.sent))
			}
		})
	}
}

func TestMarkSentRefused(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	draft := e.draft(b, clientID, nil)
	voided := e.issued(b, clientID, nil)
	e.invoice(b, "POST", path(voided.ID, "void"), map[string]any{"reason": "Falscher Kunde"}, http.StatusOK)
	other, otherClient := e.ready()
	foreign := e.issued(other, otherClient, nil)
	for _, tt := range []struct {
		name, id, code string
		status         int
	}{
		{"draft", draft.ID, "invalid_state", http.StatusConflict},
		{"void", voided.ID, "invalid_state", http.StatusConflict},
		{"another workspace", foreign.ID, "not_found", http.StatusNotFound},
	} {
		t.Run(tt.name, func(t *testing.T) {
			e.fails(b, "POST", path(tt.id, "send"), noEmail, tt.status, tt.code)
		})
	}
	if at := e.sentAt(other, foreign.ID); at != nil {
		t.Fatalf("another workspace marked its invoice sent: %v", at)
	}
}

var unmark = map[string]any{"email": false, "sent": false}

// The undo of a mark as sent clears sent_at, and repeats harmlessly; an invoice that was emailed stays sent.
func TestUnmarkSent(t *testing.T) {
	for _, tt := range []struct {
		name    string
		first   map[string]any
		status  int
		cleared bool
	}{
		{"marked by hand", noEmail, http.StatusOK, true},
		{"never sent", nil, http.StatusOK, true},
		{"emailed", map[string]any{}, http.StatusConflict, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			e := newEnv(t)
			b, clientID := e.ready()
			inv := e.issued(b, clientID, nil)
			if tt.first != nil {
				e.do(b, "POST", path(inv.ID, "send"), tt.first, http.StatusOK, nil)
			}
			if tt.status == http.StatusOK {
				e.do(b, "POST", path(inv.ID, "send"), unmark, http.StatusOK, nil)
				e.do(b, "POST", path(inv.ID, "send"), unmark, http.StatusOK, nil)
			} else {
				e.fails(b, "POST", path(inv.ID, "send"), unmark, tt.status, "invalid_state")
			}
			if at := e.sentAt(b, inv.ID); (at == nil) != tt.cleared {
				t.Fatalf("sent_at %v, want cleared %v", at, tt.cleared)
			}
		})
	}
}

var (
	skip   = map[string]any{"email": false, "skipped": true}
	unskip = map[string]any{"email": false, "skipped": false}
)

// sendSkippedAt is the invoice's send_skipped_at as the API answers it.
func (e *env) sendSkippedAt(b *browser, id string) *time.Time {
	e.t.Helper()
	var out struct {
		Data struct {
			SendSkippedAt *time.Time `json:"send_skipped_at"`
		}
	}
	e.do(b, "GET", path(id), nil, http.StatusOK, &out)
	return out.Data.SendSkippedAt
}

// Skipping the Sent step records it once (a repeat is no new event), sends nothing, and Undo takes it back; an
// invoice sent already has nothing to skip.
func TestSkipSend(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	inv := e.issued(b, clientID, nil)
	e.do(b, "POST", path(inv.ID, "send"), skip, http.StatusOK, nil)
	e.do(b, "POST", path(inv.ID, "send"), skip, http.StatusOK, nil)
	if e.sendSkippedAt(b, inv.ID) == nil || e.sentAt(b, inv.ID) != nil {
		t.Fatal("skip not recorded, or the invoice was marked sent")
	}
	if len(e.mail.sent) != 0 {
		t.Fatalf("%d mails sent", len(e.mail.sent))
	}
	e.do(b, "POST", path(inv.ID, "send"), unskip, http.StatusOK, nil)
	e.do(b, "POST", path(inv.ID, "send"), unskip, http.StatusOK, nil)
	if at := e.sendSkippedAt(b, inv.ID); at != nil {
		t.Fatalf("undo left send_skipped_at %v", at)
	}
	var kinds []string
	rows, err := e.raw.Query(context.Background(), `SELECT kind FROM financial_events WHERE subject_id = $1
		AND kind LIKE 'invoice.send_%' ORDER BY seq`, inv.ID)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			t.Fatal(err)
		}
		kinds = append(kinds, k)
	}
	rows.Close()
	if !slices.Equal(kinds, []string{"invoice.send_skipped", "invoice.send_unskipped"}) {
		t.Fatalf("audit %v", kinds)
	}

	sent := e.issued(b, clientID, nil)
	e.do(b, "POST", path(sent.ID, "send"), noEmail, http.StatusOK, nil)
	e.fails(b, "POST", path(sent.ID, "send"), skip, http.StatusConflict, "invalid_state")
	voided := e.issued(b, clientID, nil)
	e.invoice(b, "POST", path(voided.ID, "void"), map[string]any{"reason": "Falscher Kunde"}, http.StatusOK)
	e.fails(b, "POST", path(voided.ID, "send"), skip, http.StatusConflict, "invalid_state")
}
