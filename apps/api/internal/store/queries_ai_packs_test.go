package store_test

import (
	"context"
	"reflect"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/store/storetest"
)

func TestPackNeed(t *testing.T) {
	for _, tc := range []struct {
		name        string
		used, drawn int64
		plan        *int64
		want        int64
	}{
		{"no plan recorded draws nothing", 900, 0, nil, 0},
		{"within the plan", 400, 0, ptr[int64](500), 0},
		{"exactly the plan", 500, 0, ptr[int64](500), 0},
		{"beyond the plan", 650, 0, ptr[int64](500), 150},
		{"beyond, part drawn already", 650, 100, ptr[int64](500), 50},
		{"drawn more than now beyond (plan grew)", 650, 300, ptr[int64](500), 0},
		{"plan of zero takes everything", 80, 30, ptr[int64](0), 50},
	} {
		if got := store.PackNeed(tc.used, tc.plan, tc.drawn); got != tc.want {
			t.Errorf("%s: PackNeed = %d, want %d", tc.name, got, tc.want)
		}
	}
}

func TestPackMicros(t *testing.T) {
	for _, tc := range []struct{ cost, tokens, left, want int64 }{
		{3_000_000, 5_000_000, 5_000_000, 3_000_000},
		{3_000_000, 5_000_000, 1, 0}, // rounded down
		{3_000_000, 5_000_000, 2, 1},
		{3_000_000, 5_000_000, 0, 0},
		{3_000_000, 0, 10, 0},
		{0, 5_000_000, 10, 0},
	} {
		if got := store.PackMicros(tc.cost, tc.tokens, tc.left); got != tc.want {
			t.Errorf("PackMicros(%d, %d, %d) = %d, want %d", tc.cost, tc.tokens, tc.left, got, tc.want)
		}
	}
}

func TestDrawPacks(t *testing.T) {
	a := store.PackLeft{ID: "a", Tokens: 100, Left: 40, Cost: 60}
	b := store.PackLeft{ID: "b", Tokens: 1000, Left: 1000, Cost: 600}
	for _, tc := range []struct {
		name  string
		packs []store.PackLeft
		need  int64
		want  []store.PackDraw
	}{
		{"nothing needed", []store.PackLeft{a, b}, 0, nil},
		{"from the first only", []store.PackLeft{a, b}, 30, []store.PackDraw{{"a", 30, 18}}},
		{"empties the first, then the next", []store.PackLeft{a, b}, 50, []store.PackDraw{{"a", 40, 24}, {"b", 10, 6}}},
		{"more than all hold takes all", []store.PackLeft{a, b}, 5000, []store.PackDraw{{"a", 40, 24}, {"b", 1000, 600}}},
		{"skips an empty pack", []store.PackLeft{{ID: "e", Tokens: 10, Left: 0, Cost: 6}, a}, 5, []store.PackDraw{{"a", 5, 3}}},
		{"no packs", nil, 10, nil},
	} {
		if got := store.DrawPacks(tc.packs, tc.need); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: DrawPacks = %+v, want %+v", tc.name, got, tc.want)
		}
	}
}

// Usage beyond the plan draws the oldest-expiring open pack first and for good, across months; expired packs give
// nothing; a refund takes back only unused tokens.
func TestAIPacksDrawAcrossMonths(t *testing.T) {
	s, _ := storetest.New(t)
	ctx := context.Background()
	now := time.Date(2026, 11, 20, 10, 0, 0, 0, time.UTC)
	if err := s.CreateWorkspace(ctx, store.Workspace{ID: "wsp_a", Name: "Acme"}, "UTC", now); err != nil {
		t.Fatal(err)
	}
	add := func(id, pool string, tokens int64, expires time.Time) {
		t.Helper()
		ok, err := s.AddAITokenPack(ctx, store.AITokenPack{SessionID: id, WorkspaceID: "wsp_a", Period: "2026-11", Pool: pool,
			Tokens: tokens, CostMicros: tokens * 3 / 5, ExpiresAt: expires}, now)
		if err != nil || !ok {
			t.Fatalf("add %s: %v %v", id, ok, err)
		}
	}
	add("cs_late", "heidi", 1000, now.AddDate(0, 3, 0))
	add("cs_soon", "heidi", 300, now.AddDate(0, 1, 0))
	add("cs_gone", "heidi", 500, now.Add(-time.Hour))
	add("cs_auto", "automation", 700, now.AddDate(0, 3, 0))
	spend := func(period string, at time.Time, tokens int64) store.HeidiUsage {
		t.Helper()
		var u store.HeidiUsage
		err := s.Tx(ctx, func(q store.Q) error {
			if err := q.SetAIPlanTokens(ctx, "wsp_a", "heidi", period, 500, at); err != nil {
				return err
			}
			cur, err := q.LockHeidiUsage(ctx, "wsp_a", "heidi", period, at)
			if err != nil {
				return err
			}
			cur.TokensUsed += tokens
			if err := q.SaveHeidiUsage(ctx, "wsp_a", "heidi", period, cur, at); err != nil {
				return err
			}
			u, err = q.HeidiUsage(ctx, "wsp_a", "heidi", period)
			return err
		})
		if err != nil {
			t.Fatal(err)
		}
		return u
	}
	if u := spend("2026-11", now, 400); u.PackTokens != 0 {
		t.Fatalf("within the plan drew %d", u.PackTokens)
	}
	if u := spend("2026-11", now, 200); u.PackTokens != 100 || u.PackMicros != 60 {
		t.Fatalf("100 beyond the plan: drew %d tokens %d micros", u.PackTokens, u.PackMicros)
	}
	b, err := s.AIPackBalance(ctx, "wsp_a", "heidi", now)
	if err != nil || b.Tokens != 1200 || b.NextExpiry == nil || !b.NextExpiry.Equal(now.AddDate(0, 1, 0)) {
		t.Fatalf("balance %+v %v, want 1200 tokens expiring first in a month", b, err)
	}
	// December: the plan's 500 again, then the rest of the soon pack and some of the late one.
	dec := now.AddDate(0, 0, 15)
	if u := spend("2026-12", dec, 800); u.PackTokens != 300 {
		t.Fatalf("December drew %d, want 300", u.PackTokens)
	}
	packs, err := s.AITokenPacks(ctx, "wsp_a")
	if err != nil {
		t.Fatal(err)
	}
	used := map[string]int64{}
	for _, p := range packs {
		used[p.SessionID] = p.Used
	}
	if want := map[string]int64{"cs_soon": 300, "cs_late": 100, "cs_gone": 0, "cs_auto": 0}; !reflect.DeepEqual(used, want) {
		t.Fatalf("used %v, want %v", used, want)
	}
	// A full refund of the late pack takes back only what is unused, and never less on a replay.
	late := store.AITokenPack{SessionID: "cs_late", WorkspaceID: "wsp_a", Pool: "heidi", Period: "2026-11", Tokens: 1000}
	if revoked, ok, err := s.RevokeAITokenPack(ctx, late, 1000, dec); err != nil || !ok || revoked != 900 {
		t.Fatalf("revoke: %d %v %v, want 900", revoked, ok, err)
	}
	if _, ok, err := s.RevokeAITokenPack(ctx, late, 400, dec); err != nil || ok {
		t.Fatalf("a smaller revoke changed it: %v %v", ok, err)
	}
	if b, err := s.AIPackBalance(ctx, "wsp_a", "heidi", dec); err != nil || b.Tokens != 0 || b.NextExpiry != nil {
		t.Fatalf("balance after the refund %+v %v", b, err)
	}
	if b, err := s.AIPackBalance(ctx, "wsp_a", "automation", dec); err != nil || b.Tokens != 700 || b.Micros != 420 {
		t.Fatalf("automation balance %+v %v: Heidi's usage must never draw it", b, err)
	}
	// A revoke before the credit records the pack with it taken back; the late credit adds nothing more.
	early := store.AITokenPack{SessionID: "cs_early", WorkspaceID: "wsp_a", Pool: "automation", Period: "2026-12", Tokens: 100,
		CostMicros: 60, ExpiresAt: dec.AddDate(0, 3, 0)}
	if revoked, ok, err := s.RevokeAITokenPack(ctx, early, 100, dec); err != nil || !ok || revoked != 100 {
		t.Fatalf("early revoke %d %v %v", revoked, ok, err)
	}
	if ok, err := s.AddAITokenPack(ctx, early, dec); err != nil || ok {
		t.Fatalf("late credit added: %v %v", ok, err)
	}
}
