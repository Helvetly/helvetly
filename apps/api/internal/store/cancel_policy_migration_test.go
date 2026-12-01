package store

import (
	"context"
	"testing"
)

// The old make-up switch becomes the cancellation policy: on moves to the end, off just cancels; a workspace without
// a row gets the new default.
func TestCancelPolicyMigration(t *testing.T) {
	ctx := context.Background()
	p, pool := migrationProvider(t)
	if _, err := p.UpTo(ctx, 121); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO workspaces (id, name, created_at) SELECT id, id, now() FROM unnest(ARRAY['on', 'off']) AS id`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO scheduling_settings (workspace_id, make_up_offer, updated_at)
		VALUES ('on', true, now()), ('off', false, now())`); err != nil {
		t.Fatal(err)
	}
	if _, err := p.UpTo(ctx, 122); err != nil {
		t.Fatal(err)
	}
	for ws, want := range map[string]string{"on": "move_to_end", "off": "cancel"} {
		var got string
		if err := pool.QueryRow(ctx, `SELECT cancel_policy FROM scheduling_settings WHERE workspace_id = $1`, ws).Scan(&got); err != nil || got != want {
			t.Fatalf("%s: %q %v, want %q", ws, got, err, want)
		}
	}
	if got := DefaultSchedSettings().CancelPolicy; got != "move_to_end" {
		t.Fatalf("default %q", got)
	}
}
