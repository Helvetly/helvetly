package invoices

import (
	"net/http"
	"testing"
)

func TestDeleteDraftIfMatch(t *testing.T) {
	e := newEnv(t)
	owner, client := e.ready()
	draft := e.draft(owner, client, nil)
	route := path(draft.ID)
	version := func() string {
		t.Helper()
		response, raw := e.send(owner, http.MethodGet, route, nil)
		if tag := response.Header.Get("ETag"); response.StatusCode == http.StatusOK && tag != "" {
			return tag
		}
		t.Fatalf("missing draft version: status %d, %s", response.StatusCode, raw)
		return ""
	}
	remove := func(tag string, want int) {
		t.Helper()
		request, err := http.NewRequestWithContext(t.Context(), http.MethodDelete, e.srv.URL+route, nil)
		if err != nil {
			t.Fatal(err)
		}
		request.AddCookie(&http.Cookie{Name: "helvetly_session", Value: owner.token})
		request.Header.Set("X-CSRF-Token", owner.csrf)
		request.Header.Set("If-Match", tag)
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		if response.StatusCode != want {
			t.Fatalf("delete draft: got %d, want %d", response.StatusCode, want)
		}
	}
	before := version()
	e.invoice(owner, http.MethodPatch, route, map[string]any{"footer": "Changed after verifying copy"}, http.StatusOK)
	remove(before, http.StatusPreconditionFailed)
	e.do(owner, http.MethodGet, route, nil, http.StatusOK, nil)
	remove(version(), http.StatusNoContent)
	e.do(owner, http.MethodGet, route, nil, http.StatusNotFound, nil)
}
