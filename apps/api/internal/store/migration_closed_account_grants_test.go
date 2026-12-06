package store

import (
	"bytes"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestRevokeClosedAccountGrantsOnUpgrade(t *testing.T) {
	ctx, now := t.Context(), time.Now()
	p, pool := migrationProvider(t)
	if _, err := p.UpTo(ctx, 20261206003708); err != nil {
		t.Fatal(err)
	}
	q := Q{db: pool}
	const (
		workspace = "wsp_legacy"
		owner     = "usr_owner"
		closed    = "usr_closed"
		record    = "c05c93f1-f4d1-47db-b4db-b256a563df18"
		revision  = "9ad82ea0-0cb2-48ca-8de5-4a96912bf1b8"
		document  = "doc_legacy"
	)
	if err := q.CreateWorkspace(ctx, Workspace{ID: workspace, Name: "Legacy"}, "UTC", now); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{owner, closed} {
		if err := q.CreateUser(ctx, User{ID: id, Email: id + "@example.test"}, now); err != nil {
			t.Fatal(err)
		}
		if err := q.AddMember(ctx, workspace, id, "member", now); err != nil {
			t.Fatal(err)
		}
	}
	digest := strings.Repeat("ab", 32)
	if _, err := pool.Exec(ctx, `INSERT INTO documents
		(id,workspace_id,name,size,content_type,object_key,created_at,updated_at,uploaded_by,sha256)
		VALUES ($1,$2,'Private file',0,'application/json','private-file',$3,$3,$4,$5)`,
		document, workspace, now, owner, digest); err != nil {
		t.Fatal(err)
	}
	if added, err := q.AddPrivateRevisionTx(ctx, workspace, owner, record, revision, bytes.Repeat([]byte{2}, 4427), "invoices"); err != nil || !added {
		t.Fatalf("insert revision: %t %v", added, err)
	}
	grant := bytes.Repeat([]byte{2}, 6432)
	for _, id := range []string{owner, closed} {
		if added, err := q.GrantPrivateRevision(ctx, workspace, owner, record, revision, id, "invoices", grant); err != nil || !added {
			t.Fatalf("insert revision grant: %t %v", added, err)
		}
		if _, err := pool.Exec(ctx, "INSERT INTO private_document_member_grants (document_id,recipient_id,envelope) VALUES ($1,$2,$3)", document, id, grant); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := pool.Exec(ctx, "UPDATE users SET deleted_at=$2 WHERE id=$1", closed, now); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"private_revision_grants", "private_document_member_grants"} {
		var recipients []string
		err := pool.QueryRow(ctx, "SELECT array_agg(recipient_id ORDER BY recipient_id) FROM "+table).Scan(&recipients)
		if err != nil || !slices.Equal(recipients, []string{owner}) {
			t.Fatalf("%s recipients after upgrade: %v %v", table, recipients, err)
		}
	}
	if current, err := q.PrivateDocumentMemberGrant(ctx, document, owner); err != nil || !bytes.Equal(current, grant) {
		t.Fatalf("document grant for the original version: %v", err)
	}
	if _, err := pool.Exec(ctx, "UPDATE documents SET sha256=repeat('cd',32) WHERE id=$1", document); err != nil {
		t.Fatal(err)
	}
	if _, err := q.PrivateDocumentMemberGrant(ctx, document, owner); !errors.Is(err, ErrNotFound) {
		t.Fatalf("document grant for a different version: %v", err)
	}
}
