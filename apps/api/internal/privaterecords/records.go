// Package privaterecords stores opaque experimental envelopes for a signed-in member.
package privaterecords

import (
	"errors"
	"io"
	"net/http"
	"regexp"
	"slices"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
)

var uuid = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")

func readableResources(s store.Session) []string {
	var allowed []string
	for _, resource := range []string{"invoices", "expenses", "invoice-settings"} {
		if permissions.Allows(s.Role, s.Scopes, "read:"+resource) {
			allowed = append(allowed, resource)
		}
	}
	return allowed
}

func Register(mux *http.ServeMux, db *store.Store, authentication *auth.Service) {
	mux.Handle("GET /api/v1/private-records/{workspace}", authentication.SignedIn(func(w http.ResponseWriter, r *http.Request, s store.Session) {
		w.Header().Set("Cache-Control", "no-store")
		if expected := r.Header.Get("X-Helvetly-User"); expected != "" && expected != s.User.ID {
			w.WriteHeader(403)
			return
		}
		if r.PathValue("workspace") != s.Workspace.ID {
			w.WriteHeader(404)
			return
		}
		if r.URL.Query().Get("digest") == "1" {
			digest, err := db.PrivateRevisionDigest(r.Context(), s.Workspace.ID, s.User.ID, readableResources(s))
			if err != nil {
				w.WriteHeader(500)
				return
			}
			auth.WriteJSON(w, 200, map[string]any{"digest": digest})
			return
		}
		record, revision := r.URL.Query().Get("after_record"), r.URL.Query().Get("after_revision")
		if record == "" && revision == "" {
			const zero = "00000000-0000-0000-0000-000000000000"
			record, revision = zero, zero
		} else if !uuid.MatchString(record) || !uuid.MatchString(revision) {
			w.WriteHeader(400)
			return
		}
		selected := r.URL.Query().Get("record")
		if selected != "" && !uuid.MatchString(selected) {
			w.WriteHeader(400)
			return
		}
		resources := readableResources(s)
		if resource := r.URL.Query().Get("resource"); resource != "" {
			if !slices.Contains(resources, resource) {
				w.WriteHeader(http.StatusForbidden)
				return
			}
			resources = []string{resource}
		}
		addresses, err := db.PrivateRevisionAddresses(r.Context(), s.Workspace.ID, s.User.ID, record, revision, selected, resources)
		if err != nil {
			w.WriteHeader(500)
			return
		}
		auth.WriteJSON(w, 200, map[string]any{"data": addresses})
	}))
	handle := authentication.SignedIn(func(w http.ResponseWriter, r *http.Request, s store.Session) {
		w.Header().Set("Cache-Control", "no-store")
		record, revision := r.PathValue("record"), r.PathValue("revision")
		if r.PathValue("workspace") != s.Workspace.ID || !uuid.MatchString(record) || !uuid.MatchString(revision) {
			w.WriteHeader(404)
			return
		}
		if r.Method == http.MethodPut {
			if r.Header.Get("X-Helvetly-User") != s.User.ID {
				w.WriteHeader(403)
				return
			}
			if r.Header.Get("Content-Type") != "application/octet-stream" {
				w.WriteHeader(415)
				return
			}
			b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
			if err != nil {
				var limit *http.MaxBytesError
				if errors.As(err, &limit) {
					w.WriteHeader(413)
				} else {
					w.WriteHeader(400)
				}
				return
			}
			// Version byte, ML-DSA-65 signature, ML-KEM-768 encapsulation, GCM nonce, ciphertext including its tag.
			if len(b) < 1+3309+1088+12+16 || b[0] != 2 {
				w.WriteHeader(400)
				return
			}
			if parent := r.PathValue("parent"); parent != "" {
				if !uuid.MatchString(parent) || parent == revision {
					w.WriteHeader(400)
					return
				}
				if !permissions.Allows(s.Role, s.Scopes, "write:invoices") {
					w.WriteHeader(403)
					return
				}
				var accepted bool
				err = db.Tx(r.Context(), func(q store.Q) error {
					role, scopes, err := q.LockMemberAccess(r.Context(), s.Workspace.ID, s.User.ID)
					if errors.Is(err, store.ErrNotFound) {
						return nil
					}
					if err != nil {
						return err
					}
					if !permissions.Allows(role, scopes, "write:invoices") {
						return nil
					}
					accepted, err = q.AppendGrantedInvoiceRevision(r.Context(), s.Workspace.ID, s.User.ID, record, parent, revision, b)
					return err
				})
				if err != nil {
					w.WriteHeader(500)
					return
				}
				if !accepted {
					w.WriteHeader(409)
					return
				}
				w.WriteHeader(204)
				return
			}
			scope := r.Header.Get("X-Helvetly-Revision-Scope")
			if scope != "" && scope != "invoices" && scope != "expenses" && scope != "invoice-settings" {
				w.WriteHeader(400)
				return
			}
			action := "read:"
			if scope == "invoice-settings" {
				action = "write:"
			}
			draftScope := ""
			switch r.Pattern {
			case "PUT /api/v1/private-records/{workspace}/{record}/{revision}/invoice-draft":
				draftScope = "invoices"
			case "PUT /api/v1/private-records/{workspace}/{record}/{revision}/expense-draft":
				draftScope = "expenses"
			}
			if draftScope != "" {
				if scope != draftScope {
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				action = "write:"
			}
			status := http.StatusForbidden
			ctx := r.Context()
			err = db.Tx(ctx, func(q store.Q) error {
				role, scopes, err := q.LockMemberAccess(ctx, s.Workspace.ID, s.User.ID)
				if errors.Is(err, store.ErrNotFound) {
					return nil
				}
				if err != nil {
					return err
				}
				if scope != "" && !permissions.Allows(role, scopes, action+scope) {
					return nil
				}
				added, err := q.AddPrivateRevisionTx(ctx, s.Workspace.ID, s.User.ID, record, revision, b, scope)
				if err != nil {
					return err
				}
				if added {
					status = http.StatusCreated
					return nil
				}
				replayed, err := q.ReplayPrivateRevision(ctx, s.Workspace.ID, s.User.ID, record, revision, b, scope)
				if err != nil && !errors.Is(err, store.ErrNotFound) {
					return err
				}
				status = http.StatusConflict
				if replayed {
					status = http.StatusNoContent
				}
				return nil
			})
			if err != nil {
				status = http.StatusInternalServerError
			}
			w.WriteHeader(status)
			return
		}
		b, err := db.PrivateRevision(r.Context(), s.Workspace.ID, s.User.ID, record, revision, readableResources(s))
		if errors.Is(err, store.ErrNotFound) {
			w.WriteHeader(404)
			return
		}
		if err != nil {
			w.WriteHeader(500)
			return
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Write(b)
	})
	registerGrants := func(resource, put, revoke, get string) {
		grantHandler := authentication.SignedIn(func(w http.ResponseWriter, r *http.Request, s store.Session) {
			w.Header().Set("Cache-Control", "no-store")
			if r.PathValue("workspace") != s.Workspace.ID || !uuid.MatchString(r.PathValue("record")) || !uuid.MatchString(r.PathValue("revision")) {
				w.WriteHeader(404)
				return
			}
			if r.Header.Get("X-Helvetly-User") != s.User.ID || !permissions.Allows(s.Role, s.Scopes, "write:"+resource) {
				w.WriteHeader(403)
				return
			}
			var grant []byte
			var err error
			if r.Method == http.MethodPut {
				if r.Header.Get("Content-Type") != "application/octet-stream" {
					w.WriteHeader(415)
					return
				}
				grant, err = io.ReadAll(http.MaxBytesReader(w, r.Body, 6432))
				if err != nil || len(grant) != 6432 || grant[0] != 2 {
					w.WriteHeader(400)
					return
				}
			}
			recipient := r.PathValue("recipient")
			status := http.StatusForbidden
			err = db.Tx(r.Context(), func(q store.Q) error {
				role, scopes, err := q.LockMemberAccess(r.Context(), s.Workspace.ID, s.User.ID)
				if errors.Is(err, store.ErrNotFound) {
					return nil
				}
				if err != nil {
					return err
				}
				if !permissions.Allows(role, scopes, "write:"+resource) {
					return nil
				}
				if r.Method == http.MethodDelete {
					status = http.StatusNoContent
					return q.RevokePrivateRevisionGrant(r.Context(), s.Workspace.ID, s.User.ID, r.PathValue("record"), r.PathValue("revision"), recipient, resource)
				}
				status = http.StatusConflict
				role, scopes, err = q.LockMemberAccess(r.Context(), s.Workspace.ID, recipient)
				if errors.Is(err, store.ErrNotFound) {
					return nil
				}
				if err != nil {
					return err
				}
				if !permissions.Allows(role, scopes, "read:"+resource) {
					return nil
				}
				ok, err := q.GrantPrivateRevision(r.Context(), s.Workspace.ID, s.User.ID, r.PathValue("record"), r.PathValue("revision"), recipient, resource, grant)
				if ok {
					status = http.StatusNoContent
				}
				return err
			})
			if err != nil {
				w.WriteHeader(500)
				return
			}
			w.WriteHeader(status)
		})
		mux.Handle(put, grantHandler)
		mux.Handle(revoke, grantHandler)
		mux.Handle(get, authentication.SignedIn(func(w http.ResponseWriter, r *http.Request, s store.Session) {
			w.Header().Set("Cache-Control", "no-store")
			if r.PathValue("workspace") != s.Workspace.ID || !uuid.MatchString(r.PathValue("record")) || !uuid.MatchString(r.PathValue("revision")) {
				w.WriteHeader(404)
				return
			}
			if r.Header.Get("X-Helvetly-User") != s.User.ID || !permissions.Allows(s.Role, s.Scopes, "read:"+resource) {
				w.WriteHeader(403)
				return
			}
			var bundle []byte
			denied := false
			err := db.Tx(r.Context(), func(q store.Q) error {
				role, scopes, err := q.LockMemberAccess(r.Context(), s.Workspace.ID, s.User.ID)
				if err != nil {
					return err
				}
				if !permissions.Allows(role, scopes, "read:"+resource) {
					denied = true
					return nil
				}
				bundle, err = q.GrantedPrivateRevision(r.Context(), s.Workspace.ID, s.User.ID, r.PathValue("record"), r.PathValue("revision"), resource)
				return err
			})
			if errors.Is(err, store.ErrNotFound) {
				w.WriteHeader(404)
				return
			}
			if err != nil {
				w.WriteHeader(500)
				return
			}
			if denied {
				w.WriteHeader(http.StatusForbidden)
				return
			}
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Write(bundle)
		}))
	}
	registerGrants("invoices",
		"PUT /api/v1/private-records/{workspace}/{record}/{revision}/invoice-grants/{recipient}",
		"DELETE /api/v1/private-records/{workspace}/{record}/{revision}/invoice-grants/{recipient}",
		"GET /api/v1/private-records/{workspace}/{record}/{revision}/invoice-grant",
	)
	registerGrants("expenses",
		"PUT /api/v1/private-records/{workspace}/{record}/{revision}/expense-grants/{recipient}",
		"DELETE /api/v1/private-records/{workspace}/{record}/{revision}/expense-grants/{recipient}",
		"GET /api/v1/private-records/{workspace}/{record}/{revision}/expense-grant",
	)
	registerGrants("invoice-settings",
		"PUT /api/v1/private-records/{workspace}/{record}/{revision}/invoice-settings-grants/{recipient}",
		"DELETE /api/v1/private-records/{workspace}/{record}/{revision}/invoice-settings-grants/{recipient}",
		"GET /api/v1/private-records/{workspace}/{record}/{revision}/invoice-settings-grant",
	)
	mux.Handle("GET /api/v1/private-records/{workspace}/{record}/{revision}", handle)
	mux.Handle("PUT /api/v1/private-records/{workspace}/{record}/{revision}", handle)
	mux.Handle("PUT /api/v1/private-records/{workspace}/{record}/{revision}/invoice-draft", handle)
	mux.Handle("PUT /api/v1/private-records/{workspace}/{record}/{revision}/expense-draft", handle)
	mux.Handle("PUT /api/v1/private-records/{workspace}/{record}/{revision}/invoice-parent/{parent}", handle)
}
