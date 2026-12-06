package workspaces

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"sync"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
)

type purgeStorage struct {
	mu    sync.Mutex
	calls []string
	keys  []string
	fail  bool
}

func (p *purgeStorage) PurgeWorkspace(_ context.Context, id string, keys []string) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.calls = append(p.calls, id)
	p.keys = keys
	if p.fail {
		return errors.New("storage unavailable")
	}
	return nil
}

type purgeDomains struct{ ids []string }

func (p *purgeDomains) PurgeHostnames(_ context.Context, _ store.Q, ids []string) error {
	p.ids = append(p.ids, ids...)
	return nil
}

func TestPurgeWorkspaceAtRestoreDeadline(t *testing.T) {
	e := newEnv(t)
	owner, ws := e.person("Closing", "owner")
	home := e.homeWorkspace(owner)
	ctx := t.Context()
	start := time.Now().UTC().Truncate(time.Microsecond)
	e.svc.now = func() time.Time { return start }
	e.seedPurgeRecords(ws, owner.userID, start)
	if code, body := e.do(owner, http.MethodDelete, "/api/v1/workspace", map[string]string{"confirm": "Closing"}); code != http.StatusOK {
		t.Fatalf("delete: %d %+v", code, body)
	}
	var deletion string
	if err := e.raw.QueryRow(ctx, `SELECT id FROM workspace_deletions WHERE workspace_id=$1`, ws).Scan(&deletion); err != nil {
		t.Fatal(err)
	}
	// A retry cannot replace the original deletion and extend the restore window.
	if err := e.st.DeleteWorkspace(ctx, ws, "wdl_retry", owner.userID, start.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	files := &purgeStorage{fail: true}
	domains := &purgeDomains{}
	e.svc.now = func() time.Time { return start.Add(restoreWindow - time.Microsecond) }
	e.svc.PurgeTick(ctx, files, domains)
	if len(files.calls) != 0 {
		t.Fatalf("purged before the deadline: %v", files.calls)
	}
	var pendingReceipts int
	if err := e.raw.QueryRow(ctx, "SELECT count(*) FROM private_receipt_purges WHERE workspace_id=$1", ws).Scan(&pendingReceipts); err != nil || pendingReceipts != 2 {
		t.Fatalf("receipt jobs before workspace purge: %d %v", pendingReceipts, err)
	}
	if _, list := e.do(owner, http.MethodGet, "/api/v1/workspaces/deleted", nil); len(list["data"].([]any)) != 1 {
		t.Fatalf("workspace missing before deadline: %v", list)
	}

	e.svc.now = func() time.Time { return start.Add(restoreWindow) }
	path := "/api/v1/workspaces/deleted/" + deletion + "/restore"
	if code, body := e.do(owner, http.MethodPost, path, nil); code != http.StatusNotFound {
		t.Fatalf("restore at the deadline: %d %+v", code, body)
	}
	var concurrent sync.WaitGroup
	for range 2 {
		concurrent.Go(func() { e.svc.PurgeTick(ctx, files, domains) })
	}
	concurrent.Wait()
	wantKeys := []string{"legacy/pending-private-receipt.pdf", "legacy/synthetic.pdf"}
	slices.Sort(files.keys)
	if !slices.Equal(files.calls, []string{ws}) || !slices.Equal(files.keys, wantKeys) {
		t.Fatalf("storage attempts: %v, keys: %v", files.calls, files.keys)
	}
	if !slices.Equal(domains.ids, []string{"cf_test_host"}) {
		t.Fatalf("provider resources: %v", domains.ids)
	}
	e.assertPurgedRecords(ws, owner.userID, home)
	var remaining int
	if err := e.raw.QueryRow(ctx, `SELECT count(*) FROM workspace_purges WHERE workspace_id=$1`, ws).Scan(&remaining); err != nil || remaining != 1 {
		t.Fatalf("durable retry: %d %v", remaining, err)
	}

	if err := e.raw.QueryRow(ctx, "SELECT count(*) FROM private_receipt_purges WHERE workspace_id=$1", ws).Scan(&pendingReceipts); err != nil || pendingReceipts != 0 {
		t.Fatalf("transferred receipt jobs left: %d %v", pendingReceipts, err)
	}
	files.fail = false
	e.svc.PurgeTick(ctx, files, domains)
	if len(files.calls) != 1 {
		t.Fatal("retried storage before retry time")
	}
	e.svc.now = func() time.Time { return start.Add(restoreWindow + purgeRetry) }
	e.svc.PurgeTick(ctx, files, domains)
	if !slices.Equal(files.calls, []string{ws, ws}) {
		t.Fatalf("storage retry attempts: %v", files.calls)
	}
	slices.Sort(files.keys)
	if !slices.Equal(files.keys, wantKeys) {
		t.Fatalf("storage retry lost keys: %v", files.keys)
	}
	if err := e.raw.QueryRow(ctx, `SELECT count(*) FROM workspace_purges WHERE workspace_id=$1`, ws).Scan(&remaining); err != nil || remaining != 0 {
		t.Fatalf("finished job left: %d %v", remaining, err)
	}
}

func (e *env) homeWorkspace(owner *browser) string {
	e.t.Helper()
	ctx := e.t.Context()
	home := "wsp_open"
	if err := e.st.CreateWorkspace(ctx, store.Workspace{ID: home, Name: "Home"}, "UTC", time.Now()); err != nil {
		e.t.Fatal(err)
	}
	if err := e.st.AddMember(ctx, home, owner.userID, "owner", time.Now()); err != nil {
		e.t.Fatal(err)
	}
	return home
}

func (e *env) seedPurgeRecords(ws, uid string, now time.Time) {
	e.t.Helper()
	ctx := e.t.Context()
	for _, query := range []string{
		`INSERT INTO clients (id, workspace_id, number, name, created_at, updated_at)
			VALUES ('cli_a',$1,1,'Client',$3,$3)`,
		`INSERT INTO invoices (id,workspace_id,kind,status,client_id,issue_date,due_date,currency,language,vat_mode,
			discount_percent,subtotal,discount_amount,net_total,vat_total,total,rounding_amount,vat_breakdown,created_at,updated_at)
			VALUES ('inv_a',$1,'invoice','draft','cli_a',$3::date,$3::date,'CHF','en','none',0,0,0,0,0,0,0,'[]',$3,$3)`,
		`INSERT INTO invoice_xml_exports (invoice_id,format,serializer_version,object_key,sha256,size,filename,created_at)
			VALUES ('inv_a','xrechnung-ubl','1','workspaces/'||$1||'/archive.xml',repeat('1',64),8,'archive.xml',$3)`,
		`INSERT INTO einvoice_transmissions (id,workspace_id,invoice_id,channel,format,created_at,updated_at)
			VALUES ('etr_a',$1,'inv_a','ksef','ksef-fa3',$3,$3)`,
		`INSERT INTO dunning_notices (workspace_id,invoice_id,level,levels,sent_at,sent_on,open_amount,fee,
			interest,interest_rate,total,email) VALUES ($1,'inv_a',1,1,$3,$3::date,10,0,0,0,10,'mail@example.test')`,
		`INSERT INTO import_batches (id, workspace_id, user_id, kind, created_at) VALUES ('imp_a',$1,$2,'clients',$3)`,
		`INSERT INTO templates (id,workspace_id,name,signers,fields,created_at,updated_at)
			VALUES ('tpl_a',$1,'template','[]','[]',$3,$3)`,
		`INSERT INTO product_feedback (id,workspace_id,user_id,kind,description,page_path,created_at)
			VALUES ('fdb_a',$1,$2,'problem','feedback','/',$3)`,
		`INSERT INTO workspace_ai_consents (workspace_id,user_id,granted,at,version) VALUES ($1,$2,true,$3,'test')`,
		`INSERT INTO transmission_credentials(workspace_id,channel,sealed,updated_at) VALUES ($1,'ksef','\\x01',$3)`,
		`INSERT INTO stored_objects (workspace_id,object_key,size,created_at)
			VALUES ($1,'workspaces/'||$1||'/new.pdf',4,$3), ($1,'legacy/synthetic.pdf',8,$3)`,
		`INSERT INTO object_retention (workspace_id,object_key,status,requested_at,requested_until)
			VALUES ($1,'workspaces/'||$1||'/new.pdf','not_requested',$3,$3 + interval '10 years')`,
		`INSERT INTO object_versions (object_key,version_id,recorded_at)
			VALUES ('workspaces/'||$1||'/new.pdf','version-new',$3), ('legacy/synthetic.pdf','version-old',$3),
				('workspaces/'||$1||'other/other.pdf','other-version',$3)`,
		`INSERT INTO private_receipt_purges (object_key,workspace_id,migration_receipt,next_attempt_at)
		 VALUES ('workspaces/'||$1||'/pending.pdf',$1,decode(repeat('01',32),'hex'),$3),
		        ('legacy/pending-private-receipt.pdf',$1,decode(repeat('01',32),'hex'),$3)`,
		`INSERT INTO trial_claims (kind,digest,workspace_id,claimed_at) VALUES ('card','synthetic-card-digest',$1,$3)`,
		`INSERT INTO offer_audit (actor,action,target,after,reason)
			VALUES ($2,'offer.assign','helvetly-v1',jsonb_build_object('workspace_id',$1::text),'test')`,
		`INSERT INTO workspace_domains (id,workspace_id,hostname,cf_hostname_id,status,next_check_at,created_by,created_at,updated_at,status_since)
			VALUES ('wdo_a',$1,'private.example','cf_test_host','active',$3,$2,$3,$3,$3)`,
	} {
		// The fixture queries share one parameter list, including in statements that need only a subset.
		if _, err := e.raw.Exec(ctx, `WITH fixture AS (SELECT $1::text, $2::text, $3::timestamptz) `+query, ws, uid, now); err != nil {
			e.t.Fatalf("seed purge fixture: %v\n%s", err, query)
		}
	}
	if err := e.st.LogEvent(ctx, store.FinancialEvent{WorkspaceID: ws, Kind: "workspace.portal_domain_added", SubjectType: "workspace", SubjectID: ws, At: now}); err != nil {
		e.t.Fatal(err)
	}
}

func (e *env) assertPurgedRecords(ws, uid, home string) {
	e.t.Helper()
	ctx := e.t.Context()
	for _, table := range []string{"workspaces", "financial_events", "workspace_deletions", "workspace_domains",
		"import_batches", "templates", "product_feedback", "workspace_ai_consents", "transmission_credentials",
		"clients", "invoices", "dunning_notices", "einvoice_transmissions", "stored_objects", "object_retention", "trial_claims"} {
		field := "workspace_id"
		if table == "workspaces" {
			field = "id"
		}
		var left int
		if err := e.raw.QueryRow(ctx, `SELECT count(*) FROM `+table+` WHERE `+field+`=$1`, ws).Scan(&left); err != nil || left != 0 {
			e.t.Fatalf("left in %s after purge: %d %v", table, left, err)
		}
	}
	var otherObjects, account, claims, audit, xml int
	err := e.raw.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM object_versions WHERE version_id = 'other-version'),
		(SELECT count(*) FROM workspace_members WHERE user_id=$1 AND workspace_id=$2),
		(SELECT count(*) FROM trial_claims WHERE workspace_id='' AND digest='synthetic-card-digest'),
		(SELECT count(*) FROM offer_audit WHERE "after"->>'workspace_id'=$3),
		(SELECT count(*) FROM invoice_xml_exports WHERE invoice_id='inv_a')`, uid, home, ws).
		Scan(&otherObjects, &account, &claims, &audit, &xml)
	if err != nil || otherObjects != 1 || account != 1 || claims != 1 || audit != 0 || xml != 0 {
		e.t.Fatalf("other objects=%d member=%d trial digests=%d remaining audit rows=%d remaining XML=%d: %v", otherObjects, account, claims, audit, xml, err)
	}
	var targetObjects int
	if err := e.raw.QueryRow(ctx, `SELECT count(*) FROM object_versions WHERE version_id IN ('version-new','version-old')`).
		Scan(&targetObjects); err != nil || targetObjects != 0 {
		e.t.Fatalf("purged version registry rows: %d %v", targetObjects, err)
	}
}
