package notifications

import (
	"embed"
	"encoding/json"
	"strconv"
	"strings"
	"time"

	"helvetly.com/api/internal/apimessages"
)

// Notifications are stored as an event and its data and worded when read, in the reader's language: the bell in the
// UI's (Accept-Language), an email in the recipient's (users.language, else the workspace's document language).
// messages/<lang>.json holds one template per message in a subset of ICU MessageFormat (see format).

//go:embed messages/*.json
var files embed.FS

// Languages the notifications are written in; English is the fallback for any other.
var Languages = []string{"en", "de", "fr", "it", "nl", "sv", "cs"}

var catalogs = func() map[string]map[string]string {
	out := map[string]map[string]string{}
	for _, lang := range Languages {
		raw, err := files.ReadFile("messages/" + lang + ".json")
		if err != nil {
			panic(err)
		}
		c := map[string]string{}
		if err := json.Unmarshal(raw, &c); err != nil {
			panic("notifications: messages/" + lang + ".json: " + err.Error())
		}
		out[lang] = c
	}
	return out
}()

// Language is lang when notifications are written in it, else "".
func Language(lang string) string {
	lang = strings.ToLower(strings.TrimSpace(lang))
	if _, ok := catalogs[lang]; ok {
		return lang
	}
	return ""
}

// onMissing reports a key no catalog has (tests fail on it).
var onMissing = func(string) {}

// reader words notifications for one person: their language and the workspace's time zone.
type reader struct {
	lang string
	zone *time.Location
}

// english words what only code reads (links, actors), the same in every language.
var english = reader{"en", time.UTC}

func readerFor(lang string, zone *time.Location) reader {
	if Language(lang) == "" {
		lang = "en"
	}
	if zone == nil {
		zone = time.UTC
	}
	return reader{lang, zone}
}

// t is the message key in the reader's language (English when it lacks one) with the named values filled in.
func (r reader) t(key string, nameValues ...string) string {
	s, ok := catalogs[r.lang][key]
	if !ok {
		if s, ok = catalogs["en"][key]; !ok {
			onMissing(key)
			return key
		}
	}
	p := make(map[string]string, len(nameValues)/2)
	for i := 0; i+1 < len(nameValues); i += 2 {
		p[nameValues[i]] = nameValues[i+1]
	}
	return format(r.lang, s, p)
}

// reason is a stored reason (an API error message): translated when the API catalogs have it.
func (r reader) reason(s string) string {
	if r.lang == "en" {
		return s
	}
	return apimessages.Translate(r.lang, s)
}

// date words a stored YYYY-MM-DD (or RFC 3339) date as "5 Jan 2026" in the reader's language; anything else is kept.
func (r reader) date(s string) string {
	t, err := time.Parse(time.DateOnly, s)
	if err != nil {
		if t, err = time.Parse(time.RFC3339, s); err != nil {
			return s
		}
		t = t.In(r.zone)
	}
	return r.t("_date", "day", strconv.Itoa(t.Day()), "month", r.list("_months", int(t.Month())-1), "year", strconv.Itoa(t.Year()))
}

// month words a month stored as "January 2026" (books) in the reader's language.
func (r reader) month(s string) string {
	t, err := time.Parse("January 2006", s)
	if err != nil {
		return s
	}
	return r.t("_monthYear", "month", r.list("_monthsLong", int(t.Month())-1), "year", strconv.Itoa(t.Year()))
}

// span words a session from its stored start and end (RFC 3339) in the workspace's zone; "" without a start.
func (r reader) span(start, end string) string {
	s, err := time.Parse(time.RFC3339, start)
	if err != nil {
		return ""
	}
	s = s.In(r.zone)
	day := r.list("_days", int(s.Weekday()))
	date := r.t("_date", "day", strconv.Itoa(s.Day()), "month", r.list("_months", int(s.Month())-1), "year", strconv.Itoa(s.Year()))
	if e, err := time.Parse(time.RFC3339, end); err == nil {
		return r.t("_when", "weekday", day, "date", date, "from", s.Format("15:04"), "to", e.In(r.zone).Format("15:04"))
	}
	return r.t("_whenStart", "weekday", day, "date", date, "from", s.Format("15:04"))
}

// list is the i-th of a comma-separated catalog entry (month and day names).
func (r reader) list(key string, i int) string {
	parts := strings.Split(r.t(key), ",")
	if i < 0 || i >= len(parts) {
		return ""
	}
	return strings.TrimSpace(parts[i])
}

// format fills a template written in a subset of ICU MessageFormat: {name}; {name, plural, =0 {…} one {…} few {…}
// other {…}} where # is the number; {name, select, a {…} none {…} other {…}} where none matches an empty value.
func format(lang, s string, p map[string]string) string {
	var b strings.Builder
	for i := 0; i < len(s); {
		switch c := s[i]; {
		case c == '#' && p["#"] != "":
			b.WriteString(p["#"])
			i++
		case c == '{':
			end := closing(s, i)
			if end < 0 {
				b.WriteString(s[i:])
				return b.String()
			}
			b.WriteString(argument(lang, s[i+1:end], p))
			i = end + 1
		default:
			b.WriteByte(c)
			i++
		}
	}
	return b.String()
}

// closing is the index of the brace that closes the one at open, -1 when none does.
func closing(s string, open int) int {
	depth := 0
	for i := open; i < len(s); i++ {
		switch s[i] {
		case '{':
			depth++
		case '}':
			if depth--; depth == 0 {
				return i
			}
		}
	}
	return -1
}

func argument(lang, arg string, p map[string]string) string {
	name, rest, complex := strings.Cut(arg, ",")
	name = strings.TrimSpace(name)
	if !complex {
		return p[name]
	}
	kind, branches, _ := strings.Cut(rest, ",")
	value := p[name]
	cases := map[string]string{}
	for b := branches; ; {
		open := strings.IndexByte(b, '{')
		if open < 0 {
			break
		}
		end := closing(b, open)
		if end < 0 {
			break
		}
		cases[strings.TrimSpace(b[:open])] = b[open+1 : end]
		b = b[end+1:]
	}
	pick := func(keys ...string) string {
		for _, k := range keys {
			if c, ok := cases[k]; ok {
				return c
			}
		}
		return ""
	}
	switch strings.TrimSpace(kind) {
	case "plural":
		n, _ := strconv.Atoi(value)
		inner := make(map[string]string, len(p)+1)
		for k, v := range p {
			inner[k] = v
		}
		inner["#"] = value
		return format(lang, pick("="+value, pluralCategory(lang, n), "other"), inner)
	case "select":
		key := value
		if key == "" {
			key = "none"
		}
		return format(lang, pick(key, "other"), p)
	}
	return value
}

// pluralCategory is CLDR's cardinal category of a whole number in the language.
func pluralCategory(lang string, n int) string {
	switch lang {
	case "fr":
		if n == 0 || n == 1 {
			return "one"
		}
	case "cs":
		switch {
		case n == 1:
			return "one"
		case n >= 2 && n <= 4:
			return "few"
		}
	default:
		if n == 1 {
			return "one"
		}
	}
	return "other"
}
