package imports

import (
	"context"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/aimodel"
	"helvetly.com/api/internal/store"
)

func TestBatchDoneNotifiesTheUploaderOnce(t *testing.T) {
	for _, c := range []struct {
		name   string
		reply  func(aimodel.Request) (aimodel.Reply, error)
		event  string
		detail string
	}{
		{"records", answer(`{"records":[{"name":"Acme AG"},{"name":"Beta GmbH"}]}`), "import.ready", `"records": 2`},
		{"nothing found", answer(`{"records":[]}`), "import.failed", "No records were found"},
		{"unreadable", answer("not JSON"), "import.failed", "could not be read"},
	} {
		t.Run(c.name, func(t *testing.T) {
			e := newEnv(t)
			e.consent("ws_a", "usr_a")
			admin := e.person("ws_a", "usr_b", "admin", nil)
			other := e.person("ws_b", "usr_c", "owner", nil)
			e.model.replies = append(e.model.replies, c.reply)
			b := decode[store.ImportBatch](t, e.upload("clients", map[string][]byte{"c.pdf": []byte("%PDF-1.7 fake")}))
			e.extracted(b.ID)
			e.extracted(b.ID) // a later run tells nobody again
			ctx := context.Background()
			got, err := e.db.Notifications(ctx, "ws_a", "usr_a", store.NotificationFilter{Limit: 50})
			if err != nil || len(got) != 1 || got[0].Event != c.event || !strings.Contains(string(got[0].Data), c.detail) ||
				!strings.Contains(string(got[0].Data), `"/clients"`) {
				t.Fatalf("uploader: %+v %v", got, err)
			}
			for _, s := range []*store.Session{admin, other} {
				if got, _ := e.db.Notifications(ctx, s.Workspace.ID, s.User.ID, store.NotificationFilter{Limit: 50}); len(got) != 0 {
					t.Fatalf("%s told: %+v", s.User.ID, got)
				}
			}
		})
	}
}

func TestBatchDoneRespectsPrefsAndWaitsForEveryFile(t *testing.T) {
	e := newEnv(t)
	e.consent("ws_a", "usr_a")
	ctx := context.Background()
	if err := e.db.SetUserNotificationPrefs(ctx, "usr_a", store.NotificationPrefs{"import.ready": {}}, time.Now()); err != nil {
		t.Fatal(err)
	}
	b := decode[store.ImportBatch](t, e.upload("clients", map[string][]byte{"c.csv": []byte(clientsCSV)}))
	if got := e.extracted(b.ID); got.Status != "review" {
		t.Fatalf("batch %+v", got)
	}
	if got, _ := e.db.Notifications(ctx, "ws_a", "usr_a", store.NotificationFilter{Limit: 50}); len(got) != 0 {
		t.Fatalf("switched off, still told: %+v", got)
	}
}

// The "ready to review" notification resolves once the import no longer waits for the uploader: every record
// created (or skipped), the import discarded, or expired. Until then it stays open.
func TestReadyNotificationResolvesWhenTheImportIsDone(t *testing.T) {
	open := func(e *env) bool {
		e.t.Helper()
		ctx := context.Background()
		if _, err := e.db.ResolveNotifications(ctx, "ws_a", "usr_a", time.Now()); err != nil {
			e.t.Fatal(err)
		}
		got, err := e.db.Notifications(ctx, "ws_a", "usr_a", store.NotificationFilter{Limit: 50})
		if err != nil || len(got) != 1 || got[0].Event != "import.ready" {
			e.t.Fatalf("bell %+v %v", got, err)
		}
		if (got[0].ResolvedAt == nil) != (got[0].ReadAt == nil) {
			e.t.Fatalf("resolved but unread: %+v", got[0])
		}
		return got[0].ResolvedAt == nil
	}
	for _, c := range []struct {
		name string
		act  func(e *env, b store.ImportBatch)
	}{
		{"imported", func(e *env, b store.ImportBatch) {
			ids := []string{b.Records[0].ID, b.Records[1].ID}
			e.do("POST", "/api/v1/imports/"+b.ID+"/commit", map[string]any{"record_ids": ids[:1]})
			if !open(e) {
				e.t.Fatal("resolved with a record still to review")
			}
			e.do("POST", "/api/v1/imports/"+b.ID+"/commit", map[string]any{"record_ids": ids[1:]})
		}},
		{"discarded", func(e *env, b store.ImportBatch) {
			if w := e.do("DELETE", "/api/v1/imports/"+b.ID, nil); w.Code != 204 {
				e.t.Fatalf("discard %d", w.Code)
			}
		}},
		{"expired", func(e *env, b store.ImportBatch) {
			e.idle(b, store.ImportExpiry+time.Minute)
			if err := e.s.ExpireTick(context.Background()); err != nil {
				e.t.Fatal(err)
			}
		}},
		{"every record skipped", func(e *env, b store.ImportBatch) {
			ids := []string{b.Records[0].ID, b.Records[1].ID}
			e.do("POST", "/api/v1/imports/"+b.ID+"/commit", map[string]any{"record_ids": ids,
				"resolutions": map[string]string{ids[0]: Skip, ids[1]: Skip}})
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			e := newEnv(t)
			e.consent("ws_a", "usr_a")
			e.model.replies = append(e.model.replies, answer(`{"records":[{"name":"Acme AG"},{"name":"Beta GmbH"}]}`))
			b := e.extracted(decode[store.ImportBatch](t, e.upload("clients", map[string][]byte{"c.pdf": []byte("%PDF-1.7 fake")})).ID)
			if len(b.Records) != 2 || !open(e) {
				t.Fatalf("not open after reading: %+v", b.Records)
			}
			c.act(e, b)
			if open(e) {
				t.Fatal("still open")
			}
		})
	}
}
