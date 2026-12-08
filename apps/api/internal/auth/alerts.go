package auth

import (
	"strings"
	"time"

	"golang.org/x/text/language"

	"helvetly.com/api/internal/store"
)

// The operator's Telegram alerts are plain text (no parse mode), so values need no escaping.

// signupAlert announces a new account. The workspace is still "My workspace" until its welcome is finished, which
// sends setupAlert with the real name and country.
func signupAlert(u store.User, provider, zone, browserLocale string, at time.Time) string {
	method := map[string]string{providerGoogle: "Google", providerEmail: "Email code"}[provider]
	return alertLines("New sign-up",
		"User", store.NameAndEmail(u.Name, u.Email),
		"Method", method,
		"Time", alertTime(at, zone),
		"Time zone", zone,
		"Browser locale", browserLocale)
}

// setupAlert announces a finished welcome: who (store.AlertWorkspace's lines), where and when.
func setupAlert(who, country, zone, language, browserLocale string, signedUp *time.Time, at time.Time) string {
	signed := ""
	if signedUp != nil {
		signed = alertTime(*signedUp, zone)
	}
	return alertLines("Workspace set up\n"+who,
		"Country", country,
		"Time zone", zone,
		"Language", language,
		"Browser locale", browserLocale,
		"Signed up", signed,
		"Set up", alertTime(at, zone))
}

func parseBrowserLocale(value string) string {
	if value == "" || len(value) > 255 {
		return ""
	}
	tag, err := language.Parse(value)
	if err != nil {
		return ""
	}
	return tag.String()
}

// alertLines appends "label: value" pairs to the title, leaving out empty values.
func alertLines(title string, pairs ...string) string {
	lines := []string{strings.TrimSpace(title)}
	for i := 0; i+1 < len(pairs); i += 2 {
		if v := strings.TrimSpace(pairs[i+1]); v != "" {
			lines = append(lines, pairs[i]+": "+v)
		}
	}
	return strings.Join(lines, "\n")
}

// alertTime: "2026-12-03 14:05 UTC (15:05 Europe/Zurich)", the local part only for a known zone other than UTC.
func alertTime(t time.Time, zone string) string {
	s := t.UTC().Format("2006-01-02 15:04") + " UTC"
	if loc, err := time.LoadLocation(zone); err == nil && zone != "" && zone != "UTC" {
		local, layout := t.In(loc), "15:04"
		if local.Format("2006-01-02") != t.UTC().Format("2006-01-02") {
			layout = "2006-01-02 15:04"
		}
		s += " (" + local.Format(layout) + " " + zone + ")"
	}
	return s
}
