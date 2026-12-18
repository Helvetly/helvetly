package calsync

import (
	"cmp"
	"context"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

// TestAdoptedEventsAreUpdatedNotDuplicated: instances of a provider series are imported with their series; sessions
// linked to them (as scheduling's "Connect existing events" does) are pushed as updates of those events, never as new
// ones; a later session of the adopted series gets no event of ours and links to the provider's instance when the
// import sees it; a move outside still reaches the session; a disconnect leaves the member's own events in place.
func TestAdoptedEventsAreUpdatedNotDuplicated(t *testing.T) {
	for _, provider := range []string{"google", "microsoft"} {
		t.Run(provider, func(t *testing.T) {
			ctx := context.Background()
			e := newEnv(t)
			b := e.workspace(pro, "member")
			e.connect(b, provider)
			c := e.connection(b, provider)
			primary := e.fake.PrimaryCalendar(provider)
			start := e.clock.Add(48 * time.Hour)
			var ids []string
			for i := range 3 {
				at := start.AddDate(0, 0, 7*i)
				id := e.fake.AddEvent(provider, primary, at, at.Add(time.Hour), false)
				e.fake.Recur(provider, primary, id, "rec1")
				e.fake.Describe(provider, primary, id, "DDC online Fatima", "", "")
				ids = append(ids, id)
			}
			e.makeDue()
			e.svc.ImportTick(ctx)
			series := externalID(primary, "rec1")
			blocks, err := e.st.CalendarBusy(ctx, b.ws, []string{b.userID}, e.clock, e.clock.Add(horizon))
			if err != nil || len(blocks) != 3 {
				t.Fatalf("busy %+v %v", blocks, err)
			}
			for _, bl := range blocks {
				if bl.SeriesID != series {
					t.Fatalf("series of %+v", bl)
				}
			}

			// linked: the first two instances to one series' sessions; the third session is past what was imported
			occ1 := e.session(b, b.userID, start)
			occ2 := e.session(b, b.userID, start.AddDate(0, 0, 7))
			third := start.AddDate(0, 0, 14)
			occ3ID := auth.NewID("soc")
			err = e.st.Tx(ctx, func(q store.Q) error {
				if _, err := q.MaterialiseOccurrences(ctx, b.ws, occ1.EventID, []store.SchedSlot{{ID: occ3ID, OriginalStart: third,
					StartsAt: third, EndsAt: third.Add(time.Hour)}}, "scheduled", nil, e.clock); err != nil {
					return err
				}
				for i, o := range []store.SchedOccurrence{occ1, occ2} {
					if err := q.SaveCalendarLink(ctx, store.CalendarLink{ConnectionID: c.ID, OccurrenceID: o.ID,
						ExternalID: externalID(primary, ids[i]), PushedSequence: o.Sequence, Adopted: true}); err != nil {
						return err
					}
				}
				if err := q.SaveAdoptedSeries(ctx, c.ID, series, occ1.EventID); err != nil {
					return err
				}
				if err := q.SaveCalendarBusy(ctx, c.ID, nil, []string{externalID(primary, ids[0]), externalID(primary, ids[1])}); err != nil {
					return err
				}
				return q.EnqueueCalendarPush(ctx, b.ws, []string{occ1.ID, occ2.ID, occ3ID}, e.clock)
			})
			if err != nil {
				t.Fatal(err)
			}
			e.svc.PushTick(ctx)
			events := e.fake.Events(provider, primary)
			if len(events) != 3 {
				t.Fatalf("pushed as new events: %+v", events)
			}
			updated := 0
			for _, ev := range events {
				if strings.HasPrefix(ev.Summary, "Lesson") {
					updated++
				}
			}
			if updated != 2 {
				t.Fatalf("adopted events not updated in place: %+v", events)
			}
			if _, err := e.st.CalendarLink(ctx, c.ID, occ3ID); err == nil {
				t.Fatal("the later session got an event of ours")
			}

			// the import sees the third instance: it links to the series' session there and stops being busy
			e.fake.Describe(provider, primary, ids[2], "DDC online Fatima", "Zoom", "")
			e.makeDue()
			e.svc.ImportTick(ctx)
			link, err := e.st.CalendarLink(ctx, c.ID, occ3ID)
			if err != nil || !link.Adopted || link.ExternalID != externalID(primary, ids[2]) {
				t.Fatalf("third instance not adopted: %+v %v", link, err)
			}
			if blocks, _ := e.st.CalendarBusy(ctx, b.ws, []string{b.userID}, e.clock, e.clock.Add(horizon)); len(blocks) != 0 {
				t.Fatalf("adopted instances still busy: %+v", blocks)
			}

			// moved in the calendar: the session's own reschedule
			moved := start.Add(2 * time.Hour)
			e.fake.Move(provider, primary, ids[0], moved, moved.Add(time.Hour))
			e.makeDue()
			e.svc.ImportTick(ctx)
			if len(e.mover.moves) != 1 || e.mover.moves[0].occurrence != occ1.ID {
				t.Fatalf("moves %+v", e.mover.moves)
			}

			// disconnecting leaves the member's own events where they are
			if status, _ := e.do(b, "DELETE", "/api/v1/scheduling/calendars/"+c.ID, nil); status != 204 {
				t.Fatalf("disconnect %d", status)
			}
			if n := len(e.fake.Events(provider, primary)); n != 3 {
				t.Fatalf("adopted events deleted on disconnect: %d left", n)
			}
		})
	}
}

// TestAdoptedSeriesMovedOutside: moving or splitting an adopted series in the provider gives its instances new ids
// (the old ones removed); the sessions follow as one series move with their links on the new instances, never
// detached and never busy time. One instance moved is its own reschedule; one deleted still detaches.
func TestAdoptedSeriesMovedOutside(t *testing.T) {
	tests := []struct {
		name    string
		from    int           // the first instance the host changed
		split   string        // the provider's new series ("this and following"), "" = the same series
		shift   time.Duration // how far the instances moved
		single  bool          // a single instance moved in place (its id kept)
		deleted bool          // a single instance deleted
	}{
		{name: "all events, new time", shift: 2 * time.Hour},
		{name: "all events, new day", shift: 24 * time.Hour},
		{name: "this and following", from: 2, split: "rec1_R2", shift: time.Hour},
		{name: "one instance moved", from: 1, single: true, shift: time.Hour},
		{name: "one instance deleted", from: 1, deleted: true},
	}
	for _, provider := range []string{"google", "microsoft"} {
		for _, tc := range tests {
			t.Run(provider+"/"+tc.name, func(t *testing.T) {
				ctx := context.Background()
				e := newEnv(t)
				b := e.workspace(pro, "member")
				e.connect(b, provider)
				c := e.connection(b, provider)
				primary := e.fake.PrimaryCalendar(provider)
				start := e.clock.Add(48 * time.Hour)
				first := e.session(b, b.userID, start)
				occs := []string{first.ID}
				var ids []string
				err := e.st.Tx(ctx, func(q store.Q) error {
					for i := range 4 {
						at := start.AddDate(0, 0, 7*i)
						if i > 0 {
							id := auth.NewID("soc")
							if _, err := q.MaterialiseOccurrences(ctx, b.ws, first.EventID, []store.SchedSlot{{ID: id, OriginalStart: at,
								StartsAt: at, EndsAt: at.Add(time.Hour)}}, "scheduled", nil, e.clock); err != nil {
								return err
							}
							occs = append(occs, id)
						}
						ext := e.fake.AddEvent(provider, primary, at, at.Add(time.Hour), false)
						e.fake.Recur(provider, primary, ext, "rec1")
						ids = append(ids, ext)
						if err := q.SaveCalendarLink(ctx, store.CalendarLink{ConnectionID: c.ID, OccurrenceID: occs[i],
							ExternalID: externalID(primary, ext), Adopted: true}); err != nil {
							return err
						}
					}
					return q.SaveAdoptedSeries(ctx, c.ID, externalID(primary, "rec1"), first.EventID)
				})
				if err != nil {
					t.Fatal(err)
				}
				e.makeDue()
				e.svc.ImportTick(ctx)

				want := map[string]time.Time{}
				newIDs := map[string]string{} // occurrence → its new instance
				for i := tc.from; i < len(ids); i++ {
					at := start.AddDate(0, 0, 7*i).Add(tc.shift)
					switch {
					case tc.deleted:
						e.fake.Remove(provider, primary, ids[i])
					case tc.single:
						e.fake.Move(provider, primary, ids[i], at, at.Add(time.Hour))
					default:
						e.fake.Remove(provider, primary, ids[i])
						ext := e.fake.AddEvent(provider, primary, at, at.Add(time.Hour), false)
						e.fake.Recur(provider, primary, ext, cmp.Or(tc.split, "rec1"))
						want[occs[i]], newIDs[occs[i]] = at, ext
					}
					if tc.single || tc.deleted {
						break
					}
				}
				e.makeDue()
				e.svc.ImportTick(ctx)

				switch {
				case tc.single:
					if len(e.mover.series) != 0 || len(e.mover.moves) != 1 || e.mover.moves[0].occurrence != occs[1] {
						t.Fatalf("moves %+v, series %+v", e.mover.moves, e.mover.series)
					}
					return
				case tc.deleted:
					link, err := e.st.CalendarLink(ctx, c.ID, occs[1])
					if err != nil || link.State != "detached" || len(e.mover.series) != 0 {
						t.Fatalf("not detached: %+v %v, series %+v", link, err, e.mover.series)
					}
					return
				}
				split := ""
				if tc.split != "" {
					split = externalID(primary, tc.split)
				}
				if len(e.mover.series) != 1 || len(e.mover.moves) != 0 {
					t.Fatalf("moves %+v, series %+v", e.mover.moves, e.mover.series)
				}
				got := e.mover.series[0]
				if got.workspace != b.ws || got.connection != c.ID || got.split != split || got.source != provider || got.minutes != 60 ||
					len(got.starts) != len(want) {
					t.Fatalf("series move %+v, want %v", got, want)
				}
				for occ, at := range want {
					if !got.starts[occ].Equal(at) {
						t.Fatalf("%s to %v, want %v", occ, got.starts[occ], at)
					}
					link, err := e.st.CalendarLink(ctx, c.ID, occ)
					if err != nil || link.State != "ok" || !link.Adopted || link.ExternalID != externalID(primary, newIDs[occ]) {
						t.Fatalf("link of %s: %+v %v", occ, link, err)
					}
				}
				if blocks, _ := e.st.CalendarBusy(ctx, b.ws, []string{b.userID}, e.clock, e.clock.Add(horizon)); len(blocks) != 0 {
					t.Fatalf("moved instances are busy time: %+v", blocks)
				}
				if split != "" {
					if ev, err := e.st.AdoptedSeriesEvent(ctx, c.ID, split); err != nil || ev != first.EventID {
						t.Fatalf("split series adopted by %q: %v", ev, err)
					}
				}
			})
		}
	}
}
