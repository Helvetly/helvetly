package heidi

import (
	"net/url"
	"strings"
)

// openRecord is the record a screen shows: the top drawer (?drawer=invoice:inv_1, also over another page),
// else the record its own page opened (/invoices?id=inv_1). Kind and ID are checked; anything else is no record.
func openRecord(path, search string) (kind, id string) {
	query, err := url.ParseQuery(strings.TrimPrefix(search, "?"))
	if err != nil {
		return "", ""
	}
	if drawers := query["drawer"]; len(drawers) > 0 {
		kind, id, _ = strings.Cut(drawers[len(drawers)-1], ":")
	} else {
		for _, r := range []struct{ path, key, kind string }{
			{"/invoices", "id", "invoice"}, {"/quotes", "id", "quote"}, {"/clients", "id", "client"},
			{"/engagements", "id", "engagement"}, {"/expenses", "id", "expense"}, {"/documents", "file", "document"},
			{"/scheduling", "session", "session"},
		} {
			if strings.TrimSuffix(path, "/") == r.path && query.Get(r.key) != "" {
				kind, id = r.kind, query.Get(r.key)
			}
		}
	}
	// Record IDs are prefixed (inv_…); "new" and "edit" are forms, not records.
	if recordReads[kind] == "" || !segment.MatchString(id) || !strings.Contains(id, "_") {
		return "", ""
	}
	return kind, id
}

// screenContext describes the screen the question comes from: the page, the record open on it and the list's filters.
func screenContext(path, search string) string {
	here := screen(path)
	if here == "" {
		return ""
	}
	if kind, id := openRecord(path, search); kind != "" {
		here += " The user has the " + kind + " " + id + " open on it: \"this\", \"it\" and \"this " + kind + "\" mean that record."
	}
	if filters := screenFilters(search); filters != "" {
		here += " The list on it is filtered by " + filters + "; \"these\" means the records that filter shows."
	}
	return here
}

// recordReads is the read that loads an open record of each kind.
var recordReads = map[string]string{
	"invoice": "get_invoice", "quote": "get_quote", "client": "get_client", "engagement": "get_engagement",
	"expense": "get_expense", "document": "get_document", "session": "get_session",
}

// screenFilters are a list page's own filters (search, status, period…), so "these" means what the page lists.
func screenFilters(search string) string {
	query, err := url.ParseQuery(strings.TrimPrefix(search, "?"))
	if err != nil {
		return ""
	}
	var parts []string
	for _, key := range []string{"q", "search", "status", "kind", "type", "period", "year", "from", "to", "currency", "client_id", "group", "view", "sort"} {
		if v := query.Get(key); v != "" && len(v) <= 80 {
			parts = append(parts, key+"="+v)
		}
	}
	return strings.Join(parts, ", ")
}
