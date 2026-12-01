package dashboard

import (
	"net/http"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
)

// activeMonth is one month of the active clients chart: the people with an engagement running in it, those whose
// first engagement started in it and those active the month before but not in it.
type activeMonth struct {
	Month  string `json:"month"`
	Active int    `json:"active"`
	New    int    `json:"new"`
	Ended  int    `json:"ended"`
}

// activeClientMonths is the chart's 24 months up to this one (a year to show and the year before to compare with).
const activeClientMonths = 24

func (s *Service) activeClients(w http.ResponseWriter, r *http.Request, sess store.Session) {
	if !permissions.Allows(sess.Role, sess.Scopes, "read:engagements") {
		s.auth.WriteError(w, r, auth.Error(http.StatusForbidden, "forbidden", "Reading engagements is not allowed.", nil))
		return
	}
	var spans []store.DashboardEngagementSpan
	err := s.db.DashboardRead(r.Context(), func(q store.Q) error {
		var err error
		spans, err = q.DashboardEngagementSpans(r.Context(), sess.Workspace.ID)
		return err
	})
	if err != nil {
		s.auth.WriteError(w, r, err)
		return
	}
	today, _ := time.Parse(time.DateOnly, sess.Workspace.Today(s.now()))
	w.Header().Set("Cache-Control", "private, no-store")
	auth.WriteJSON(w, http.StatusOK, map[string]any{"months": activeByMonth(spans, today)})
}

// activeByMonth counts, for each of the chart's months, the people an engagement was running for on any of its days.
// A person counts once a month however many engagements they have.
func activeByMonth(spans []store.DashboardEngagementSpan, today time.Time) []activeMonth {
	this := time.Date(today.Year(), today.Month(), 1, 0, 0, 0, 0, time.UTC)
	first := this.AddDate(0, 1-activeClientMonths, 0)
	firstMonth := map[string]string{} // person: the month of their first engagement
	for _, s := range spans {
		if m := s.Start[:7]; firstMonth[s.Person] == "" || m < firstMonth[s.Person] {
			firstMonth[s.Person] = m
		}
	}
	activeIn := func(month time.Time) map[string]bool {
		from, to := month.Format(time.DateOnly), month.AddDate(0, 1, -1).Format(time.DateOnly)
		people := map[string]bool{}
		for _, s := range spans {
			if s.Start <= to && (s.End == nil || *s.End >= from) {
				people[s.Person] = true
			}
		}
		return people
	}
	out := make([]activeMonth, 0, activeClientMonths)
	before := activeIn(first.AddDate(0, -1, 0))
	for m := first; !m.After(this); m = m.AddDate(0, 1, 0) {
		now := activeIn(m)
		month := activeMonth{Month: m.Format("2006-01"), Active: len(now)}
		for person := range now {
			if firstMonth[person] == month.Month {
				month.New++
			}
		}
		for person := range before {
			if !now[person] {
				month.Ended++
			}
		}
		out = append(out, month)
		before = now
	}
	return out
}
