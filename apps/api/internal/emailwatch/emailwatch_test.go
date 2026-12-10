package emailwatch

import (
	"context"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"helvetly.com/api/internal/aimodel"
	"helvetly.com/api/internal/mail"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/store/storetest"
)

type sent struct{ n int }

func (s *sent) Send(context.Context, mail.Message) error { s.n++; return nil }

// model answers every check with its verdict and counts the calls.
type model struct {
	verdict string
	calls   int
}

func (m *model) Answer(context.Context, aimodel.Request) (aimodel.Reply, error) {
	m.calls++
	tokens := int64(120)
	return aimodel.Reply{Text: `{"verdict":"` + m.verdict + `","reason":"Asks strangers to verify a sale."}`, Tokens: &tokens}, nil
}
func (m *model) InputTokens(context.Context, aimodel.Request) (int64, error) { return 100, nil }
func (m *model) Card() aimodel.RateCard                                      { return aimodel.RateCard{} }

func setup(t *testing.T, age time.Duration) (*store.Store, *pgxpool.Pool, string) {
	t.Helper()
	db, pool := storetest.New(t)
	db.EnableAdminAlerts()
	ws := "wsp_watch"
	if _, err := pool.Exec(t.Context(), `INSERT INTO workspaces (id, name, timezone, created_at) VALUES ($1, 'Posh INC', 'UTC', $2)`,
		ws, time.Now().Add(-age)); err != nil {
		t.Fatal(err)
	}
	return db, pool, ws
}

func alerts(t *testing.T, pool *pgxpool.Pool) []string {
	t.Helper()
	rows, err := pool.Query(t.Context(), `SELECT message FROM admin_alerts ORDER BY id`)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for rows.Next() {
		var m string
		if err := rows.Scan(&m); err != nil {
			t.Fatal(err)
		}
		out = append(out, m)
	}
	return out
}

func used(t *testing.T, pool *pgxpool.Pool, ws string, n int, at time.Time) {
	t.Helper()
	if _, err := pool.Exec(t.Context(), `INSERT INTO usage_events (workspace_id, resource, operation, params_hash, period, reserved, consumed, created_at, settled_at)
		VALUES ($1, $2, $3, '', $4, 0, $5, $6, $6)`, ws, store.EmailRecipients, at.String(), at.Format("2006-01"), n, at); err != nil {
		t.Fatal(err)
	}
}

// TestBurstAlertsOncePerQuietTime: 15 recipients in 10 minutes alert once; older sends and 14 recipients do not.
func TestBurstAlertsOncePerQuietTime(t *testing.T) {
	db, pool, ws := setup(t, 400*24*time.Hour) // an old workspace: no scam check
	w := &Watch{Sender: &sent{}, DB: db, Log: slog.Default()}
	msg := mail.Message{Workspace: ws, To: []string{"a@example.com"}, Subject: "Invoice 2026-001"}
	used(t, pool, ws, 100, time.Now().Add(-11*time.Minute))
	used(t, pool, ws, 14, time.Now().Add(-time.Minute))
	if err := w.Send(t.Context(), msg); err != nil || len(alerts(t, pool)) != 0 {
		t.Fatalf("14 recipients in the window alerted: %v %v", err, alerts(t, pool))
	}
	used(t, pool, ws, 1, time.Now())
	for range 2 {
		if err := w.Send(t.Context(), msg); err != nil {
			t.Fatal(err)
		}
	}
	got := alerts(t, pool)
	if len(got) != 1 || !strings.Contains(got[0], "Email burst: 15 recipients in 10 minutes") || !strings.Contains(got[0], "Posh INC") {
		t.Fatalf("burst alerts %v", got)
	}
	var queued int
	if err := pool.QueryRow(t.Context(), `SELECT count(*) FROM email_screenings`).Scan(&queued); err != nil || queued != 0 {
		t.Fatalf("an old workspace's email was queued for screening: %d %v", queued, err)
	}
}

// TestNewWorkspaceScamIsScreenedOnceAndAlerted: the same email twice is read once; a scam verdict alerts and the
// body is cleared; members' email is never queued.
func TestNewWorkspaceScamIsScreenedOnceAndAlerted(t *testing.T) {
	db, pool, ws := setup(t, time.Hour)
	w := &Watch{Sender: &sent{}, DB: db, Log: slog.Default(), Screen: true}
	msg := mail.Message{Workspace: ws, To: []string{"a@example.com", "b@example.com"}, Subject: "Invoice from last sale",
		HTML: "<p>Verify your sale here</p>"}
	for range 2 {
		if err := w.Send(t.Context(), msg); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Send(t.Context(), mail.Message{Workspace: ws, Members: true, Subject: "A member's notification"}); err != nil {
		t.Fatal(err)
	}
	m := &model{verdict: "scam"}
	s := &Screener{DB: db, Model: m, Log: slog.Default()}
	for {
		done, err := s.Tick(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		if done {
			break
		}
	}
	if m.calls != 1 {
		t.Fatalf("model calls %d, want 1", m.calls)
	}
	got := alerts(t, pool)
	if len(got) != 1 || !strings.Contains(got[0], "Likely scam email (2 recipients)") || !strings.Contains(got[0], "Subject: Invoice from last sale") {
		t.Fatalf("scam alerts %v", got)
	}
	var verdict, body string
	if err := pool.QueryRow(t.Context(), `SELECT verdict, body FROM email_screenings`).Scan(&verdict, &body); err != nil || verdict != "scam" || body != "" {
		t.Fatalf("screening %q body %q %v", verdict, body, err)
	}
}

// TestOkVerdictStaysQuietAndAllowanceWaits: an ok email alerts nobody; a day's used-up operator allowance leaves the
// email queued without asking the model.
func TestOkVerdictStaysQuietAndAllowanceWaits(t *testing.T) {
	db, pool, ws := setup(t, time.Hour)
	w := &Watch{Sender: &sent{}, DB: db, Log: slog.Default(), Screen: true}
	for _, subject := range []string{"Invoice 2026-001", "Invoice 2026-002"} {
		if err := w.Send(t.Context(), mail.Message{Workspace: ws, To: []string{"a@example.com"}, Subject: subject, Text: "Thank you."}); err != nil {
			t.Fatal(err)
		}
	}
	m := &model{verdict: "ok"}
	s := &Screener{DB: db, Model: m, Log: slog.Default()}
	if done, err := s.Tick(t.Context()); err != nil || done {
		t.Fatalf("first check: %v %v", done, err)
	}
	if len(alerts(t, pool)) != 0 {
		t.Fatalf("an ok email alerted: %v", alerts(t, pool))
	}
	if _, err := pool.Exec(t.Context(), `UPDATE operator_ai_usage SET tokens = $1`, operatorDailyTokens); err != nil {
		t.Fatal(err)
	}
	if done, err := s.Tick(t.Context()); err != nil || !done || m.calls != 1 {
		t.Fatalf("over the allowance: done %v err %v calls %d", done, err, m.calls)
	}
	var pending int
	if err := pool.QueryRow(t.Context(), `SELECT count(*) FROM email_screenings WHERE verdict IS NULL AND claimed_until > now()`).Scan(&pending); err != nil || pending != 1 {
		t.Fatalf("waiting emails %d %v", pending, err)
	}
}
