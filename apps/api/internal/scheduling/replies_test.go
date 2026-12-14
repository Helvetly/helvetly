package scheduling

import (
	"cmp"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"helvetly.com/api/internal/config"
	"helvetly.com/api/internal/inbound"
	"helvetly.com/api/internal/store"
)

const testWebhookSecret = "whsec_dGVzdC1zZWNyZXQtZm9yLXJlc2VuZC13ZWJob29rcw=="

// resendFake serves received emails as Resend's API does: the email, its raw message and its attachments.
type resendFake struct {
	srv   *httptest.Server
	mails map[string]fakeMail
	fail  atomic.Bool // answer 500 to everything
	calls atomic.Int32
}

type fakeMail struct {
	from, raw  string
	dmarc      string
	attachment string // a calendar only offered as an attachment (no raw message)
}

func newResendFake(t *testing.T) *resendFake {
	f := &resendFake{mails: map[string]fakeMail{}}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.calls.Add(1)
		if f.fail.Load() {
			http.Error(w, "down", http.StatusInternalServerError)
			return
		}
		parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
		switch {
		case len(parts) == 3 && parts[0] == "emails" && parts[1] == "receiving":
			if r.Header.Get("Authorization") != "Bearer re_test" {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			m := f.mails[parts[2]]
			out := map[string]any{"object": "email", "id": parts[2], "from": m.from,
				"authentication": map[string]any{"spf": "pass", "dkim": "pass", "dmarc": cmp.Or(m.dmarc, "pass")}}
			if m.raw != "" {
				out["raw"] = map[string]any{"download_url": f.srv.URL + "/raw/" + parts[2]}
			}
			if m.attachment != "" {
				out["attachments"] = []map[string]any{{"id": "att_1", "filename": "invite.ics", "content_type": "text/calendar", "size": len(m.attachment)}}
			}
			_ = json.NewEncoder(w).Encode(out)
		case len(parts) == 4 && parts[3] == "attachments":
			_ = json.NewEncoder(w).Encode(map[string]any{"object": "list", "data": []map[string]any{{"id": "att_1", "filename": "invite.ics",
				"content_type": "text/calendar; method=REPLY", "size": len(f.mails[parts[2]].attachment), "download_url": f.srv.URL + "/att/" + parts[2]}}})
		case len(parts) == 2 && parts[0] == "raw":
			_, _ = io.WriteString(w, f.mails[parts[1]].raw)
		case len(parts) == 2 && parts[0] == "att":
			_, _ = io.WriteString(w, f.mails[parts[1]].attachment)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(f.srv.Close)
	return f
}

// replyEnv is a batch with replies on, its webhook and the fake Resend behind it.
type replyEnv struct {
	*batch
	resend *resendFake
	hook   http.Handler
	seq    int
}

func newReplyEnv(t *testing.T) *replyEnv {
	x := &replyEnv{batch: newBatch(t), resend: newResendFake(t)}
	x.svc.SetReplies("in.helvetly.example")
	cfg := config.Inbound{Domain: "in.helvetly.example", APIKey: "re_test", WebhookSecret: testWebhookSecret, APIURL: x.resend.srv.URL}
	mux := http.NewServeMux()
	inbound.New(cfg, x.st, x.svc, slog.New(slog.NewTextHandler(io.Discard, nil))).Register(mux)
	x.hook = mux
	return x
}

// calendarReply is an iCalendar REPLY as Google sends it (the occurrence's RECURRENCE-ID in the series' zone).
func calendarReply(uid, recurrenceID, attendee, partstat string) string {
	rid := ""
	if recurrenceID != "" {
		rid = "RECURRENCE-ID;TZID=Europe/Zurich:" + recurrenceID + "\r\n"
	}
	return "BEGIN:VCALENDAR\r\nPRODID:-//Google Inc//Google Calendar 70.9054//EN\r\nVERSION:2.0\r\nMETHOD:REPLY\r\nBEGIN:VEVENT\r\n" +
		"UID:" + uid + "\r\n" + rid + "ATTENDEE;CUTYPE=INDIVIDUAL;PARTSTAT=" + partstat + ";CN=" + attendee + ":mailto:" + attendee + "\r\n" +
		"COMMENT:Sorry\\, I am ill.\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
}

// mime wraps a calendar as Google's reply email: a multipart/alternative with it base64 encoded.
func mimeReply(from, calendar string) string {
	return "From: " + from + "\r\nTo: reply@in.helvetly.example\r\nSubject: Accepted\r\nMIME-Version: 1.0\r\n" +
		"Content-Type: multipart/alternative; boundary=\"b1\"\r\n\r\n--b1\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nAccepted\r\n" +
		"--b1\r\nContent-Type: text/calendar; charset=UTF-8; method=REPLY\r\nContent-Transfer-Encoding: base64\r\n\r\n" +
		base64.StdEncoding.EncodeToString([]byte(calendar)) + "\r\n--b1--\r\n"
}

func sign(id string, at time.Time, body []byte) http.Header {
	key, _ := base64.StdEncoding.DecodeString(strings.TrimPrefix(testWebhookSecret, "whsec_"))
	ts := strconv.FormatInt(at.Unix(), 10)
	m := hmac.New(sha256.New, key)
	m.Write([]byte(id + "." + ts + "." + string(body)))
	h := http.Header{}
	h.Set("svix-id", id)
	h.Set("svix-timestamp", ts)
	h.Set("svix-signature", "v1,bm90LXRoaXMtb25l v1,"+base64.StdEncoding.EncodeToString(m.Sum(nil)))
	return h
}

// post delivers email.received for an email (stored in the fake under emailID) to the given address.
func (x *replyEnv) post(emailID, to string, m fakeMail) int {
	x.resend.mails[emailID] = m
	return x.postEvent(fmt.Sprintf(`{"type":"email.received","created_at":"2026-11-16T09:00:00Z","data":{"email_id":%q,"from":%q,"to":[%q],"cc":[],"bcc":[]}}`,
		emailID, m.from, to), time.Now())
}

func (x *replyEnv) postEvent(body string, at time.Time) int {
	x.seq++
	req := httptest.NewRequest(http.MethodPost, "/api/webhooks/resend", strings.NewReader(body))
	req.Header = sign(fmt.Sprintf("msg_%d", x.seq), at, []byte(body))
	rec := httptest.NewRecorder()
	x.hook.ServeHTTP(rec, req)
	return rec.Code
}

func (x *replyEnv) occurrence(id string) store.SchedOccurrence {
	x.t.Helper()
	o, err := x.st.Q.SchedOccurrence(context.Background(), x.ws.ID, id, false)
	if err != nil {
		x.t.Fatal(err)
	}
	return o
}

func TestReplyAddress(t *testing.T) {
	x := newReplyEnv(t)
	addr := x.svc.ReplyAddress(x.ws.ID)
	if !strings.HasPrefix(addr, "reply+"+x.ws.ID+".") || !strings.HasSuffix(addr, "@in.helvetly.example") {
		t.Fatalf("address %q", addr)
	}
	for _, c := range []struct {
		addr string
		ok   bool
	}{
		{addr, true},
		{strings.ToUpper(addr), true},
		{strings.Replace(addr, x.ws.ID, "wsp_other", 1), false},
		{"reply+" + x.ws.ID + "@in.helvetly.example", false},
		{strings.Replace(addr, "@in.helvetly.example", "@helvetly.example", 1), false},
		{"someone@in.helvetly.example", false},
	} {
		if id, ok := x.svc.ReplyWorkspace(c.addr); ok != c.ok || ok && id != x.ws.ID {
			t.Errorf("%q: %q %v", c.addr, id, ok)
		}
	}
	if x.svc.SetReplies(""); x.svc.ReplyAddress(x.ws.ID) != "" {
		t.Fatal("replies off: no address")
	}
}

// Now is Monday 16 Nov 2026, 10:00 in Zurich; the default policy gives 24 hours' notice and approves on-time cancels.
func TestCalendarReplyWebhook(t *testing.T) {
	const anna = "anna@mueller.example"
	for _, c := range []struct {
		name     string
		start    string // the one-off's start
		from     string
		attendee string
		partstat string
		to       string // "" = the workspace's reply address
		dmarc    string
		want     int
		reply    string // the session's client_reply afterwards
		status   string
		request  bool // an open cancel request
		notified int  // scheduling.client_replied notifications
	}{
		{name: "accepted", start: "2026-11-20T09:00", from: anna, attendee: anna, partstat: "ACCEPTED", want: 204, reply: "accepted", status: "scheduled"},
		{name: "tentative tells the host", start: "2026-11-20T09:00", from: anna, attendee: anna, partstat: "TENTATIVE", want: 204,
			reply: "tentative", status: "scheduled", notified: 1},
		{name: "declined on time cancels", start: "2026-11-20T09:00", from: anna, attendee: anna, partstat: "DECLINED", want: 204,
			reply: "declined", status: "cancelled_on_time", notified: 1},
		{name: "declined late asks the host", start: "2026-11-17T09:00", from: anna, attendee: anna, partstat: "DECLINED", want: 204,
			reply: "declined", status: "scheduled", request: true, notified: 1},
		{name: "another attendee is ignored", start: "2026-11-20T09:00", from: "eve@example.com", attendee: "eve@example.com",
			partstat: "DECLINED", want: 204, status: "scheduled"},
		{name: "someone else answering for the client is ignored", start: "2026-11-20T09:00", from: "eve@example.com", attendee: anna,
			partstat: "DECLINED", want: 204, status: "scheduled"},
		{name: "a sender failing DMARC is ignored", start: "2026-11-20T09:00", from: anna, attendee: anna, partstat: "DECLINED",
			dmarc: "fail", want: 204, status: "scheduled"},
		{name: "an unknown token is ignored", start: "2026-11-20T09:00", from: anna, attendee: anna, partstat: "DECLINED",
			to: "reply+wsp_nope.0123456789abcdef@in.helvetly.example", want: 204, status: "scheduled"},
	} {
		t.Run(c.name, func(t *testing.T) {
			x := newReplyEnv(t)
			o := x.series(c.start, nil, nil).Data.Occurrences[0]
			to := c.to
			if to == "" {
				to = "Praxis <" + x.svc.ReplyAddress(x.ws.ID) + ">"
			}
			cal := calendarReply(o.ID+"@app.example.com", "", c.attendee, c.partstat)
			if got := x.post("em_1", to, fakeMail{from: "Anna <" + c.from + ">", raw: mimeReply(c.from, cal), dmarc: c.dmarc}); got != c.want {
				t.Fatalf("status %d, want %d", got, c.want)
			}
			got := x.occurrence(o.ID)
			if deref(got.ClientReply) != c.reply || got.Status != c.status {
				t.Fatalf("reply %q status %q, want %q %q", deref(got.ClientReply), got.Status, c.reply, c.status)
			}
			if n := x.count(`SELECT count(*) FROM scheduling_requests WHERE occurrence_id = $1 AND status = 'pending'`, o.ID); (n == 1) != c.request {
				t.Fatalf("%d open requests", n)
			}
			if n := x.notifications("scheduling.client_replied"); n != c.notified {
				t.Fatalf("%d notifications, want %d", n, c.notified)
			}
			if n := x.notifications("scheduling.cancel_requested") + x.notifications("scheduling.cancelled_by_client"); n != 0 {
				t.Fatalf("the host is told once, not also as a portal cancel (%d)", n)
			}
			if c.reply != "" {
				if n := x.count(`SELECT count(*) FROM financial_events WHERE workspace_id = $1 AND kind = 'scheduling.calendar_replied'`, x.ws.ID); n != 1 {
					t.Fatalf("%d audit rows", n)
				}
			}
		})
	}
}

func TestCalendarReplySeries(t *testing.T) {
	const anna = "anna@mueller.example"
	x := newReplyEnv(t)
	occs := x.series("2026-11-20T09:00", map[string]any{"freq": "weekly", "count": 3}, nil).Data.Occurrences
	uid := occs[0].EventID + "@app.example.com"
	to := x.svc.ReplyAddress(x.ws.ID)

	// One occurrence: its RECURRENCE-ID, the original start in the series' zone.
	x.post("em_one", to, fakeMail{from: anna, raw: mimeReply(anna, calendarReply(uid, "20261127T090000", anna, "ACCEPTED"))})
	if r := x.occurrence(occs[1].ID).ClientReply; deref(r) != "accepted" || x.occurrence(occs[0].ID).ClientReply != nil {
		t.Fatalf("one occurrence: %v", r)
	}
	// The whole series, as an attachment only: every open future session.
	x.post("em_all", to, fakeMail{from: anna, attachment: calendarReply(uid, "", anna, "TENTATIVE")})
	for _, o := range occs {
		if r := deref(x.occurrence(o.ID).ClientReply); r != "tentative" {
			t.Fatalf("%s: %q", o.ID, r)
		}
	}
	if n := x.notifications("scheduling.client_replied"); n != 1 {
		t.Fatalf("one notification for the series, got %d", n)
	}
	// A new time asks again: the answer no longer counts.
	x.do(x.b, "PATCH", "/api/v1/scheduling/occurrences/"+occs[2].ID, map[string]any{"scope": "this", "starts_local": "2026-12-04T11:00"}, http.StatusOK, nil)
	if r := x.occurrence(occs[2].ID).ClientReply; r != nil {
		t.Fatalf("moved session keeps %q", *r)
	}
}

func TestCalendarReplyWebhookDelivery(t *testing.T) {
	const anna = "anna@mueller.example"
	x := newReplyEnv(t)
	o := x.series("2026-11-20T09:00", nil, nil).Data.Occurrences[0]
	to := x.svc.ReplyAddress(x.ws.ID)
	m := fakeMail{from: anna, raw: mimeReply(anna, calendarReply(o.ID+"@app.example.com", "", anna, "TENTATIVE"))}
	event := func(id string) string {
		return fmt.Sprintf(`{"type":"email.received","data":{"email_id":%q,"to":[%q]}}`, id, to)
	}
	x.resend.mails["em_1"] = m

	if got := x.postEvent(`{"type":"email.sent","data":{"email_id":"em_1"}}`, time.Now()); got != 204 || x.resend.calls.Load() != 0 {
		t.Fatalf("another event: %d, %d calls", got, x.resend.calls.Load())
	}
	if got := x.postEvent(event("em_1"), time.Now().Add(-6*time.Minute)); got != 401 {
		t.Fatalf("stale timestamp: %d", got)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/webhooks/resend", strings.NewReader(event("em_1")))
	req.Header = sign("msg_x", time.Now(), []byte(event("em_2"))) // signed for another body
	rec := httptest.NewRecorder()
	if x.hook.ServeHTTP(rec, req); rec.Code != 401 {
		t.Fatalf("bad signature: %d", rec.Code)
	}

	x.resend.fail.Store(true)
	if got := x.postEvent(event("em_1"), time.Now()); got != 503 {
		t.Fatalf("Resend down: %d", got)
	}
	x.resend.fail.Store(false)
	if got := x.postEvent(event("em_1"), time.Now()); got != 204 || deref(x.occurrence(o.ID).ClientReply) != "tentative" {
		t.Fatalf("the retry applies it: %d", got)
	}
	calls := x.resend.calls.Load()
	if got := x.postEvent(event("em_1"), time.Now()); got != 204 || x.resend.calls.Load() != calls {
		t.Fatalf("a repeat is handled once: %d, %d calls", got, x.resend.calls.Load()-calls)
	}
	if n := x.notifications("scheduling.client_replied"); n != 1 {
		t.Fatalf("%d notifications", n)
	}
}

func TestCalendarReplyWebhookOff(t *testing.T) {
	x := newBatch(t)
	mux := http.NewServeMux()
	inbound.New(config.Inbound{}, x.st, x.svc, slog.New(slog.NewTextHandler(io.Discard, nil))).Register(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/webhooks/resend", strings.NewReader("{}")))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("off: %d", rec.Code)
	}
}

func TestStartedSessionIgnoresReplies(t *testing.T) {
	const anna = "anna@mueller.example"
	x := newReplyEnv(t)
	o := x.series("2026-11-17T09:00", nil, nil).Data.Occurrences[0]
	x.mu.Lock()
	x.now = time.Date(2026, 11, 17, 8, 30, 0, 0, time.UTC) // half an hour in
	x.mu.Unlock()
	x.post("em_1", x.svc.ReplyAddress(x.ws.ID), fakeMail{from: anna, raw: mimeReply(anna, calendarReply(o.ID+"@app.example.com", "", anna, "DECLINED"))})
	if got := x.occurrence(o.ID); got.ClientReply != nil || got.Status != "scheduled" {
		t.Fatalf("started: %v %s", got.ClientReply, got.Status)
	}
}

func TestInvitationAsksForAReply(t *testing.T) {
	e := newEnv(t)
	box, _ := e.withEmails()
	b := e.workspace()
	client := e.client(b, "anna@mueller.example")
	body := map[string]any{"client_id": client, "title": "Coaching", "starts_local": "2026-12-01T09:00", "duration_minutes": 60}
	e.create(b, body)
	off := one(t, box)
	if off.Organizer != "" || off.Calendar.Events[0].RSVP {
		t.Fatalf("replies off: organizer %q, rsvp %v", off.Organizer, off.Calendar.Events[0].RSVP)
	}
	e.svc.SetReplies("in.helvetly.example")
	e.create(b, body)
	on := one(t, box)
	if on.Organizer != e.svc.ReplyAddress(b.workspace) || !strings.HasPrefix(on.Organizer, "reply+") || !on.Calendar.Events[0].RSVP {
		t.Fatalf("replies on: organizer %q, rsvp %v", on.Organizer, on.Calendar.Events[0].RSVP)
	}
}

func TestOccurrenceShowsTheReply(t *testing.T) {
	const anna = "anna@mueller.example"
	x := newReplyEnv(t)
	o := x.series("2026-11-20T09:00", nil, nil).Data.Occurrences[0]
	x.post("em_1", x.svc.ReplyAddress(x.ws.ID), fakeMail{from: anna, raw: mimeReply(anna, calendarReply(o.ID+"@app.example.com", "", anna, "ACCEPTED"))})
	var got struct{ Data Occurrence }
	x.do(x.b, "GET", "/api/v1/scheduling/occurrences/"+o.ID, nil, http.StatusOK, &got)
	if r := got.Data.ClientReply; r == nil || r.Status != "accepted" || !r.At.Equal(fixedNow) {
		t.Fatalf("client_reply %+v", r)
	}
}
