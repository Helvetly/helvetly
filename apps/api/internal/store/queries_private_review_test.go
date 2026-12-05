package store

import (
	"crypto/mldsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"testing"
)

func TestPrivateInvoiceReviewExcludesPreviousAuthors(t *testing.T) {
	ctx := t.Context()
	provider, pool := migrationProvider(t)
	if _, err := provider.Up(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO workspaces (id,name,created_at) VALUES ('ws','A',now());
		INSERT INTO users (id,email,name,created_at,updated_at) VALUES
		('alice','alice@example.org','Alice',now(),now()),('bob','bob@example.org','Bob',now(),now()),
		('cara','cara@example.org','Cara',now(),now());
		INSERT INTO workspace_members (workspace_id,user_id,role,created_at)
		VALUES ('ws','alice','owner',now()),('ws','bob','admin',now()),('ws','cara','member',now())`); err != nil {
		t.Fatal(err)
	}
	db := Store{Q: Q{db: pool}, pool: pool}
	const (
		record   = "00000000-0000-4000-8000-000000000001"
		parent   = "00000000-0000-4000-8000-000000000002"
		revision = "00000000-0000-4000-8000-000000000003"
	)
	envelope := make([]byte, 4410)
	grant := make([]byte, 6432)
	grant[0] = 2
	if ok, err := db.AddPrivateRevision(ctx, "ws", "alice", record, parent, envelope, "invoices"); err != nil || !ok {
		t.Fatalf("create draft: %t %v", ok, err)
	}
	if ok, err := db.GrantPrivateRevision(ctx, "ws", "alice", record, parent, "bob", "invoices", grant); err != nil || !ok {
		t.Fatalf("grant edit: %t %v", ok, err)
	}
	digest := sha256.Sum256(envelope)
	var request string
	if err := db.Tx(ctx, func(q Q) error {
		ok, err := q.AppendGrantedInvoiceRevision(ctx, "ws", "bob", record, parent, revision, envelope, nil)
		if err != nil || !ok {
			t.Fatalf("edit draft: %t %v", ok, err)
		}
		request, err = q.OpenPrivateInvoiceReview(ctx, "ws", "bob", record, revision, digest[:])
		return err
	}); err != nil {
		t.Fatal(err)
	}
	for _, reviewer := range []struct {
		id      string
		allowed bool
	}{{"alice", false}, {"cara", true}} {
		t.Run(reviewer.id, func(t *testing.T) {
			if ok, err := db.GrantPrivateRevision(ctx, "ws", "bob", record, revision, reviewer.id, "invoices", grant); err != nil || !ok {
				t.Fatalf("grant review: %t %v", ok, err)
			}
			key, err := mldsa.GenerateKey(mldsa.MLDSA65())
			if err != nil {
				t.Fatal(err)
			}
			spki, err := x509.MarshalPKIXPublicKey(key.Public())
			if err != nil {
				t.Fatal(err)
			}
			fingerprint := sha256.Sum256(spki)
			if ok, err := db.PinPrivateReviewer(ctx, "ws", "alice", reviewer.id, fingerprint[:]); err != nil || !ok {
				t.Fatalf("pin key: %t %v", ok, err)
			}
			commitment := sha256.Sum256([]byte("test review commitment"))
			message, err := json.Marshal([]string{"helvetly/invoice-review/v2", "ws", record, revision, hex.EncodeToString(digest[:]), request, reviewer.id, hex.EncodeToString(commitment[:])})
			if err != nil {
				t.Fatal(err)
			}
			signature, err := key.Sign(nil, message, nil)
			if err != nil {
				t.Fatal(err)
			}
			decision := PrivateReviewDecision{Request: request, Commitment: commitment[:], PublicKey: spki, Signature: signature}
			var recorded bool
			err = db.Tx(ctx, func(q Q) error {
				var err error
				recorded, err = q.RecordPrivateReviewDecision(ctx, "ws", reviewer.id, record, revision, decision)
				return err
			})
			if err != nil || recorded != reviewer.allowed {
				t.Fatalf("record review = %t, %v; want %t", recorded, err, reviewer.allowed)
			}
		})
	}
}
