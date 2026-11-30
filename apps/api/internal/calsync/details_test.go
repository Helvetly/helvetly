package calsync

import (
	"bytes"
	"context"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
)

func TestDetailsSealing(t *testing.T) {
	s := newSealer(bytes.Repeat([]byte{3}, 32))
	d := store.BusyDetails{Title: "DDC online Clark", Location: "Lüssiweg 2B, 6300 Zug", URL: "https://calendar.google.com/x"}
	sealed, err := s.sealDetails("wsp_a", "cal_1", "primary|ev1", d)
	if err != nil || bytes.Contains(sealed, []byte("Clark")) || bytes.Contains(sealed, []byte("Zug")) {
		t.Fatalf("sealed %q %v", sealed, err)
	}
	block := store.BusyBlock{ConnectionID: "cal_1", ExternalID: "primary|ev1", Sealed: sealed}
	if got, err := s.openDetails("wsp_a", block); err != nil || got == nil || *got != d {
		t.Fatalf("open %+v %v", got, err)
	}
	for _, c := range []struct {
		name string
		ws   string
		b    store.BusyBlock
	}{
		{"another workspace", "wsp_b", block},
		{"another connection", "wsp_a", store.BusyBlock{ConnectionID: "cal_2", ExternalID: block.ExternalID, Sealed: sealed}},
		{"another event", "wsp_a", store.BusyBlock{ConnectionID: "cal_1", ExternalID: "primary|ev2", Sealed: sealed}},
	} {
		if _, err := s.openDetails(c.ws, c.b); err == nil {
			t.Fatalf("opened for %s", c.name)
		}
	}
	if sealed, err := s.sealDetails("wsp_a", "cal_1", "primary|ev1", store.BusyDetails{}); sealed != nil || err != nil {
		t.Fatalf("empty details sealed: %q %v", sealed, err)
	}
	if got, err := s.openDetails("wsp_a", store.BusyBlock{}); got != nil || err != nil {
		t.Fatalf("a row without details: %+v %v", got, err)
	}
}

func TestCleanDetails(t *testing.T) {
	long := strings.Repeat("a", maxDescription+10)
	for _, c := range []struct {
		name string
		in   store.BusyDetails
		want store.BusyDetails
	}{
		{"plain", store.BusyDetails{Title: " DDC online\n Clark ", Location: "Lüssiweg 2B,  6300 Zug", URL: "https://x.test/e"},
			store.BusyDetails{Title: "DDC online Clark", Location: "Lüssiweg 2B, 6300 Zug", URL: "https://x.test/e"}},
		{"google html description", store.BusyDetails{Title: "T", Description: "<p>Agenda &amp; notes</p><br>Bring <b>slides</b>\n\n\n\nBye"},
			store.BusyDetails{Title: "T", Description: "Agenda & notes\n\nBring slides\n\nBye"}},
		{"not an https link", store.BusyDetails{Title: "T", URL: "javascript:alert(1)"}, store.BusyDetails{Title: "T"}},
		{"capped", store.BusyDetails{Title: strings.Repeat("t", maxTitle+1), Description: long},
			store.BusyDetails{Title: strings.Repeat("t", maxTitle-1) + "…", Description: long[:maxDescription-1] + "…"}},
		{"all day kept", store.BusyDetails{Title: "Holiday", AllDay: true}, store.BusyDetails{Title: "Holiday", AllDay: true}},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := cleanDetails(c.in); got != c.want {
				t.Fatalf("got %+v\nwant %+v", got, c.want)
			}
		})
	}
}

// TestImportDetailsVisibility: each provider's event details come in sealed; the calendar's member sees them, another
// member sees only busy until the member shares that calendar (audited), and nothing but a personal session gets them.
func TestImportDetailsVisibility(t *testing.T) {
	for _, c := range []struct{ provider, link string }{
		{"google", "https://calendar.google.com/calendar/event?eid="},
		{"microsoft", "https://outlook.office365.com/owa/?itemid="},
	} {
		t.Run(c.provider, func(t *testing.T) {
			e := newEnv(t)
			owner := e.workspace(pro, "member")
			other := e.member(owner.ws, "member")
			e.connect(owner, c.provider)
			conn := e.connection(owner, c.provider)
			primary := e.fake.PrimaryCalendar(c.provider)
			start := e.clock.Add(24 * time.Hour)
			id := e.fake.AddEvent(c.provider, primary, start, start.Add(90*time.Minute), false)
			e.fake.Describe(c.provider, primary, id, "DDC online Clark", "Lüssiweg 2B, 6300 Zug", "<p>Agenda</p><br>Bring notes")
			day := e.fake.AddEvent(c.provider, primary, start.Add(48*time.Hour), start.Add(72*time.Hour), false)
			e.fake.change(c.provider, primary, day, func(ev *FakeEvent) { ev.AllDay = true })
			e.svc.ImportTick(context.Background())

			if n := e.count(`SELECT count(*) FROM calendar_busy WHERE connection_id = $1 AND details IS NOT NULL
				AND position('Clark'::bytea IN details) = 0`, conn.ID); n != 2 {
				t.Fatalf("details not stored sealed: %d", n)
			}
			busy := func(viewer string, details bool) []store.BusyBlock {
				t.Helper()
				list, err := e.svc.BusyFor(context.Background(), e.st.Q, owner.ws, viewer, []string{owner.userID}, e.clock, e.clock.Add(horizon), details)
				if err != nil || len(list) != 2 {
					t.Fatalf("busy %+v %v", list, err)
				}
				for _, b := range list {
					if b.Sealed != nil {
						t.Fatal("sealed bytes handed out")
					}
				}
				return list
			}
			got := busy(owner.userID, true)
			want := store.BusyDetails{Title: "DDC online Clark", Location: "Lüssiweg 2B, 6300 Zug", Description: "Agenda\n\nBring notes",
				URL: c.link + id}
			if got[0].Details == nil || *got[0].Details != want || got[0].CalendarName == "" || got[0].Provider != c.provider {
				t.Fatalf("owner sees %+v", got[0])
			}
			if got[1].Details == nil || !got[1].Details.AllDay {
				t.Fatalf("all-day event: %+v", got[1].Details)
			}
			for _, v := range []struct {
				name    string
				viewer  string
				details bool
			}{{"another member", other.userID, true}, {"the owner through a token or Heidi", owner.userID, false}} {
				for _, b := range busy(v.viewer, v.details) {
					if b.Details != nil {
						t.Fatalf("%s sees details: %+v", v.name, b.Details)
					}
				}
			}

			// another member may not share the owner's calendar; the owner shares it
			path := "/api/v1/scheduling/calendars/" + conn.ID
			if status, _ := e.do(other, "PATCH", path, map[string]any{"shared_calendar_ids": []string{primary}}); status != 404 {
				t.Fatalf("another member shares: %d", status)
			}
			if status, _ := e.do(owner, "PATCH", path, map[string]any{"shared_calendar_ids": []string{"nope"}}); status != 422 {
				t.Fatalf("unknown calendar shared: %d", status)
			}
			status, out := e.do(owner, "PATCH", path, map[string]any{"shared_calendar_ids": []string{primary}})
			if status != 200 || stringOf(out["data"].(map[string]any)["shared_calendar_ids"]) != primary+"," {
				t.Fatalf("share: %d %v", status, out)
			}
			if got := busy(other.userID, true); got[0].Details == nil || got[0].Details.Title != "DDC online Clark" {
				t.Fatalf("another member with consent sees %+v", got[0].Details)
			}
			e.do(owner, "PATCH", path, map[string]any{"shared_calendar_ids": []string{primary}}) // no change: not audited again
			if n := e.count(`SELECT count(*) FROM financial_events WHERE workspace_id = $1 AND kind = 'scheduling.calendar_sharing_changed'
				AND position('Clark' IN payload::text) = 0`, owner.ws); n != 1 {
				t.Fatalf("sharing audited %d times", n)
			}
			if got := busy(other.userID, false); got[0].Details != nil {
				t.Fatal("shared details through a token")
			}
			e.do(owner, "PATCH", path, map[string]any{"shared_calendar_ids": []string{}})
			if got := busy(other.userID, true); got[0].Details != nil {
				t.Fatal("details shown after sharing was turned off")
			}
		})
	}
}
