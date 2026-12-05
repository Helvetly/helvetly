package privaterecords

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"regexp"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

var draftVersion = regexp.MustCompile(`^"[0-9a-f]{64}"$`)

type DraftMigration struct {
	Record   string
	Revision string
	Digest   []byte
	Version  string
	Receipt  [sha256.Size]byte
}

func ReadDraftMigration(w http.ResponseWriter, r *http.Request, sess store.Session, decode func(http.ResponseWriter, *http.Request, any) bool) (DraftMigration, bool) {
	var body struct {
		Record   string `json:"record"`
		Revision string `json:"revision"`
		Digest   string `json:"digest"`
	}
	if r.Header.Get("X-Helvetly-Workspace") != sess.Workspace.ID || r.Header.Get("X-Helvetly-User") != sess.User.ID {
		w.WriteHeader(http.StatusForbidden)
		return DraftMigration{}, false
	}
	if !auth.PrivateReadScope(w, r, sess) {
		return DraftMigration{}, false
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	if !decode(w, r, &body) {
		return DraftMigration{}, false
	}
	version := r.Header.Get("If-Match")
	digest, err := hex.DecodeString(body.Digest)
	if !draftVersion.MatchString(version) || !uuid.MatchString(body.Record) ||
		!uuid.MatchString(body.Revision) || err != nil || len(digest) != sha256.Size {
		w.WriteHeader(http.StatusBadRequest)
		return DraftMigration{}, false
	}
	receipt := sha256.Sum256([]byte("helvetly/draft-migration/v1\x00" + r.PathValue("id") + "\x00" + version + "\x00" + hex.EncodeToString(digest)))
	return DraftMigration{Record: body.Record, Revision: body.Revision, Digest: digest, Version: version, Receipt: receipt}, true
}
