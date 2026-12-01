package calsync

import (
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
