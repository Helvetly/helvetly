package main

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/store/storetest"
)

func TestVerifyChainCommand(t *testing.T) {
	ctx := context.Background()
	db, raw := storetest.New(t)
	url := raw.Config().ConnConfig.ConnString()
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	for _, ws := range []string{"wsp_a", "wsp_b"} {
		if err := db.CreateWorkspace(ctx, store.Workspace{ID: ws, Name: ws}, "UTC", now); err != nil {
			t.Fatal(err)
		}
		for _, kind := range []string{"invoice.issued", "payment.added"} {
			if err := db.LogEvent(ctx, store.FinancialEvent{WorkspaceID: ws, Kind: kind, SubjectType: "invoice",
				SubjectID: "inv_1", At: now, Payload: json.RawMessage(`{"total": 100}`)}); err != nil {
				t.Fatal(err)
			}
		}
	}
	run := func(args ...string) (string, error) {
		var out bytes.Buffer
		err := runVerifyChain(ctx, url, args, &out)
		return out.String(), err
	}

	if _, err := run("extra"); err == nil || !strings.Contains(err.Error(), "usage:") {
		t.Fatalf("stray argument: %v", err)
	}
	out, err := run()
	if err != nil || !strings.Contains(out, "ok      wsp_a  2 events") || !strings.Contains(out, "2 workspaces, 4 events, 0 broken") {
		t.Fatalf("intact chains: %v\n%s", err, out)
	}

	// Tampered as a superuser would, around the trigger: found, named, and the command fails.
	for _, sql := range []string{
		`ALTER TABLE financial_events DISABLE TRIGGER financial_events_append_only`,
		`UPDATE financial_events SET payload = '{"total": 1}' WHERE workspace_id = 'wsp_b' AND seq = 2`,
	} {
		if _, err := raw.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	out, err = run()
	if err == nil || !strings.Contains(out, "BROKEN  wsp_b  2 events, first bad seq 2") || !strings.Contains(out, "ok      wsp_a") {
		t.Fatalf("tampered chain: %v\n%s", err, out)
	}
	out, err = run("-workspace", "wsp_a")
	if err != nil || strings.Contains(out, "wsp_b") || !strings.Contains(out, "1 workspaces, 2 events, 0 broken") {
		t.Fatalf("one workspace: %v\n%s", err, out)
	}
}
