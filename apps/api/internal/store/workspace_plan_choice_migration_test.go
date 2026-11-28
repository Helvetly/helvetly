package store

import "testing"

func TestWorkspacePlanChoiceMigration(t *testing.T) {
	ctx := t.Context()
	migrations, pool := migrationProvider(t)
	if _, err := migrations.UpTo(ctx, 103); err != nil {
		t.Fatal(err)
	}
	create := func(id string) {
		t.Helper()
		if _, err := pool.Exec(ctx, `INSERT INTO workspaces (id, name, created_at) VALUES ($1, $1, now())`, id); err != nil {
			t.Fatal(err)
		}
	}
	create("old")
	if _, err := migrations.UpTo(ctx, 104); err != nil {
		t.Fatal(err)
	}
	create("new")
	for id, want := range map[string]bool{"old": false, "new": true} {
		var required, unchosen bool
		err := pool.QueryRow(ctx, `SELECT plan_choice_required, plan_chosen_at IS NULL FROM workspaces WHERE id = $1`, id).Scan(&required, &unchosen)
		if err != nil || required != want || !unchosen {
			t.Fatalf("%s: required %v, no choice %v, error %v", id, required, unchosen, err)
		}
	}
}
