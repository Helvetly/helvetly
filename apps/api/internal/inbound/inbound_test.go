package inbound

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"net/http"
	"strconv"
	"testing"
	"time"
)

func TestVerify(t *testing.T) {
	const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"
	key, _ := base64.StdEncoding.DecodeString("MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw")
	now := time.Unix(1_800_000_000, 0)
	body := []byte(`{"type":"email.received"}`)
	sig := func(id string, at time.Time, b []byte) string {
		m := hmac.New(sha256.New, key)
		m.Write([]byte(id + "." + strconv.FormatInt(at.Unix(), 10) + "." + string(b)))
		return "v1," + base64.StdEncoding.EncodeToString(m.Sum(nil))
	}
	for _, c := range []struct {
		name      string
		id        string
		at        time.Time
		signature string
		secret    string
		ok        bool
	}{
		{"valid", "msg_1", now, sig("msg_1", now, body), secret, true},
		{"one of several", "msg_1", now, "v1,AAAA " + sig("msg_1", now, body), secret, true},
		{"four minutes old", "msg_1", now.Add(-4 * time.Minute), sig("msg_1", now.Add(-4*time.Minute), body), secret, true},
		{"six minutes old", "msg_1", now.Add(-6 * time.Minute), sig("msg_1", now.Add(-6*time.Minute), body), secret, false},
		{"six minutes ahead", "msg_1", now.Add(6 * time.Minute), sig("msg_1", now.Add(6*time.Minute), body), secret, false},
		{"another id", "msg_2", now, sig("msg_1", now, body), secret, false},
		{"another body", "msg_1", now, sig("msg_1", now, []byte("{}")), secret, false},
		{"another version", "msg_1", now, "v2" + sig("msg_1", now, body)[2:], secret, false},
		{"another secret", "msg_1", now, sig("msg_1", now, body), "whsec_c2VjcmV0", false},
		{"no signature", "msg_1", now, "", secret, false},
	} {
		h := http.Header{}
		h.Set("svix-id", c.id)
		h.Set("svix-timestamp", strconv.FormatInt(c.at.Unix(), 10))
		h.Set("svix-signature", c.signature)
		if got := verify(c.secret, h, body, now); got != c.ok {
			t.Errorf("%s: %v", c.name, got)
		}
	}
}

func TestCalendarParts(t *testing.T) {
	const cal = "BEGIN:VCALENDAR\r\nMETHOD:REPLY\r\nEND:VCALENDAR\r\n"
	for _, c := range []struct {
		name, raw string
		want      int
	}{
		{"inline base64 alternative", "Content-Type: multipart/alternative; boundary=a\r\n\r\n--a\r\nContent-Type: text/plain\r\n\r\nYes\r\n" +
			"--a\r\nContent-Type: text/calendar; method=REPLY\r\nContent-Transfer-Encoding: base64\r\n\r\n" +
			base64.StdEncoding.EncodeToString([]byte(cal))[:20] + "\r\n" + base64.StdEncoding.EncodeToString([]byte(cal))[20:] + "\r\n--a--\r\n", 1},
		{"quoted-printable attachment in mixed", "Content-Type: multipart/mixed; boundary=m\r\n\r\n--m\r\n" +
			"Content-Type: multipart/alternative; boundary=a\r\n\r\n--a\r\nContent-Type: text/plain\r\n\r\nNo\r\n--a--\r\n" +
			"--m\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=\"invite.ics\"\r\n" +
			"Content-Transfer-Encoding: quoted-printable\r\n\r\nBEGIN:VCALENDAR=0D=0AMETHOD:REPLY=0D=0AEND:VCALENDAR=0D=0A\r\n--m--\r\n", 1},
		{"a single calendar body", "Content-Type: text/calendar; method=REPLY\r\n\r\n" + cal, 1},
		{"no calendar", "Content-Type: text/plain\r\n\r\nThanks!\r\n", 0},
	} {
		got := calendarParts([]byte("From: a@example.com\r\n" + c.raw))
		if len(got) != c.want || c.want == 1 && string(got[0]) != cal {
			t.Errorf("%s: %q", c.name, got)
		}
	}
}
