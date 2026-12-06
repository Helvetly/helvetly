package store

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"helvetly.com/api/internal/invoicenumber"
	"io/fs"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
)

// migrationProvider: goose on a fresh, empty schema, to run migrations one at a time around test data.
func migrationProvider(t *testing.T, options ...goose.ProviderOption) (*goose.Provider, *pgxpool.Pool) {
	t.Helper()
	ctx := context.Background()
	base := os.Getenv("HELVETLY_TEST_DATABASE_URL")
	if base == "" {
		base = "postgres://helvetly:helvetly@localhost:5433/helvetly?sslmode=disable"
	}
	admin, err := pgxpool.New(ctx, base)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(admin.Close)
	schema := "test_" + strings.ToLower(rand.Text()[:12])
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = admin.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE") })
	u, _ := url.Parse(base)
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	pool, err := pgxpool.New(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	files, _ := fs.Sub(migrations, "migrations")
	db := stdlib.OpenDBFromPool(pool)
	t.Cleanup(func() { _ = db.Close() })
	p, err := goose.NewProvider(goose.DialectPostgres, db, files, options...)
	if err != nil {
		t.Fatal(err)
	}
	return p, pool
}

// TestConcurrentMigrateEmptySchema: the first deploy, where instances with their own pools (processes) all find an
// empty schema, still comes up with every migration applied once.
func TestConcurrentMigrateEmptySchema(t *testing.T) {
	ctx := context.Background()
	_, pool := migrationProvider(t)
	errs := make(chan error, 3)
	for range cap(errs) {
		go func() {
			own, err := pgxpool.New(ctx, pool.Config().ConnString())
			if err != nil {
				errs <- err
				return
			}
			defer own.Close()
			errs <- migrate(ctx, own)
		}()
	}
	for range cap(errs) {
		if err := <-errs; err != nil {
			t.Fatal(err)
		}
	}
	files, _ := fs.ReadDir(migrations, "migrations")
	var n, distinct int
	if err := pool.QueryRow(ctx, `SELECT count(*), count(DISTINCT version_id) FROM goose_db_version WHERE version_id > 0`).Scan(&n, &distinct); err != nil ||
		n != len(files) || distinct != n {
		t.Fatalf("%d rows, %d versions of %d migrations: %v", n, distinct, len(files), err)
	}
}

func TestMarkExistingPrivateDocumentEnvelopes(t *testing.T) {
	p, db := migrationProvider(t)
	ctx := t.Context()
	if _, err := p.UpTo(ctx, 20261206082109); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `
		INSERT INTO workspaces(id,name,created_at) VALUES ('ws','Workspace',now());
		INSERT INTO documents(id,workspace_id,name,size,content_type,object_key,created_at,updated_at) VALUES
		('doc_private','ws','opaque.json',32,'application/json','ws/private-documents/doc_private/envelope.json',now(),now()),
		('doc_plain','ws','opaque.json',32,'application/json','workspaces/ws/documents/doc_plain/envelope.json',now(),now());
	`); err != nil {
		t.Fatal(err)
	}
	if _, err := p.UpTo(ctx, 20261206091542); err != nil {
		t.Fatal(err)
	}
	var private, plain bool
	if err := db.QueryRow(ctx, `SELECT (SELECT private_envelope FROM documents WHERE id='doc_private'),
		(SELECT private_envelope FROM documents WHERE id='doc_plain')`).Scan(&private, &plain); err != nil || !private || plain {
		t.Fatalf("private=%t plain=%t: %v", private, plain, err)
	}
}

func TestRemovePrivateDocumentAutomaticMetadata(t *testing.T) {
	p, db := migrationProvider(t)
	ctx := t.Context()
	if _, err := p.UpTo(ctx, 20261206091542); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `
		INSERT INTO workspaces(id,name,created_at) VALUES ('ws','Workspace',now());
		INSERT INTO documents(id,workspace_id,name,size,content_type,object_key,created_at,updated_at,
			private_envelope,tags,auto_tags,removed_auto_tags,locked_tags,filed_kind)
		SELECT id,'ws','opaque.json',32,'application/json',id,now(),now(),private,
			ARRAY['manual','customer-name','receipt'],ARRAY['customer-name'],ARRAY['former-customer'],ARRAY['receipt'],'receipt'
		FROM (VALUES ('doc_private',true),('doc_plain',false)) AS files(id,private);
	`); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatal(err)
	}
	var privateClean, plainUnchanged bool
	err := db.QueryRow(ctx, `SELECT
		(SELECT tags=ARRAY['manual'] AND auto_tags='{}' AND removed_auto_tags='{}' AND locked_tags='{}' AND filed_kind IS NULL
			FROM documents WHERE id='doc_private'),
		(SELECT tags=ARRAY['manual','customer-name','receipt'] AND auto_tags=ARRAY['customer-name']
			AND removed_auto_tags=ARRAY['former-customer'] AND locked_tags=ARRAY['receipt'] AND filed_kind='receipt'
			FROM documents WHERE id='doc_plain')`).Scan(&privateClean, &plainUnchanged)
	if err != nil || !privateClean || !plainUnchanged {
		t.Fatalf("private clean=%t, plain unchanged=%t: %v", privateClean, plainUnchanged, err)
	}
}

func TestMarkExistingPrivateReceiptCopies(t *testing.T) {
	p, db := migrationProvider(t)
	ctx := t.Context()
	if _, err := p.UpTo(ctx, 20261206092057); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	if _, err := db.Exec(ctx, "INSERT INTO workspaces(id,name,created_at) VALUES ('ws','Workspace',$1)", now); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, "INSERT INTO users(id,email,name,created_at,updated_at) VALUES ('user','member@example.test','Member',$1,$1)", now); err != nil {
		t.Fatal(err)
	}
	q := Q{db: db}
	expense := Expense{ID: "exp", Source: "manual", Kind: "business", Currency: "CHF", AmountMode: "gross",
		EntryMode: "single", InputTax: "none", PaymentStatus: "unpaid", ExchangeRate: 1000000,
		Base: ExpenseBase{Currency: "CHF"}, CreatedBy: &Person{ID: "user"}}
	if err := q.CreateExpense(ctx, "ws", &expense, now); err != nil {
		t.Fatal(err)
	}
	const name = "6e52c184-7c9b-42c0-a5cf-87c0a0a5e54a.23243122-7cb3-4b1d-b2b5-236543fdc74f.json"
	hash := strings.Repeat("a", 64)
	r := Receipt{ID: "rcp", Name: name, SHA256: hash, Size: 4500, ContentType: "application/json", CreatedAt: now,
		ObjectKey: "workspaces/ws/expenses/exp/rcp/" + name}
	if err := q.CreateReceipt(ctx, "ws", expense.ID, "user", r); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `INSERT INTO documents(id,workspace_id,name,size,content_type,object_key,sha256,
		created_at,updated_at,receipt_origin_id,tags,auto_tags,locked_tags,removed_auto_tags,filed_kind)
		SELECT id,'ws',$1,4500,'application/json',prefix || id || '/' || $1,hash,
			now(),now(),'rcp',ARRAY['manual','supplier'],ARRAY['supplier'],ARRAY['receipt'],ARRAY['former-supplier'],'receipt'
		FROM (VALUES ('doc_receipt','ws/documents/',$2),
			('doc_plain','workspaces/ws/documents/',$2),
			('doc_changed','ws/documents/',repeat('b',64))) AS files(id,prefix,hash)`, name, hash); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatal(err)
	}
	var migrated, unchanged int
	err := db.QueryRow(ctx, `SELECT
		count(*) FILTER (WHERE id='doc_receipt' AND receipt_origin_id='rcp' AND private_envelope AND tags=ARRAY['manual']
			AND auto_tags='{}' AND locked_tags='{}' AND removed_auto_tags='{}' AND filed_kind IS NULL),
		count(*) FILTER (WHERE id IN ('doc_plain','doc_changed') AND NOT private_envelope AND tags=ARRAY['manual','supplier'])
		FROM documents`).Scan(&migrated, &unchanged)
	if err != nil || migrated != 1 || unchanged != 2 {
		t.Fatalf("migrated=%d unchanged=%d: %v", migrated, unchanged, err)
	}
}

// TestDownUp: the squashed migration's Down removes everything its Up made, so Up runs again on the same schema.
func TestDownUp(t *testing.T) {
	ctx := context.Background()
	p, pool := migrationProvider(t)
	for _, step := range []func(context.Context) error{
		func(ctx context.Context) error { _, err := p.Up(ctx); return err },
		func(ctx context.Context) error { _, err := p.DownTo(ctx, 0); return err },
		func(ctx context.Context) error { _, err := p.Up(ctx); return err },
	} {
		if err := step(ctx); err != nil {
			t.Fatal(err)
		}
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM limits`).Scan(&n); err != nil || n == 0 {
		t.Fatalf("limits has %d rows after Down and Up: %v", n, err)
	}
}

// legacySchema: a schema with the baseline's tables whose goose history reads as the numbered migrations up to
// version, as on a database those migrations made.
func legacySchema(t *testing.T, version int) *pgxpool.Pool {
	t.Helper()
	ctx := t.Context()
	p, pool := migrationProvider(t)
	// Only the baseline: what the numbered migrations made. Later migrations run when the instance starts.
	if _, err := p.UpTo(ctx, baselineVersion); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM goose_db_version WHERE version_id > 0`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO goose_db_version (version_id, is_applied)
		SELECT v, true FROM generate_series(1, $1::int) v`, version); err != nil {
		t.Fatal(err)
	}
	return pool
}

// TestAdoptBaseline: instances starting together on a database at the last numbered migration record the baseline
// once and never run it (its CREATE TABLEs would fail on the existing tables); a later start changes nothing.
func TestAdoptBaseline(t *testing.T) {
	ctx := t.Context()
	pool := legacySchema(t, lastLegacyVersion)
	errs := make(chan error, 3)
	for range cap(errs) {
		go func() {
			own, err := pgxpool.New(ctx, pool.Config().ConnString())
			if err != nil {
				errs <- err
				return
			}
			defer own.Close()
			errs <- migrate(ctx, own)
		}()
	}
	for range cap(errs) {
		if err := <-errs; err != nil {
			t.Fatal(err)
		}
	}
	if err := migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	var rows, baseline int
	if err := pool.QueryRow(ctx, `SELECT count(*), count(*) FILTER (WHERE version_id = $1 AND is_applied)
		FROM goose_db_version WHERE version_id <= $1`, baselineVersion).Scan(&rows, &baseline); err != nil || rows != lastLegacyVersion+2 || baseline != 1 {
		t.Fatalf("%d rows, baseline recorded %d times: %v", rows, baseline, err)
	}
}

// TestAdoptBaselineRefusesEarlierVersion: a database short of the last numbered migration cannot take the baseline and
// is told which release to run first, its history untouched.
func TestAdoptBaselineRefusesEarlierVersion(t *testing.T) {
	ctx := t.Context()
	pool := legacySchema(t, lastLegacyVersion-2)
	err := migrate(ctx, pool)
	if err == nil || !strings.Contains(err.Error(), "this database is at migration 00128; upgrade to Helvetly "+lastLegacyRelease) {
		t.Fatalf("migrate: %v", err)
	}
	var rows int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM goose_db_version WHERE version_id > 0`).Scan(&rows); err != nil ||
		rows != lastLegacyVersion-2 {
		t.Fatalf("%d rows: %v", rows, err)
	}
}

// TestBaselineSchemaRules: rules the baseline keeps from the numbered migrations (00007: published offers and their
// audit never change; 00023: an approval of AI names its notice version, a withdrawal need not).
func TestBaselineSchemaRules(t *testing.T) {
	ctx := t.Context()
	p, pool := migrationProvider(t)
	if _, err := p.Up(ctx); err != nil {
		t.Fatal(err)
	}
	var offers, plans, keys int
	if err := pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM offer_versions), (SELECT count(*) FROM limit_plans),
		(SELECT count(*) FROM limits)`).Scan(&offers, &plans, &keys); err != nil || offers != 2 || plans == 0 || keys == 0 {
		t.Fatalf("reference data: %d offers, %d plan values, %d limits: %v", offers, plans, keys, err)
	}
	if o, err := (Q{db: pool}).CurrentOffer(ctx); err != nil || o.ID != "helvetly-v2" {
		t.Fatalf("offer on sale: %+v %v", o, err)
	}
	for _, sql := range []string{
		`UPDATE limit_plans SET value = 1 WHERE limit_key = 'clients'`,
		`DELETE FROM limit_plans WHERE limit_key = 'clients'`,
		`INSERT INTO limit_plans (offer_id, plan_id, limit_key, state, value) VALUES ('helvetly-v1', 'basic', 'clients', 'limited', 1)`,
		`UPDATE offer_versions SET checksum = 'x'`,
		`DELETE FROM offer_versions`,
		`TRUNCATE limit_plans`,
		`UPDATE offer_audit SET reason = 'x'`,
		`DELETE FROM offer_audit`,
	} {
		if _, err := pool.Exec(ctx, sql); err == nil || !strings.Contains(err.Error(), "immutable") &&
			!strings.Contains(err.Error(), "append-only") && !strings.Contains(err.Error(), "duplicate key") {
			t.Errorf("%s: %v", sql, err)
		}
	}
	if _, err := pool.Exec(ctx, `INSERT INTO workspaces (id, name, created_at) VALUES ('ws_1', 'A', now());
		INSERT INTO users (id, email, name, created_at, updated_at) VALUES ('usr_a', 'a@x.ch', 'A', now(), now())`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO workspace_ai_consents (workspace_id, granted, user_id, at) VALUES ('ws_1', true, 'usr_a', now())`); err == nil {
		t.Error("an approval without a version was accepted")
	}
	if _, err := pool.Exec(ctx, `INSERT INTO workspace_ai_consents (workspace_id, granted, user_id, at) VALUES ('ws_1', false, 'usr_a', now())`); err != nil {
		t.Errorf("a withdrawal without a version: %v", err)
	}
}

func TestConsolidatePrivateInvoiceNumberReservations(t *testing.T) {
	p, db := migrationProvider(t)
	ctx := t.Context()
	const previous = 20261206093310
	if _, err := p.UpTo(ctx, previous); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `
		INSERT INTO workspaces(id,name,created_at) VALUES ('ws','Workspace',now());
		INSERT INTO private_legacy_invoice_numbers(workspace_id,number_tag) VALUES ('ws',decode(repeat('ab',32),'hex'));
	`); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatal(err)
	}
	var migrated bool
	if err := db.QueryRow(ctx, `SELECT to_regclass('private_legacy_invoice_numbers') IS NULL AND EXISTS(
		SELECT FROM private_record_revisions WHERE workspace_id='ws' AND read_resource='legacy-invoice-number'
		AND invoice_number_tag=decode(repeat('ab',32),'hex') AND envelope IS NULL)`).Scan(&migrated); err != nil || !migrated {
		t.Fatalf("legacy reservation moved and table removed: %t (%v)", migrated, err)
	}
	tag, err := db.Exec(ctx, `INSERT INTO private_record_revisions
		(workspace_id,record_id,revision_id,read_resource,invoice_number_tag,envelope)
		VALUES ('ws',gen_random_uuid(),gen_random_uuid(),'invoices',decode(repeat('ab',32),'hex'),decode(repeat('00',1117),'hex'))
		ON CONFLICT DO NOTHING`)
	if err != nil || tag.RowsAffected() != 0 {
		t.Fatalf("historical number was available for issue: %v (%v)", tag, err)
	}
	if _, err := p.DownTo(ctx, previous); err != nil {
		t.Fatal(err)
	}
	var restored bool
	if err := db.QueryRow(ctx, `SELECT EXISTS(SELECT FROM private_legacy_invoice_numbers
		WHERE workspace_id='ws' AND number_tag=decode(repeat('ab',32),'hex'))`).Scan(&restored); err != nil || !restored {
		t.Fatalf("legacy reservation restored on downgrade: %t (%v)", restored, err)
	}
}

func TestPrivateInvoiceNumberClaims(t *testing.T) {
	ctx := context.Background()
	p, pool := migrationProvider(t)
	if _, err := p.Up(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, "INSERT INTO workspaces (id,name,created_at) VALUES ('ws_a','A',now()),('ws_b','B',now())"); err != nil {
		t.Fatal(err)
	}
	const claim = `INSERT INTO private_record_revisions
	(workspace_id, record_id, revision_id, envelope, read_resource, invoice_number_tag)
	VALUES ($1,$2,gen_random_uuid(),decode(repeat('00',1117),'hex'),'invoices',decode(repeat($3,32),'hex'))
	ON CONFLICT DO NOTHING`
	const first = "00000000-0000-4000-8000-000000000001"
	const second = "00000000-0000-4000-8000-000000000002"
	for _, tc := range []struct {
		workspace, record, tag string
		rows                   int64
	}{
		{"ws_a", first, "01", 1}, {"ws_a", second, "01", 0},
		{"ws_a", first, "02", 0}, {"ws_b", second, "01", 1},
	} {
		res, err := pool.Exec(ctx, claim, tc.workspace, tc.record, tc.tag)
		if err != nil || res.RowsAffected() != tc.rows {
			t.Fatalf("claim %+v: rows %d, err %v", tc, res.RowsAffected(), err)
		}
	}
}

func TestPrivateInvoiceClaimReplay(t *testing.T) {
	ctx := context.Background()
	p, pool := migrationProvider(t)
	if _, err := p.Up(ctx); err != nil {
		t.Fatal(err)
	}
	_, err := pool.Exec(ctx, `INSERT INTO workspaces (id,name,created_at) VALUES ('ws','A',now());
		INSERT INTO users (id,email,name,created_at,updated_at) VALUES ('usr','a@example.org','A',now(),now())`)
	if err != nil {
		t.Fatal(err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	q := Q{db: tx}
	const record = "00000000-0000-4000-8000-000000000001"
	const parent = "00000000-0000-4000-8000-000000000002"
	const child = "00000000-0000-4000-8000-000000000003"
	envelope := make([]byte, 4410)
	if ok, err := q.AddPrivateRevisionTx(ctx, "ws", "usr", record, parent, envelope, "invoices"); err != nil || !ok {
		t.Fatalf("draft: %t, %v", ok, err)
	}
	tag := make([]byte, 32)
	other := make([]byte, 32)
	other[0] = 1
	for range 2 {
		if ok, err := q.ReserveLegacyInvoiceNumber(ctx, "ws", other); err != nil || !ok {
			t.Fatalf("historical reservation: %t, %v", ok, err)
		}
	}
	if ok, err := q.AppendGrantedInvoiceRevision(ctx, "ws", "usr", record, parent, child, envelope, other); err != nil || ok {
		t.Fatalf("historical collision: %t, %v", ok, err)
	}

	for _, tc := range []struct {
		tag []byte
		ok  bool
	}{{tag, true}, {tag, true}, {other, false}, {nil, false}} {
		ok, err := q.AppendGrantedInvoiceRevision(ctx, "ws", "usr", record, parent, child, envelope, tc.tag)
		if err != nil || ok != tc.ok {
			t.Fatalf("claim %x: %t, %v", tc.tag, ok, err)
		}
	}
	if ok, err := q.ReserveLegacyInvoiceNumber(ctx, "ws", tag); err != nil || ok {
		t.Fatalf("private collision: %t, %v", ok, err)
	}
	const later = "00000000-0000-4000-8000-000000000004"
	if ok, err := q.AppendGrantedInvoiceRevision(ctx, "ws", "usr", record, child, later, envelope, nil); err != nil || ok {
		t.Fatalf("edit after issue: %t, %v", ok, err)
	}
	if ok, err := q.AddPrivateRevisionTx(ctx, "ws", "usr", record, later, envelope, "invoices"); err != nil || ok {
		t.Fatalf("personal write after issue: %t, %v", ok, err)
	}
}

func TestConcurrentPrivateInvoiceNumberClaim(t *testing.T) {
	ctx := context.Background()
	p, pool := migrationProvider(t)
	if _, err := p.Up(ctx); err != nil {
		t.Fatal(err)
	}
	_, err := pool.Exec(ctx, `INSERT INTO workspaces (id,name,created_at) VALUES ('ws','A',now());
		INSERT INTO users (id,email,name,created_at,updated_at) VALUES
		('alice','alice@example.org','Alice',now(),now()),('bob','bob@example.org','Bob',now(),now());
		INSERT INTO workspace_members (workspace_id,user_id,role,created_at)
		VALUES ('ws','alice','owner',now()),('ws','bob','admin',now())`)
	if err != nil {
		t.Fatal(err)
	}
	db := Store{Q: Q{db: pool}, pool: pool}
	drafts := []struct{ author, record string }{
		{"alice", "00000000-0000-4000-8000-000000000001"},
		{"bob", "00000000-0000-4000-8000-000000000002"},
	}
	const parent = "00000000-0000-4000-8000-000000000003"
	const child = "00000000-0000-4000-8000-000000000004"
	envelope := make([]byte, 4410)
	tag := make([]byte, 32)
	for _, d := range drafts {
		ok, err := db.AddPrivateRevision(ctx, "ws", d.author, d.record, parent, envelope, "invoices")
		if err != nil || !ok {
			t.Fatalf("draft: %t, %v", ok, err)
		}
	}
	if _, err := pool.Exec(ctx, "UPDATE workspaces SET private_numbering_only=true,private_counter_revision=1,private_counter_envelope=$1 WHERE id='ws'", envelope); err != nil {
		t.Fatal(err)
	}
	const root = "00000000-0000-4000-8000-000000000005"
	if ok, err := db.AddPrivateRevision(ctx, "ws", "alice", root, parent, envelope, "invoice-numbering"); err != nil || !ok {
		t.Fatalf("numbering root: %t %v", ok, err)
	}
	grant := make([]byte, 6432)
	grant[0] = 2
	if ok, err := db.GrantPrivateRevision(ctx, "ws", "alice", root, parent, "bob", "invoice-numbering", grant); err != nil || !ok {
		t.Fatalf("grant: %t %v", ok, err)
	}
	if err := db.RevokePrivateRevisionGrant(ctx, "ws", "alice", root, parent, "bob", "invoice-numbering"); err != nil {
		t.Fatal(err)
	}
	reviewed := sha256.Sum256(envelope)
	defaultDigest := invoicenumber.FormatDigest(invoicenumber.DefaultFormat, nil)
	if ok, err := db.CommitPrivateInvoiceNumber(ctx, "ws", "bob", drafts[1].record, parent, child, envelope, tag, 1, envelope, []string{}, defaultDigest, reviewed[:]); err != nil || ok {
		t.Fatalf("issue after revoked numbering grant: %t %v", ok, err)
	}
	if ok, err := db.GrantPrivateRevision(ctx, "ws", "alice", root, parent, "bob", "invoice-numbering", grant); err != nil || !ok {
		t.Fatalf("restore grant: %t %v", ok, err)
	}
	if _, err := pool.Exec(ctx, `UPDATE workspace_members SET role='member', scopes=ARRAY['read:invoices'] WHERE workspace_id='ws' AND user_id='bob'`); err != nil {
		t.Fatal(err)
	}
	if ok, err := db.CommitPrivateInvoiceNumber(ctx, "ws", "bob", drafts[1].record, parent, child, envelope, tag, 1, envelope, []string{}, defaultDigest, reviewed[:]); err != nil || ok {
		t.Fatalf("issue with read-only membership and active grant: %t %v", ok, err)
	}
	if _, err := pool.Exec(ctx, `UPDATE workspace_members SET scopes=ARRAY['write:invoices'] WHERE workspace_id='ws' AND user_id='bob'`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.CommitPrivateInvoiceNumber(ctx, "ws", drafts[0].author, drafts[0].record, parent, child, envelope, tag, 1, []byte{1}, []string{}, defaultDigest, reviewed[:]); err == nil {
		t.Fatal("invalid counter envelope accepted")
	}
	if closed, err := db.ClosePeriod(ctx, "ws", "2025-12", nil, time.Now()); err != nil || !closed {
		t.Fatalf("close period during private issue: %t %v", closed, err)
	}
	if ok, err := db.CommitPrivateInvoiceNumber(ctx, "ws", "bob", drafts[1].record, parent, child, envelope, tag, 1, envelope, []string{}, defaultDigest, reviewed[:]); err != nil || ok {
		t.Fatalf("stale period snapshot: %t %v", ok, err)
	}
	if ok, err := db.CommitPrivateInvoiceNumber(ctx, "ws", "bob", drafts[1].record, parent, child, envelope, tag, 1, envelope, []string{"2025-12"}, invoicenumber.FormatDigest("PREFIX-{YYYY}-{NNN}", nil), reviewed[:]); err != nil || ok {
		t.Fatalf("stale numbering format: %t %v", ok, err)
	}
	if ok, err := db.CommitPrivateInvoiceNumber(ctx, "ws", "bob", drafts[1].record, parent, child, envelope, tag, 1, envelope, []string{"2025-12"}, defaultDigest, make([]byte, 32)); err != nil || ok {
		t.Fatalf("different reviewed envelope: %t %v", ok, err)
	}
	policy := ApprovalPolicy{DocType: "invoice", Enabled: true, Rules: []ApprovalRule{{Min: 1}}}
	if err := db.SaveApprovalPolicy(ctx, "ws", policy, "alice", time.Now()); err != nil {
		t.Fatal(err)
	}
	if ok, err := db.CommitPrivateInvoiceNumber(ctx, "ws", "bob", drafts[1].record, parent, child, envelope, tag, 1, envelope, []string{"2025-12"}, defaultDigest, reviewed[:]); err != nil || ok {
		t.Fatalf("private issue without verifiable approval: %t %v", ok, err)
	}
	policy.Enabled = false
	if err := db.SaveApprovalPolicy(ctx, "ws", policy, "alice", time.Now()); err != nil {
		t.Fatal(err)
	}
	db.SetAdmission(func(_ context.Context, _ Q, workspace, resource string, add int64) error {
		if workspace != "ws" || resource != "invoices_per_month" || add != 1 {
			t.Fatalf("unexpected admission: %s %s %d", workspace, resource, add)
		}
		return ErrAdmissionDenied
	})
	if ok, err := db.CommitPrivateInvoiceNumber(ctx, "ws", "bob", drafts[1].record, parent, child, envelope, tag, 1, envelope, []string{"2025-12"}, defaultDigest, reviewed[:]); ok || !errors.Is(err, ErrAdmissionDenied) {
		t.Fatalf("over-limit issue: %t %v", ok, err)
	}
	db.SetAdmission(nil)
	type result struct {
		accepted bool
		err      error
	}
	results := make(chan result, len(drafts))
	start := make(chan struct{})
	for _, d := range drafts {
		go func() {
			<-start
			accepted, err := db.CommitPrivateInvoiceNumber(ctx, "ws", d.author, d.record, parent, child, envelope, tag, 1, envelope, []string{"2025-12"}, defaultDigest, reviewed[:])
			results <- result{accepted, err}
		}()
	}
	close(start)
	winners := 0
	for range drafts {
		r := <-results
		if r.err != nil {
			t.Fatal(r.err)
		}
		if r.accepted {
			winners++
		}
	}
	if winners != 1 {
		t.Fatalf("accepted %d conflicting claims", winners)
	}
	var children int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM private_record_revisions WHERE workspace_id='ws' AND parent_revision_id IS NOT NULL").Scan(&children); err != nil || children != 1 {
		t.Fatalf("persisted %d child revisions, err %v", children, err)
	}
	var last int64
	if err := pool.QueryRow(ctx, "SELECT private_counter_revision FROM workspaces WHERE id='ws'").Scan(&last); err != nil || last != 2 {
		t.Fatalf("counter after competing writes: %d %v", last, err)
	}
	if ok, err := db.AdvancePrivateCounter(ctx, "ws", 2, envelope); err != nil || !ok {
		t.Fatalf("next counter: %t %v", ok, err)
	}
	replays := 0
	for _, d := range drafts {
		ok, err := db.CommitPrivateInvoiceNumber(ctx, "ws", d.author, d.record, parent, child, envelope, tag, 1, envelope, []string{"2025-12"}, defaultDigest, reviewed[:])
		if err != nil {
			t.Fatal(err)
		}
		if ok {
			replays++
		}
	}
	if replays != 1 {
		t.Fatalf("late retries accepted: %d", replays)
	}
	if err := pool.QueryRow(ctx, "SELECT private_counter_revision FROM workspaces WHERE id='ws'").Scan(&last); err != nil || last != 3 {
		t.Fatalf("counter after late retry: %d %v", last, err)
	}

	var consumed int
	if err := pool.QueryRow(ctx, "SELECT COALESCE(sum(consumed),0) FROM usage_events WHERE workspace_id='ws' AND resource='invoices_per_month'").Scan(&consumed); err != nil || consumed != 1 {
		t.Fatalf("usage after rejected, competing and replayed claims: %d %v", consumed, err)
	}
	var linked bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT FROM usage_events u JOIN private_record_revisions r
		ON r.workspace_id=u.workspace_id AND strpos(u.operation, r.record_id::text)>0
		WHERE u.workspace_id='ws' AND u.resource='invoices_per_month')`).Scan(&linked); err != nil || linked {
		t.Fatalf("usage operation includes private record address: %t %v", linked, err)
	}
	// An edit that already holds the record lock may update the parent while issue waits.
	const editingRecord = "00000000-0000-4000-8000-000000000006"
	const editRevision = "00000000-0000-4000-8000-000000000007"
	if ok, err := db.AddPrivateRevision(ctx, "ws", "alice", editingRecord, parent, envelope, "invoices"); err != nil || !ok {
		t.Fatalf("create draft for concurrent edit: %t %v", ok, err)
	}
	raceCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	racingIssue := make(chan result, 1)
	if err := db.Tx(raceCtx, func(q Q) error {
		if err := q.lockPrivateRecord(raceCtx, "ws", editingRecord); err != nil {
			return err
		}
		var editorPID int32
		if err := q.db.QueryRow(raceCtx, "SELECT pg_backend_pid()").Scan(&editorPID); err != nil {
			return err
		}
		go func() {
			accepted, err := db.CommitPrivateInvoiceNumber(raceCtx, "ws", "alice", editingRecord, parent, child,
				envelope, bytes.Repeat([]byte{1}, 32), 3, envelope, []string{"2025-12"}, defaultDigest, reviewed[:])
			racingIssue <- result{accepted, err}
		}()
		for {
			var waiting bool
			err := q.db.QueryRow(raceCtx, `SELECT EXISTS (
				SELECT FROM pg_locks WHERE locktype='advisory' AND NOT granted
				AND $1=ANY(pg_blocking_pids(pid))
			)`, editorPID).Scan(&waiting)
			if err != nil || waiting {
				if err != nil {
					return err
				}
				break
			}
			time.Sleep(10 * time.Millisecond)
		}
		ok, err := q.AppendGrantedInvoiceRevision(raceCtx, "ws", "alice", editingRecord, parent, editRevision, envelope, nil)
		if err != nil || !ok {
			t.Fatalf("edit while issue waits: %t %v", ok, err)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if issue := <-racingIssue; issue.accepted || issue.err != nil {
		t.Fatalf("issue with superseded parent: %t %v", issue.accepted, issue.err)
	}

}

func TestPrivateCounterConcurrentAdvance(t *testing.T) {
	ctx := t.Context()
	p, pool := migrationProvider(t)
	if _, err := p.Up(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, "INSERT INTO workspaces (id,name,created_at) VALUES ('ws','A',now())"); err != nil {
		t.Fatal(err)
	}
	db := Store{Q: Q{db: pool}, pool: pool}
	const root = 1
	envelope := make([]byte, 64)
	if ok, err := db.AdvancePrivateCounter(ctx, "ws", 0, envelope); err != nil || !ok {
		t.Fatalf("initialize: %t %v", ok, err)
	}
	type outcome struct {
		marker byte
		ok     bool
		err    error
	}
	results := make(chan outcome, 2)
	start := make(chan struct{})
	for _, marker := range []byte{1, 2} {
		go func() {
			<-start
			candidate := append([]byte(nil), envelope...)
			candidate[0] = marker
			var ok bool
			err := db.Tx(ctx, func(q Q) error {
				var err error
				ok, err = q.AdvancePrivateCounter(ctx, "ws", root, candidate)
				return err
			})
			results <- outcome{marker, ok, err}
		}()
	}
	close(start)
	var winner byte
	for range 2 {
		r := <-results
		if r.err != nil {
			t.Fatal(r.err)
		}
		if r.ok {
			if winner != 0 {
				t.Fatal("both counter updates committed")
			}
			winner = r.marker
		}
	}
	if winner == 0 {
		t.Fatal("no counter advance committed")
	}
	envelope[0] = winner
	if ok, err := db.AdvancePrivateCounter(ctx, "ws", root, envelope); err != nil || !ok {
		t.Fatalf("retry: %t %v", ok, err)
	}
	envelope[0]++
	if ok, err := db.AdvancePrivateCounter(ctx, "ws", root, envelope); err != nil || ok {
		t.Fatalf("changed retry: %t %v", ok, err)
	}
}
