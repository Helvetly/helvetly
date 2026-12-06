package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/store/storetest"
)

func TestLoginLinkCommandPrivatePreview(t *testing.T) {
	t.Setenv("HELVETLY_PRIVATE_PREVIEW", "true")
	t.Setenv("AUTH_DEV_SIGNIN", "true")
	t.Setenv("PUBLIC_URL", "http://localhost:8000")
	t.Setenv("PORTAL_URL", "http://localhost:8081")
	t.Setenv("DATABASE_URL", "postgres://localhost:1/unused")
	var out bytes.Buffer
	if err := loginLinkCommand([]string{"-email", "ana@example.com"}, &out); err == nil ||
		!strings.Contains(err.Error(), "operator login links are unavailable in the private preview") || out.Len() != 0 {
		t.Fatalf("private preview login-link output=%q err=%v", out.String(), err)
	}
}

func TestLoginLinkCommand(t *testing.T) {
	ctx := context.Background()
	db, raw := storetest.New(t)
	now := time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC)
	for _, sql := range []string{
		`INSERT INTO users (id, email, name, created_at, updated_at) VALUES ('usr_a', 'ana@example.com', 'Ana', now(), now())`,
		`INSERT INTO workspaces (id, name, timezone, created_at) VALUES ('wsp_a', 'Ana', 'UTC', now()), ('wsp_b', 'Other', 'UTC', now())`,
	} {
		if _, err := raw.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	if err := db.AddMember(ctx, "wsp_a", "usr_a", "owner", now); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, err string
		args      []string
	}{
		{"no email", "usage:", nil},
		{"stray argument", "usage:", []string{"-email", "ana@example.com", "extra"}},
		{"ttl too short", "-ttl must be", []string{"-email", "ana@example.com", "-ttl", "30s"}},
		{"ttl too long", "-ttl must be", []string{"-email", "ana@example.com", "-ttl", "721h"}},
		{"unknown email", "no account with", []string{"-email", "nobody@example.com"}},
		{"not a member", "not a member of the workspace wsp_b", []string{"-email", "ana@example.com", "-workspace", "wsp_b"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var out bytes.Buffer
			if err := runLoginLink(ctx, db, "https://app.example.com", tc.args, &out, now); err == nil || !strings.Contains(err.Error(), tc.err) {
				t.Fatalf("err %v, want %q", err, tc.err)
			}
		})
	}

	var out bytes.Buffer
	if err := runLoginLink(ctx, db, "https://app.example.com/", []string{"-email", " Ana@Example.com ", "-ttl", "2h", "-note", "OAuth review"}, &out, now); err != nil {
		t.Fatal(err)
	}
	url, rest, _ := strings.Cut(out.String(), "\n")
	token, ok := strings.CutPrefix(url, "https://app.example.com/signin/link#")
	if !ok || token == "" || !strings.Contains(rest, "until 2026-11-30T14:00:00Z") {
		t.Fatalf("output: %q", out.String())
	}
	sum := sha256.Sum256([]byte(token))
	var l store.LoginLink
	var expires time.Time
	if err := raw.QueryRow(ctx, `SELECT id, user_id, workspace_id, note, expires_at FROM login_links WHERE token_hash = $1`,
		hex.EncodeToString(sum[:])).Scan(&l.ID, &l.UserID, &l.WorkspaceID, &l.Note, &expires); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(l.ID, "lnk_") || l.UserID != "usr_a" || l.WorkspaceID != "wsp_a" || l.Note != "OAuth review" || !expires.Equal(now.Add(2*time.Hour)) {
		t.Fatalf("link: %+v %s", l, expires)
	}
	out.Reset()
	if err := runLoginLink(ctx, db, "https://app.example.com", []string{"-email", "ana@example.com", "-reusable"}, &out, now); err != nil || !strings.Contains(out.String(), ", any number of times, until ") {
		t.Fatalf("reusable: %q %v", out.String(), err)
	}
	if n := 0; raw.QueryRow(ctx, `SELECT count(*) FROM login_links WHERE reusable`).Scan(&n) != nil || n != 1 {
		t.Fatalf("reusable links: %d", n)
	}
	var clear int
	if err := raw.QueryRow(ctx, `SELECT count(*) FROM login_links WHERE token_hash = $1`, token).Scan(&clear); err != nil || clear != 0 {
		t.Fatalf("the token is stored in clear: %d %v", clear, err)
	}
}
