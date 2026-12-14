package ical

import (
	"reflect"
	"strings"
	"testing"
	"time"
)

// googleReply is how Google Calendar answers an invitation to one occurrence of a series (hand-written sample).
const googleReply = "BEGIN:VCALENDAR\r\nPRODID:-//Google Inc//Google Calendar 70.9054//EN\r\nVERSION:2.0\r\n" +
	"CALSCALE:GREGORIAN\r\nMETHOD:REPLY\r\nBEGIN:VEVENT\r\nDTSTART:20261215T080000Z\r\nDTEND:20261215T085000Z\r\n" +
	"DTSTAMP:20261124T101500Z\r\nORGANIZER;CN=Praxis Müller:mailto:reply+wsp_x.0123456789abcdef@in.helvetly.com\r\n" +
	"UID:sev_abc@app.helvetly.com\r\nRECURRENCE-ID;TZID=Europe/Zurich:20261215T090000\r\n" +
	"ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=anna@e\r\n xample.com;X-NUM-GUESTS=0:mailto:anna@e\r\n" +
	" xample.com\r\nSEQUENCE:3\r\nSTATUS:CONFIRMED\r\nSUMMARY:Coaching\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"

// outlookReply is Outlook's decline of a whole series, with a Windows zone and a comment (hand-written sample).
const outlookReply = "BEGIN:VCALENDAR\r\nMETHOD:REPLY\r\nPRODID:Microsoft Exchange Server 2010\r\nVERSION:2.0\r\n" +
	"BEGIN:VTIMEZONE\r\nTZID:W. Europe Standard Time\r\nBEGIN:STANDARD\r\nDTSTART:16010101T030000\r\n" +
	"TZOFFSETFROM:+0200\r\nTZOFFSETTO:+0100\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\nBEGIN:VEVENT\r\n" +
	"ATTENDEE;PARTSTAT=DECLINED;CN=Anna Muster:MAILTO:Anna@Example.com\r\nCOMMENT;LANGUAGE=de-CH:Ich bin leider\\, krank.\r\n" +
	"SUMMARY;LANGUAGE=de-CH:Abgelehnt: Coaching\r\nDTSTART;TZID=\"W. Europe Standard Time\":20261201T090000\r\n" +
	"UID:sev_abc@app.helvetly.com\r\nBEGIN:VALARM\r\nACTION:EMAIL\r\nATTENDEE;PARTSTAT=ACCEPTED:mailto:x@example.com\r\n" +
	"END:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"

func TestParseReply(t *testing.T) {
	for _, c := range []struct {
		name string
		in   string
		want []Reply
	}{
		{"google accepts an occurrence", googleReply, []Reply{{UID: "sev_abc@app.helvetly.com", RecurrenceID: "20261215T090000",
			RecurrenceZone: "Europe/Zurich", Attendee: "anna@example.com", PartStat: Accepted}}},
		{"outlook declines the series", outlookReply, []Reply{{UID: "sev_abc@app.helvetly.com", Attendee: "Anna@Example.com",
			PartStat: Declined, Comment: "Ich bin leider, krank."}}},
		{"tentative in utc, LF lines", "BEGIN:VCALENDAR\nMETHOD:REPLY\nBEGIN:VEVENT\nUID:soc_one@app.helvetly.com\n" +
			"RECURRENCE-ID:20261201T080000Z\nATTENDEE;PARTSTAT=TENTATIVE:mailto:b@example.com\nEND:VEVENT\nEND:VCALENDAR\n",
			[]Reply{{UID: "soc_one@app.helvetly.com", RecurrenceID: "20261201T080000", RecurrenceZone: "UTC", Attendee: "b@example.com", PartStat: Tentative}}},
		{"a request is no reply", strings.Replace(googleReply, "METHOD:REPLY", "METHOD:REQUEST", 1), nil},
		{"needs-action is no answer", strings.Replace(googleReply, "PARTSTAT=ACCEPTED", "PARTSTAT=NEEDS-ACTION", 1), nil},
		{"a date recurrence names no session", strings.Replace(googleReply, "RECURRENCE-ID;TZID=Europe/Zurich:20261215T090000",
			"RECURRENCE-ID;VALUE=DATE:20261215", 1), []Reply{{UID: "sev_abc@app.helvetly.com", Attendee: "anna@example.com", PartStat: Accepted}}},
		{"garbage", "not a calendar", nil},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := ParseReply([]byte(c.in)); !reflect.DeepEqual(got, c.want) {
				t.Fatalf("got %+v\nwant %+v", got, c.want)
			}
		})
	}
}

func TestRecurrenceAt(t *testing.T) {
	zurich := load(t, "Europe/Zurich")
	want := time.Date(2026, 12, 15, 8, 0, 0, 0, time.UTC)
	for _, c := range []struct {
		name string
		r    Reply
		ok   bool
	}{
		{"named zone", Reply{RecurrenceID: "20261215T090000", RecurrenceZone: "Europe/Zurich"}, true},
		{"utc", Reply{RecurrenceID: "20261215T080000", RecurrenceZone: "UTC"}, true},
		{"windows zone reads as the series'", Reply{RecurrenceID: "20261215T090000", RecurrenceZone: "W. Europe Standard Time"}, true},
		{"floating reads as the series'", Reply{RecurrenceID: "20261215T090000"}, true},
		{"none", Reply{}, false},
		{"bad value", Reply{RecurrenceID: "tomorrow"}, false},
	} {
		got, ok := c.r.RecurrenceAt(zurich)
		if ok != c.ok || ok && !got.Equal(want) {
			t.Errorf("%s: %s %v", c.name, got, ok)
		}
	}
}

func TestRSVPAsksForAnAnswer(t *testing.T) {
	at := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	e := Event{UID: "soc_one@x", Start: at, End: at.Add(time.Hour), Attendees: []Person{{Email: "a@x.ch"}}}
	if body := string(Calendar{Method: Request, Stamp: at, Events: []Event{e}}.Bytes()); !strings.Contains(body, "RSVP=FALSE") {
		t.Fatalf("without RSVP:\n%s", body)
	}
	e.RSVP = true
	body := string(Calendar{Method: Request, Stamp: at, Events: []Event{e}}.Bytes())
	validate(t, []byte(body))
	if !strings.Contains(body, "ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:a@x.ch\r\n") {
		t.Fatalf("with RSVP:\n%s", body)
	}
	if got := ParseReply([]byte(strings.Replace(strings.Replace(body, "METHOD:REQUEST", "METHOD:REPLY", 1), "NEEDS-ACTION", "ACCEPTED", 1))); len(got) != 1 || got[0].UID != "soc_one@x" {
		t.Fatalf("our own calendar as a reply reads as %+v", got)
	}
}
