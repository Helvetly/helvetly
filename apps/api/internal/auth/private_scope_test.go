package auth

import (
	"net/http/httptest"
	"testing"

	"helvetly.com/api/internal/store"
)

func TestPrivateReadScope(t *testing.T) {
	var session store.Session
	session.User.ID, session.Workspace.ID = "user", "workspace"
	for _, tc := range []struct {
		user, workspace string
		allowed         bool
	}{
		{"", "", true}, {"user", "workspace", true}, {"user", "", false}, {"", "workspace", false},
		{"other", "workspace", false}, {"user", "other", false},
	} {
		req := httptest.NewRequest("GET", "/", nil)
		req.Header.Set("X-Helvetly-User", tc.user)
		req.Header.Set("X-Helvetly-Workspace", tc.workspace)
		w := httptest.NewRecorder()
		if got := PrivateReadScope(w, req, session); got != tc.allowed {
			t.Fatalf("%+v allowed=%v", tc, got)
		}
		scoped := tc.allowed && tc.user != ""
		if (w.Header().Get("X-Helvetly-User") == "user") != scoped || (w.Header().Get("X-Helvetly-Workspace") == "workspace") != scoped {
			t.Fatalf("%+v headers=%v", tc, w.Header())
		}
	}
}
