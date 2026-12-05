package auth

import (
	"helvetly.com/api/internal/store"
	"net/http"
)

// PrivateReadScope binds browser migration reads to the selected user and workspace.
func PrivateReadScope(w http.ResponseWriter, r *http.Request, sess store.Session) bool {
	if expected := r.Header.Get("X-Helvetly-Workspace"); expected != "" || r.Header.Get("X-Helvetly-User") != "" {
		if expected != sess.Workspace.ID || r.Header.Get("X-Helvetly-User") != sess.User.ID {
			w.WriteHeader(http.StatusForbidden)
			return false
		}
		w.Header().Set("X-Helvetly-Workspace", sess.Workspace.ID)
		w.Header().Set("X-Helvetly-User", sess.User.ID)
		w.Header().Set("Cache-Control", "no-store")
	}

	return true
}
