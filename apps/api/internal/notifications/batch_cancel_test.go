package notifications

import (
	"testing"

	"helvetly.com/api/internal/store"
)

// TestRenderClientBatchCancel: a client's portal batch names the count, the reason and the make-up outcome.
func TestRenderClientBatchCancel(t *testing.T) {
	session := `"occurrence_id":"soc_1","title":"Coaching","client_name":"Anna Muster","when":"Fri, 4 Dec 2026, 12:00–13:00 (Europe/Zurich)"`
	for _, c := range []struct{ event, data, title, body string }{
		{"scheduling.cancelled_by_client", `{` + session + `,"count":3,"reason":"Holiday","make_up":"added","make_up_dates":["Fri, 25 Dec 2026","Fri, 1 Jan 2027"]}`,
			"Anna Muster cancelled 3 sessions",
			"On time, so they do not count. · “Holiday” · Added at the end of the series: Fri, 25 Dec 2026; Fri, 1 Jan 2027."},
		{"scheduling.cancel_requested", `{` + session + `,"count":2,"late_count":1,"reason":"Ill","make_up":"declined"}`,
			"Anna Muster asks to cancel 2 sessions",
			"2 sessions · 1 late: it counts as a used session if you approve it. · “Ill” · The client chose not to add the cancelled sessions at the end of the series."},
		{"scheduling.cancel_requested", `{` + session + `,"count":1,"late":true,"reason":"Ill","make_up":"added","make_up_pending":1}`,
			"Anna Muster asks to cancel Coaching",
			"Fri, 4 Dec 2026, 12:00–13:00 (Europe/Zurich) · Late: it counts as a used session if you approve it. · “Ill” · Approving adds 1 more session at the end of the series."},
	} {
		m := render(store.Notification{Event: c.event, Data: []byte(c.data)}, english)
		if m.title != c.title || m.body != c.body {
			t.Errorf("%s:\n%q\n%q", c.event, m.title, m.body)
		}
	}
}
