package schedpolicy

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

type wording struct {
	untilStart      string // no notice, no cut-off
	notice          string // %s = the notice
	dayBefore       string // %[1]s = the time, %[2]s = the day word: a cut-off with 24 hours' notice
	lastDay         string // %[1]s = the day word, %[2]s = the time, %[3]s = the notice
	lastDayNoNote   string // %[1]s = the day word, %[2]s = the time
	weekBefore      string // %[1]s = the weekday, %[2]s = the time
	monthLast       string // %[1]s = the time
	monthDay        string // %[1]s = the day (ordinal), %[2]s = the time
	split           string // %[1]s = the weekday sessions' sentence, %[2]s = the weekend's, each starting in lower case
	ordinal         func(int) string
	businessDay     string
	anyDay          string
	or              string
	weekdays        [7]string // from Sunday
	minute, minutes string
	hour, hours     string
	day, days       string
}

var wordings = map[string]wording{
	"en": {
		untilStart:    "Free cancellation until the session starts.",
		notice:        "Free cancellation up to %s before the session.",
		dayBefore:     "Free cancellation until %[1]s on the %[2]s before the session.",
		lastDay:       "Free cancellation until the last %[1]s at %[2]s that is at least %[3]s before the session.",
		lastDayNoNote: "Free cancellation until the last %[1]s at %[2]s before the session.",
		weekBefore:    "Free cancellation until %[1]s %[2]s of the week before.",
		monthLast:     "Free cancellation until the last day of the month before, %[1]s.",
		monthDay:      "Free cancellation until the %[1]s of the month before, %[2]s.",
		split:         "Sessions on weekdays: %[1]s Sessions on weekends: %[2]s",
		ordinal:       englishOrdinal,
		businessDay:   "business day", anyDay: "day", or: "or",
		weekdays: [7]string{"Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"},
		minute:   "minute", minutes: "minutes", hour: "hour", hours: "hours", day: "day", days: "days",
	},
	"de": {
		untilStart:    "Kostenlose Absage bis zum Beginn des Termins.",
		notice:        "Kostenlose Absage bis %s vor dem Termin.",
		dayBefore:     "Kostenlose Absage bis %[1]s Uhr am %[2]s vor dem Termin.",
		lastDay:       "Kostenlose Absage bis zum letzten %[1]s um %[2]s Uhr, mindestens %[3]s vor dem Termin.",
		lastDayNoNote: "Kostenlose Absage bis zum letzten %[1]s um %[2]s Uhr vor dem Termin.",
		weekBefore:    "Kostenlose Absage bis %[1]s, %[2]s Uhr, der Vorwoche.",
		monthLast:     "Kostenlose Absage bis zum letzten Tag des Vormonats, %[1]s Uhr.",
		monthDay:      "Kostenlose Absage bis zum %[1]s des Vormonats, %[2]s Uhr.",
		split:         "Termine unter der Woche: %[1]s Termine am Wochenende: %[2]s",
		ordinal:       func(n int) string { return fmt.Sprintf("%d.", n) },
		businessDay:   "Werktag", anyDay: "Tag", or: "oder",
		weekdays: [7]string{"Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"},
		minute:   "Minute", minutes: "Minuten", hour: "Stunde", hours: "Stunden", day: "Tag", days: "Tage",
	},
	"fr": {
		untilStart:    "Annulation gratuite jusqu’au début de la séance.",
		notice:        "Annulation gratuite jusqu’à %s avant la séance.",
		dayBefore:     "Annulation gratuite jusqu’à %[1]s le %[2]s précédant la séance.",
		lastDay:       "Annulation gratuite jusqu’au dernier %[1]s à %[2]s, au moins %[3]s avant la séance.",
		lastDayNoNote: "Annulation gratuite jusqu’au dernier %[1]s à %[2]s avant la séance.",
		weekBefore:    "Annulation gratuite jusqu’au %[1]s de la semaine précédente à %[2]s.",
		monthLast:     "Annulation gratuite jusqu’au dernier jour du mois précédent à %[1]s.",
		monthDay:      "Annulation gratuite jusqu’au %[1]s du mois précédent à %[2]s.",
		split:         "Séances en semaine\u00a0: %[1]s Séances le week-end\u00a0: %[2]s",
		ordinal:       frenchOrdinal,
		businessDay:   "jour ouvrable", anyDay: "jour", or: "ou",
		weekdays: [7]string{"dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"},
		minute:   "minute", minutes: "minutes", hour: "heure", hours: "heures", day: "jour", days: "jours",
	},
	"it": {
		untilStart:    "Disdetta gratuita fino all’inizio della seduta.",
		notice:        "Disdetta gratuita fino a %s prima della seduta.",
		dayBefore:     "Disdetta gratuita fino alle %[1]s del %[2]s precedente la seduta.",
		lastDay:       "Disdetta gratuita fino all’ultimo %[1]s alle %[2]s, almeno %[3]s prima della seduta.",
		lastDayNoNote: "Disdetta gratuita fino all’ultimo %[1]s alle %[2]s prima della seduta.",
		weekBefore:    "Disdetta gratuita fino alle %[2]s di %[1]s della settimana precedente.",
		monthLast:     "Disdetta gratuita fino alle %[1]s dell’ultimo giorno del mese precedente.",
		monthDay:      "Disdetta gratuita fino alle %[2]s del giorno %[1]s del mese precedente.",
		split:         "Sedute nei giorni feriali: %[1]s Sedute nel fine settimana: %[2]s",
		ordinal:       strconv.Itoa,
		businessDay:   "giorno feriale", anyDay: "giorno", or: "o",
		weekdays: [7]string{"domenica", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"},
		minute:   "minuto", minutes: "minuti", hour: "ora", hours: "ore", day: "giorno", days: "giorni",
	},
}

var businessDays = []int{1, 2, 3, 4, 5}

// PolicyText is the policy as the portal and the settings' example word it, in lang (en, de, fr, it; a region such
// as de-CH reads as its language; anything else as English): one sentence, or one per rule when weekend sessions
// have their own.
func PolicyText(p Policy, lang string) string {
	base, _, _ := strings.Cut(strings.ToLower(lang), "-")
	w, ok := wordings[base]
	if !ok {
		w = wordings["en"]
	}
	if p.Weekend == nil {
		return w.rule(p.Rule)
	}
	return fmt.Sprintf(w.split, lowerFirst(w.rule(p.Rule)), lowerFirst(w.rule(*p.Weekend)))
}

func (w wording) rule(r Rule) string {
	at := r.Time
	switch r.Kind {
	case KindWeek:
		return fmt.Sprintf(w.weekBefore, w.weekdays[r.Weekday%7], at)
	case KindMonth:
		if r.Day == 0 || r.Day >= 31 {
			return fmt.Sprintf(w.monthLast, at)
		}
		return fmt.Sprintf(w.monthDay, w.ordinal(r.Day), at)
	case KindCutoff:
	default:
		if r.NoticeMinutes <= 0 {
			return w.untilStart
		}
		return fmt.Sprintf(w.notice, w.duration(r.NoticeMinutes, r.NoticeUnit))
	}
	days := make([]int, len(r.Days)) // Sunday first
	for i, d := range r.Days {
		days[i] = d % 7
	}
	slices.Sort(days)
	days = slices.Compact(days)
	var dayWord string
	switch {
	case slices.Equal(days, businessDays):
		dayWord = w.businessDay
	case len(days) == 7:
		dayWord = w.anyDay
	default:
		names := make([]string, len(days))
		for i, d := range days {
			names[i] = w.weekdays[d]
		}
		dayWord = joinOr(names, w.or)
	}
	switch {
	case r.NoticeMinutes == 24*60 && (dayWord == w.businessDay || dayWord == w.anyDay):
		return fmt.Sprintf(w.dayBefore, at, dayWord)
	case r.NoticeMinutes <= 0:
		return fmt.Sprintf(w.lastDayNoNote, dayWord, at)
	}
	return fmt.Sprintf(w.lastDay, dayWord, at, w.duration(r.NoticeMinutes, r.NoticeUnit))
}

func lowerFirst(s string) string {
	r, n := utf8.DecodeRuneInString(s)
	return string(unicode.ToLower(r)) + s[n:]
}

func englishOrdinal(n int) string {
	suffix := "th"
	if n%100 < 11 || n%100 > 13 {
		switch n % 10 {
		case 1:
			suffix = "st"
		case 2:
			suffix = "nd"
		case 3:
			suffix = "rd"
		}
	}
	return strconv.Itoa(n) + suffix
}

func frenchOrdinal(n int) string {
	if n == 1 {
		return "1er"
	}
	return strconv.Itoa(n)
}

// duration words minutes in days when they are whole days and unit says days (or, without a unit, more than one),
// else in hours or minutes. The platform's settings summary (lib/scheduling-settings.ts) follows the same rule.
func (w wording) duration(minutes int, unit string) string {
	n, one, many := minutes, w.minute, w.minutes
	switch {
	case minutes > 0 && minutes%(24*60) == 0 && (unit == "days" || unit == "" && minutes > 24*60):
		n, one, many = minutes/(24*60), w.day, w.days
	case minutes%60 == 0:
		n, one, many = minutes/60, w.hour, w.hours
	}
	if n == 1 {
		return "1 " + one
	}
	return fmt.Sprintf("%d %s", n, many)
}

func joinOr(names []string, or string) string {
	if len(names) < 2 {
		return strings.Join(names, "")
	}
	return strings.Join(names[:len(names)-1], ", ") + " " + or + " " + names[len(names)-1]
}
