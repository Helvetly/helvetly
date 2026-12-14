package ical

import (
	"strings"
	"time"
)

// PartStat is an attendee's answer: ACCEPTED, DECLINED or TENTATIVE.
type PartStat string

const (
	Accepted  PartStat = "ACCEPTED"
	Declined  PartStat = "DECLINED"
	Tentative PartStat = "TENTATIVE"
)

// Reply is one attendee's answer to one event of a METHOD:REPLY calendar.
type Reply struct {
	UID string
	// RecurrenceID is the answered occurrence's original start as written ("20060102T150405", with "Z" dropped), and
	// RecurrenceZone its zone: "UTC", a TZID (Outlook writes Windows names), or "" (floating). Empty: the whole event.
	RecurrenceID   string
	RecurrenceZone string
	Attendee       string // the address, without mailto:
	PartStat       PartStat
	Comment        string // what the attendee wrote with the answer, if anything
}

// RecurrenceAt is the answered occurrence's start as an instant: in UTC, in its TZID when Go knows it, else read as
// a wall-clock time in fallback (the series' zone, which our invitation named). ok is false without a usable one.
func (r Reply) RecurrenceAt(fallback *time.Location) (time.Time, bool) {
	if r.RecurrenceID == "" {
		return time.Time{}, false
	}
	loc := fallback
	switch z := r.RecurrenceZone; {
	case z == "UTC":
		loc = time.UTC
	case z != "":
		if l, err := time.LoadLocation(z); err == nil {
			loc = l
		}
	}
	if loc == nil {
		loc = time.UTC
	}
	t, err := time.ParseInLocation(localLayout, r.RecurrenceID, loc)
	return t, err == nil
}

// ParseReply reads the answers in a METHOD:REPLY calendar; any other method, or no answer it knows, gives none.
// Only VEVENT properties are read (a VTIMEZONE's DTSTART is not the event's).
func ParseReply(data []byte) []Reply {
	var out []Reply
	var cur *Reply
	var attendees []Reply // each ATTENDEE of the current event, with its own PARTSTAT
	method, depth := "", 0
	for _, l := range unfold(string(data)) {
		name, params, value := property(l)
		switch name {
		case "BEGIN":
			depth++
			if strings.EqualFold(value, "VEVENT") {
				cur, attendees = &Reply{}, nil
			}
			continue
		case "END":
			depth--
			if strings.EqualFold(value, "VEVENT") && cur != nil {
				for _, a := range attendees {
					a.UID, a.RecurrenceID, a.RecurrenceZone, a.Comment = cur.UID, cur.RecurrenceID, cur.RecurrenceZone, cur.Comment
					out = append(out, a)
				}
				cur = nil
			}
			continue
		}
		if cur == nil || depth != 2 { // VCALENDAR is 1, its VEVENT 2; a VALARM's attendees are not the event's
			if name == "METHOD" && depth == 1 {
				method = strings.ToUpper(strings.TrimSpace(value))
			}
			continue
		}
		switch name {
		case "UID":
			cur.UID = strings.TrimSpace(value)
		case "RECURRENCE-ID":
			if params["VALUE"] == "DATE" {
				continue // a whole day names no session of ours
			}
			v := strings.TrimSpace(value)
			cur.RecurrenceZone = params["TZID"]
			if t, ok := strings.CutSuffix(v, "Z"); ok {
				v, cur.RecurrenceZone = t, "UTC"
			}
			cur.RecurrenceID = v
		case "COMMENT":
			cur.Comment = unescape(value)
		case "ATTENDEE":
			addr, ok := cutPrefixFold(strings.TrimSpace(value), "mailto:")
			stat := PartStat(strings.ToUpper(params["PARTSTAT"]))
			if ok && addr != "" && (stat == Accepted || stat == Declined || stat == Tentative) {
				attendees = append(attendees, Reply{Attendee: strings.TrimSpace(addr), PartStat: stat})
			}
		}
	}
	if method != "REPLY" {
		return nil
	}
	return out
}

// unfold joins folded lines (CRLF or LF, then a space or tab) and drops empty ones.
func unfold(s string) []string {
	var lines []string
	for _, raw := range strings.Split(strings.ReplaceAll(s, "\r\n", "\n"), "\n") {
		raw = strings.TrimSuffix(raw, "\r")
		if (strings.HasPrefix(raw, " ") || strings.HasPrefix(raw, "\t")) && len(lines) > 0 {
			lines[len(lines)-1] += raw[1:]
			continue
		}
		if raw != "" {
			lines = append(lines, raw)
		}
	}
	return lines
}

// property splits a content line into its upper-case name, its parameters (names upper-case, quotes removed) and
// its value; a colon inside a quoted parameter value does not end the parameters.
func property(line string) (name string, params map[string]string, value string) {
	params = map[string]string{}
	quoted, end := false, -1
	for i, r := range line {
		if r == '"' {
			quoted = !quoted
		} else if r == ':' && !quoted {
			end = i
			break
		}
	}
	if end < 0 {
		return "", params, ""
	}
	head, value := line[:end], line[end+1:]
	parts := splitUnquoted(head)
	name = strings.ToUpper(parts[0])
	for _, p := range parts[1:] {
		k, v, _ := strings.Cut(p, "=")
		params[strings.ToUpper(k)] = strings.Trim(v, `"`)
	}
	return name, params, value
}

func splitUnquoted(s string) []string {
	var out []string
	quoted, from := false, 0
	for i, r := range s {
		switch {
		case r == '"':
			quoted = !quoted
		case r == ';' && !quoted:
			out = append(out, s[from:i])
			from = i + 1
		}
	}
	return append(out, s[from:])
}

func unescape(s string) string {
	return strings.NewReplacer(`\\`, `\`, `\;`, ";", `\,`, ",", `\n`, "\n", `\N`, "\n").Replace(s)
}

func cutPrefixFold(s, prefix string) (string, bool) {
	if len(s) >= len(prefix) && strings.EqualFold(s[:len(prefix)], prefix) {
		return s[len(prefix):], true
	}
	return s, false
}
