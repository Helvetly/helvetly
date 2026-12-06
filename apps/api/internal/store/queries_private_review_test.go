package store

import (
	"bytes"
	"crypto/mldsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"testing"
	"time"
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
	const legacyRoot = "00000000-0000-4000-8000-000000000004"
	if _, err := pool.Exec(ctx, `INSERT INTO private_record_revisions
		(workspace_id,created_by,record_id,revision_id,envelope,read_resource)
		VALUES ('ws','alice',$1,$2,$3,'invoices')`, record, legacyRoot, envelope); err != nil {
		t.Fatal(err)
	}
	if err := db.Tx(ctx, func(q Q) error {
		_, err := q.OpenPrivateInvoiceReview(ctx, "ws", "alice", record, parent, digest[:])
		return err
	}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("opened a review for a draft with two legacy roots: %v", err)
	}
	if _, err := pool.Exec(ctx, "DELETE FROM private_record_revisions WHERE workspace_id='ws' AND record_id=$1 AND revision_id=$2", record, legacyRoot); err != nil {
		t.Fatal(err)
	}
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
			fields := []string{"helvetly/invoice-review/v2", "ws", record, revision, hex.EncodeToString(digest[:]), request, reviewer.id, hex.EncodeToString(commitment[:])}
			sign := func() []byte {
				t.Helper()
				message, err := json.Marshal(fields)
				if err != nil {
					t.Fatal(err)
				}
				signature, err := key.Sign(nil, message, nil)
				if err != nil {
					t.Fatal(err)
				}
				return signature
			}
			decision := PrivateReviewDecision{Request: request, Commitment: commitment[:], PublicKey: spki, Signature: sign()}
			recordDecision := func(want bool) {
				t.Helper()
				var recorded bool
				err := db.Tx(ctx, func(q Q) error {
					var err error
					recorded, err = q.RecordPrivateReviewDecision(ctx, "ws", reviewer.id, record, revision, decision)
					return err
				})
				if err != nil || recorded != want {
					t.Fatalf("record review = %t, %v; want %t", recorded, err, want)
				}
			}
			recordDecision(reviewer.allowed)
			if !reviewer.allowed {
				return
			}
			decision.OpeningEnvelope = make([]byte, 1150)
			decision.OpeningEnvelope[0] = 2
			fields[0] = "helvetly/invoice-review/v3"
			envelopeDigest := sha256.Sum256(decision.OpeningEnvelope)
			fields = append(fields, hex.EncodeToString(envelopeDigest[:]))
			decision.Signature = sign()
			decision.OpeningEnvelope[1149] = 1
			recordDecision(false)
			decision.OpeningEnvelope[1149] = 0
			recordDecision(true)
			stored, err := db.PrivateReviewDecision(ctx, "ws", "bob", record, revision, reviewer.id)
			if err != nil || !bytes.Equal(stored.OpeningEnvelope, decision.OpeningEnvelope) || !bytes.Equal(stored.Signature, decision.Signature) {
				t.Fatalf("upgraded review did not retain the signed envelope: %v", err)
			}
			reopen := func() string {
				t.Helper()
				var next string
				if err := db.Tx(ctx, func(q Q) error {
					var err error
					next, err = q.OpenPrivateInvoiceReview(ctx, "ws", "bob", record, revision, digest[:])
					return err
				}); err != nil {
					t.Fatal(err)
				}
				return next
			}
			if reopen() != request {
				t.Fatal("retry changed the review request")
			}
			policy := ApprovalPolicy{DocType: "invoice", Enabled: true, Rules: []ApprovalRule{{Min: 2}}}
			if err := db.SaveApprovalPolicy(ctx, "ws", policy, "alice", time.Now()); err != nil {
				t.Fatal(err)
			}
			recordDecision(false)
			if _, err := db.PrivateReviewDecision(ctx, "ws", "bob", record, revision, reviewer.id); !errors.Is(err, ErrNotFound) {
				t.Fatalf("superseded policy still has a current decision: %v", err)
			}
			next := reopen()
			if next == request {
				t.Fatal("policy change did not rotate the review request")
			}
			recordDecision(false)
			fields[5], decision.Request = next, next
			decision.Signature = sign()
			recordDecision(true)
			group := ApprovalGroup{ID: "apg_invoice", Name: "Invoice reviewers", MemberIDs: []string{reviewer.id}}
			if err := db.SaveApprovalGroup(ctx, "ws", group, true, time.Now()); err != nil {
				t.Fatal(err)
			}
			policy.Rules = []ApprovalRule{{GroupID: &group.ID, Min: 1}}
			if err := db.SaveApprovalPolicy(ctx, "ws", policy, "alice", time.Now()); err != nil {
				t.Fatal(err)
			}
			groupRequest := reopen()
			fields[5], decision.Request = groupRequest, groupRequest
			decision.Signature = sign()
			recordDecision(true)
			group.MemberIDs = []string{"alice"}
			if err := db.SaveApprovalGroup(ctx, "ws", group, false, time.Now()); err != nil {
				t.Fatal(err)
			}
			recordDecision(false)
			if reopen() == groupRequest {
				t.Fatal("group change did not rotate the review request")
			}
		})
	}
}
