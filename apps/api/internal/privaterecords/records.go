// Package privaterecords stores opaque experimental envelopes for a signed-in member.
package privaterecords

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strings"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
)

var uuid = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")

var errReadDenied = errors.New("private resource read denied")

// Hold the membership lock through the data query, including listing and digest reads.
func memberRead[T any](ctx context.Context, db *store.Store, s store.Session, resource string, read func(store.Q, []string) (T, error)) (T, int) {
	var value T
	err := db.Tx(ctx, func(q store.Q) error {
		role, scopes, err := q.LockMemberAccess(ctx, s.Workspace.ID, s.User.ID)
		if err != nil {
			return err
		}
		var allowed []string
		if role == "owner" || (resource == "invoice-numbering" && permissions.Allows(role, scopes, "write:invoices")) {
			allowed = append(allowed, "invoice-numbering")
		}
		for _, candidate := range []string{"invoices", "expenses", "invoice-settings"} {
			if permissions.Allows(role, scopes, "read:"+candidate) {
				allowed = append(allowed, candidate)
			}
		}
		if resource != "" {
			if !slices.Contains(allowed, resource) {
				return errReadDenied
			}
			allowed = []string{resource}
		}
		value, err = read(q, allowed)
		return err
	})
	switch {
	case errors.Is(err, store.ErrNotFound):
		return value, http.StatusNotFound
	case errors.Is(err, errReadDenied):
		return value, http.StatusForbidden
	case err != nil:
		return value, http.StatusInternalServerError
	default:
		return value, http.StatusOK
	}
}

func Register(mux *http.ServeMux, db *store.Store, authentication *auth.Service) {
	mux.Handle("GET /api/v1/private-records/{workspace}/{record}/{revision}/expense-migration", authentication.SignedIn(func(w http.ResponseWriter, r *http.Request, s store.Session) {
		w.Header().Set("Cache-Control", "no-store")
		if r.PathValue("workspace") != s.Workspace.ID || r.Header.Get("X-Helvetly-User") != s.User.ID {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if !auth.PrivateReadScope(w, r, s) {
			return
		}
		record, revision := r.PathValue("record"), r.PathValue("revision")
		if !uuid.MatchString(record) || !uuid.MatchString(revision) {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		state, status := memberRead(r.Context(), db, s, "expenses", func(q store.Q, _ []string) (string, error) {
			return q.PrivateExpenseMigrationStatus(r.Context(), s.Workspace.ID, s.User.ID, record, revision)
		})
		if status != http.StatusOK {
			w.WriteHeader(status)
			return
		}
		auth.WriteJSON(w, http.StatusOK, map[string]string{"status": state})
	}))
	mux.Handle("GET /api/v1/private-records/{workspace}/{record}/{revision}/review-decision/{reviewer}", authentication.SignedIn(func(w http.ResponseWriter, r *http.Request, s store.Session) {
		w.Header().Set("Cache-Control", "no-store")
		record, revision := r.PathValue("record"), r.PathValue("revision")
		if r.PathValue("workspace") != s.Workspace.ID || r.Header.Get("X-Helvetly-User") != s.User.ID {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if !auth.PrivateReadScope(w, r, s) {
			return
		}
		if !uuid.MatchString(record) || !uuid.MatchString(revision) {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		decision, status := memberRead(r.Context(), db, s, "invoices", func(q store.Q, _ []string) (store.PrivateReviewDecision, error) {
			return q.PrivateReviewDecision(r.Context(), s.Workspace.ID, s.User.ID, record, revision, r.PathValue("reviewer"))
		})
		if status != http.StatusOK {
			w.WriteHeader(status)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(decision)
	}))
	mux.Handle("PUT /api/v1/private-records/{workspace}/{record}/{revision}/review-decision", authentication.SignedIn(func(w http.ResponseWriter, r *http.Request, s store.Session) {
		record, revision := r.PathValue("record"), r.PathValue("revision")
		if r.PathValue("workspace") != s.Workspace.ID || r.Header.Get("X-Helvetly-User") != s.User.ID {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if !auth.PrivateReadScope(w, r, s) {
			return
		}
		if !uuid.MatchString(record) || !uuid.MatchString(revision) {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		var d store.PrivateReviewDecision
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&d) != nil || decoder.Decode(&struct{}{}) != io.EOF || !uuid.MatchString(d.Request) {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		ok, status := memberRead(r.Context(), db, s, "invoices", func(q store.Q, _ []string) (bool, error) {
			return q.RecordPrivateReviewDecision(r.Context(), s.Workspace.ID, s.User.ID, record, revision, d)
		})
		if status != http.StatusOK {
			w.WriteHeader(status)
			return
		}
		if !ok {
			w.WriteHeader(http.StatusConflict)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	mux.Handle("PUT /api/v1/private-records/{workspace}/{record}/{revision}/review-request", authentication.SignedIn(func(w http.ResponseWriter, r *http.Request, s store.Session) {
		w.Header().Set("Cache-Control", "no-store")
		record, revision := r.PathValue("record"), r.PathValue("revision")
		if r.PathValue("workspace") != s.Workspace.ID || r.Header.Get("X-Helvetly-User") != s.User.ID {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if !auth.PrivateReadScope(w, r, s) {
			return
		}
		if !uuid.MatchString(record) || !uuid.MatchString(revision) {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if r.Header.Get("Content-Type") != "application/octet-stream" {
			w.WriteHeader(http.StatusUnsupportedMediaType)
			return
		}
		digest, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 32))
		if err != nil || len(digest) != 32 {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		var request string
		err = db.Tx(r.Context(), func(q store.Q) error {
			role, scopes, err := q.LockMemberAccess(r.Context(), s.Workspace.ID, s.User.ID)
			if err != nil {
				return err
			}
			if !permissions.Allows(role, scopes, "write:invoices") {
				return errReadDenied
			}
			request, err = q.OpenPrivateInvoiceReview(r.Context(), s.Workspace.ID, s.User.ID, record, revision, digest)
			return err
		})
		switch {
		case errors.Is(err, errReadDenied):
			w.WriteHeader(http.StatusForbidden)
		case errors.Is(err, store.ErrNotFound):
			w.WriteHeader(http.StatusNotFound)
		case err != nil:
			w.WriteHeader(http.StatusInternalServerError)
		default:
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(request)
		}
	}))
	mux.Handle("PUT /api/v1/private-records/{workspace}/reviewers/{member}/fingerprint", authentication.SignedIn(func(w http.ResponseWriter, r *http.Request, s store.Session) {
		if r.PathValue("workspace") != s.Workspace.ID || r.Header.Get("X-Helvetly-User") != s.User.ID {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if r.Header.Get("Content-Type") != "application/octet-stream" {
			w.WriteHeader(http.StatusUnsupportedMediaType)
			return
		}
		fingerprint, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 32))
		if err != nil || len(fingerprint) != 32 {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		pinned, err := db.PinPrivateReviewer(r.Context(), s.Workspace.ID, s.User.ID, r.PathValue("member"), fingerprint)
		switch {
		case errors.Is(err, store.ErrNotFound):
			w.WriteHeader(http.StatusForbidden)
		case err != nil:
			w.WriteHeader(http.StatusInternalServerError)
		case !pinned:
			w.WriteHeader(http.StatusConflict)
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	}))
	mux.Handle("PUT /api/v1/private-records/{workspace}/document-upload-policy", authentication.SignedIn(func(w http.ResponseWriter, r *http.Request, s store.Session) {
		if r.PathValue("workspace") != s.Workspace.ID || r.Header.Get("X-Helvetly-User") != s.User.ID {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		err := db.Tx(r.Context(), func(q store.Q) error {
			role, _, err := q.LockMemberAccess(r.Context(), s.Workspace.ID, s.User.ID)
			if err != nil {
				return err
			}
			if role != "owner" {
				return errReadDenied
			}
			return q.RequirePrivateDocumentUploads(r.Context(), s.Workspace.ID)
		})
		if errors.Is(err, errReadDenied) || errors.Is(err, store.ErrNotFound) {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if err != nil {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	numbering := authentication.SignedIn(func(w http.ResponseWriter, r *http.Request, s store.Session) {
		w.Header().Set("Cache-Control", "no-store")
		if r.PathValue("workspace") != s.Workspace.ID || r.Header.Get("X-Helvetly-User") != s.User.ID {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if !auth.PrivateReadScope(w, r, s) {
			return
		}
		if r.Method == http.MethodPost {
			if r.Header.Get("Content-Type") != "application/octet-stream" {
				w.WriteHeader(http.StatusUnsupportedMediaType)
				return
			}
			tag, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 32))
			if err != nil || len(tag) != 32 {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			used, status := memberRead(r.Context(), db, s, "invoice-numbering", func(q store.Q, _ []string) (bool, error) {
				return q.PrivateInvoiceNumberUsed(r.Context(), s.Workspace.ID, s.User.ID, tag)
			})
			if status != http.StatusOK {
				w.WriteHeader(status)
				return
			}
			auth.WriteJSON(w, status, map[string]bool{"used": used})
			return
		}
		counter, status := memberRead(r.Context(), db, s, "invoice-numbering", func(q store.Q, _ []string) (store.PrivateInvoiceCounter, error) {
			return q.PrivateInvoiceCounter(r.Context(), s.Workspace.ID, s.User.ID)
		})
		if status != http.StatusOK {
			w.WriteHeader(status)
			return
		}
		if r.URL.Query().Get("snapshot") == "1" {
			auth.WriteJSON(w, http.StatusOK, counter)
			return
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("X-Helvetly-Counter-Revision", counter.Revision)
		w.Write(counter.Envelope)
	})
	mux.Handle("GET /api/v1/private-numbering/{workspace}/counter", numbering)
	mux.Handle("POST /api/v1/private-numbering/{workspace}/number-used", numbering)
	migrationNumbers := authentication.SignedIn(func(w http.ResponseWriter, r *http.Request, s store.Session) {
		w.Header().Set("Cache-Control", "no-store")
		if r.PathValue("workspace") != s.Workspace.ID || r.Header.Get("X-Helvetly-User") != s.User.ID {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if !auth.PrivateReadScope(w, r, s) {
			return
		}
		var cutover struct {
			Digest   string                       `json:"digest"`
			Tags     [][]byte                     `json:"tags"`
			Counters []store.LegacyInvoiceCounter `json:"counters"`
			Envelope []byte                       `json:"envelope"`
		}
		if r.Method == http.MethodPost {
			if r.Header.Get("Content-Type") != "application/json" {
				w.WriteHeader(http.StatusUnsupportedMediaType)
				return
			}
			decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<20))
			decoder.DisallowUnknownFields()
			if decoder.Decode(&cutover) != nil || decoder.Decode(new(any)) != io.EOF ||
				len(cutover.Digest) != 64 || cutover.Tags == nil || cutover.Counters == nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
		}
		var tags [][]byte
		if r.Method == http.MethodPut {
			if r.Header.Get("Content-Type") != "application/octet-stream" {
				w.WriteHeader(http.StatusUnsupportedMediaType)
				return
			}
			body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 32*100))
			if err != nil || len(body) == 0 || len(body)%32 != 0 {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			for len(body) > 0 {
				tags = append(tags, body[:32])
				body = body[32:]
			}
			// Take number locks in the same order across concurrent imports.
			slices.SortFunc(tags, bytes.Compare)
		}
		conflict := errors.New("historical number already issued privately")
		var counters []store.LegacyInvoiceCounter
		countersOnly := r.URL.Query().Get("counters") == "1"
		var numbers []store.LegacyInvoiceNumber
		var digest string
		digestOnly := r.URL.Query().Get("digest") == "1"
		err := db.Tx(r.Context(), func(q store.Q) error {
			role, _, err := q.LockMemberAccess(r.Context(), s.Workspace.ID, s.User.ID)
			if err != nil {
				return err
			}
			if role != "owner" {
				return errReadDenied
			}
			if r.Method == http.MethodPost {
				ok, err := q.CloseLegacyNumbering(r.Context(), s.Workspace.ID, cutover.Digest, cutover.Tags, cutover.Counters, cutover.Envelope)
				if err == nil && !ok {
					return conflict
				}
				return err
			}
			if len(tags) > 0 {
				for _, tag := range tags {
					ok, err := q.ReserveLegacyInvoiceNumber(r.Context(), s.Workspace.ID, tag)
					if err != nil {
						return err
					}
					if !ok {
						return conflict
					}
				}
				return nil
			}
			if countersOnly {
				counters, err = q.LegacyInvoiceCounters(r.Context(), s.Workspace.ID)
				return err
			}
			if digestOnly {
				digest, err = q.LegacyInvoiceNumberDigest(r.Context(), s.Workspace.ID)
				return err
			}
			numbers, err = q.LegacyInvoiceNumbers(r.Context(), s.Workspace.ID, r.URL.Query().Get("after"))
			return err
		})
		if errors.Is(err, errReadDenied) || errors.Is(err, store.ErrNotFound) {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if errors.Is(err, conflict) {
			w.WriteHeader(http.StatusConflict)
			return
		}
		if err != nil {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		if r.Method != http.MethodGet {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if countersOnly {
			auth.WriteJSON(w, http.StatusOK, map[string]any{"data": counters})
			return
		}
		if digestOnly {
			auth.WriteJSON(w, http.StatusOK, map[string]string{"digest": digest})
			return
		}
		auth.WriteJSON(w, http.StatusOK, map[string]any{"data": numbers})
	})
	mux.Handle("GET /api/v1/private-migration/{workspace}/invoice-numbers", migrationNumbers)
	mux.Handle("POST /api/v1/private-migration/{workspace}/invoice-numbers/cutover", migrationNumbers)
	mux.Handle("PUT /api/v1/private-migration/{workspace}/invoice-numbers", migrationNumbers)
	RegisterCore(mux, db, authentication)
}

// RegisterCore registers ciphertext revisions and grants backed by the compact schema.
func RegisterCore(mux *http.ServeMux, db *store.Store, authentication *auth.Service) {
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
			digest, status := memberRead(r.Context(), db, s, "", func(q store.Q, resources []string) (string, error) {
				return q.PrivateRevisionDigest(r.Context(), s.Workspace.ID, s.User.ID, resources)
			})
			if status != http.StatusOK {
				w.WriteHeader(status)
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
		addresses, status := memberRead(r.Context(), db, s, r.URL.Query().Get("resource"), func(q store.Q, resources []string) ([]store.PrivateRevisionAddress, error) {
			return q.PrivateRevisionAddresses(r.Context(), s.Workspace.ID, s.User.ID, record, revision, selected, resources)
		})
		if status != http.StatusOK {
			w.WriteHeader(status)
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
					accepted, err = q.AppendGrantedInvoiceRevision(r.Context(), s.Workspace.ID, s.User.ID, record, parent, revision, b, nil)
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
			numberingRoot := r.Pattern == "PUT /api/v1/private-records/{workspace}/{record}/{revision}/invoice-numbering"
			if numberingRoot && scope != "invoice-numbering" {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			if scope != "" && scope != "invoices" && scope != "expenses" && scope != "invoice-settings" && !numberingRoot {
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
				if numberingRoot && role != "owner" {
					return nil
				}
				if !numberingRoot && scope != "" && !permissions.Allows(role, scopes, action+scope) {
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
		if expected := r.Header.Get("X-Helvetly-User"); expected != "" && expected != s.User.ID {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		b, status := memberRead(r.Context(), db, s, "", func(q store.Q, resources []string) ([]byte, error) {
			return q.PrivateRevision(r.Context(), s.Workspace.ID, s.User.ID, record, revision, resources)
		})
		if status != http.StatusOK {
			w.WriteHeader(status)
			return
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Write(b)
	})
	registerGrants := func(resource, put, revoke, get string) {
		recipientPermission := "read:" + resource
		if resource == "invoice-numbering" {
			recipientPermission = "write:invoices"
		}
		canManage := func(role string, scopes []string) bool {
			if resource == "invoice-numbering" {
				return role == "owner"
			}
			return permissions.Allows(role, scopes, "write:"+resource)
		}
		grantHandler := authentication.SignedIn(func(w http.ResponseWriter, r *http.Request, s store.Session) {
			w.Header().Set("Cache-Control", "no-store")
			if r.PathValue("workspace") != s.Workspace.ID || !uuid.MatchString(r.PathValue("record")) || !uuid.MatchString(r.PathValue("revision")) {
				w.WriteHeader(404)
				return
			}
			if r.Header.Get("X-Helvetly-User") != s.User.ID || !canManage(s.Role, s.Scopes) {
				w.WriteHeader(403)
				return
			}
			var grant []byte
			var parts map[string][]byte
			var err error
			if r.Method == http.MethodPut {
				switch {
				case r.Header.Get("Content-Type") == "application/octet-stream":
					grant, err = io.ReadAll(http.MaxBytesReader(w, r.Body, 6432))
				case resource == "expenses" && r.Header.Get("Content-Type") == "application/json":
					var body struct {
						Grant []byte            `json:"grant"`
						Parts map[string][]byte `json:"parts"`
					}
					var raw []byte
					raw, err = io.ReadAll(http.MaxBytesReader(w, r.Body, 16<<20))
					if err == nil {
						err = json.Unmarshal(raw, &body)
					}
					grant, parts = body.Grant, body.Parts
					for address, part := range parts {
						record, revision, _ := strings.Cut(address, "/")
						if !uuid.MatchString(record) || !uuid.MatchString(revision) || len(part) != 6432 || part[0] != 2 {
							w.WriteHeader(400)
							return
						}
					}
				default:
					w.WriteHeader(415)
					return
				}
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
				if !canManage(role, scopes) {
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
				if !permissions.Allows(role, scopes, recipientPermission) {
					return nil
				}
				ok, err := q.GrantPrivateRevision(r.Context(), s.Workspace.ID, s.User.ID, r.PathValue("record"), r.PathValue("revision"), recipient, resource, grant)
				if ok && err == nil && len(parts) > 0 {
					ok, err = q.SetPrivateExpenseGrantParts(r.Context(), s.Workspace.ID, s.User.ID, recipient, r.PathValue("record"), r.PathValue("revision"), parts)
					if err == nil && !ok {
						return store.ErrNotFound // rollback the parent grant as well
					}
				}
				if ok {
					status = http.StatusNoContent
				}
				return err
			})
			if errors.Is(err, store.ErrNotFound) {
				w.WriteHeader(http.StatusConflict)
				return
			}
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
			if r.Header.Get("X-Helvetly-User") != s.User.ID || !permissions.Allows(s.Role, s.Scopes, recipientPermission) {
				w.WriteHeader(403)
				return
			}
			bundle, status := memberRead(r.Context(), db, s, resource, func(q store.Q, _ []string) ([]byte, error) {
				if resource == "expenses" && r.URL.Query().Has("part") {
					record, revision, _ := strings.Cut(r.URL.Query().Get("part"), "/")
					if !uuid.MatchString(record) || !uuid.MatchString(revision) {
						return nil, store.ErrNotFound
					}
					return q.GrantedPrivateExpensePart(r.Context(), s.Workspace.ID, s.User.ID, r.PathValue("record"), r.PathValue("revision"), record, revision)
				}
				return q.GrantedPrivateRevision(r.Context(), s.Workspace.ID, s.User.ID, r.PathValue("record"), r.PathValue("revision"), resource)
			})
			if status != http.StatusOK {
				w.WriteHeader(status)
				return
			}
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Write(bundle)
		}))
	}
	registerGrants("invoice-numbering",
		"PUT /api/v1/private-records/{workspace}/{record}/{revision}/invoice-numbering-grants/{recipient}",
		"DELETE /api/v1/private-records/{workspace}/{record}/{revision}/invoice-numbering-grants/{recipient}",
		"GET /api/v1/private-records/{workspace}/{record}/{revision}/invoice-numbering-grant",
	)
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
	mux.Handle("PUT /api/v1/private-records/{workspace}/{record}/{revision}/invoice-numbering", handle)
	mux.Handle("PUT /api/v1/private-records/{workspace}/{record}/{revision}/invoice-draft", handle)
	mux.Handle("PUT /api/v1/private-records/{workspace}/{record}/{revision}/expense-draft", handle)
	mux.Handle("PUT /api/v1/private-records/{workspace}/{record}/{revision}/invoice-parent/{parent}", handle)
}
