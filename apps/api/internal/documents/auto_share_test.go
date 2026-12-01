package documents

import (
	"context"
	"slices"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

// named uploads a new file called name into folder.
func (a *autoEnv) named(name, folder string) store.Document {
	return a.e.uploaded(a.b, name, pdf+auth.NewID("x"), "folder_id", folder)
}

// portal: the names of the files the client (or its participant) sees as shared in the portal.
func (a *autoEnv) portal(client, participant string) []string {
	return a.e.portalNames(a.b.workspace, client, participant)
}

func (a *autoEnv) backfill() {
	a.e.t.Helper()
	a.exec(`UPDATE documents SET record_tags_current = false WHERE workspace_id = $1`, a.b.workspace)
	if err := a.e.svc.BackfillAutoTags(context.Background()); err != nil {
		a.e.t.Fatal(err)
	}
}

// A client's contract is shared with its portal when it is filed into the client's Contracts folder; nothing else in
// the client's folders is, and a template is not.
func TestContractsAreSharedWithTheirClient(t *testing.T) {
	a := newAutoEnv(t)
	contracts := a.contractsFolder(a.acme, 2024)
	a.named("Vertrag Acme_June 2024.pdf", contracts)
	a.named("Vertrag Vorlage.pdf", contracts)
	a.named("Contract draft.pdf", contracts)
	statements := a.e.clientStatements(a.b, a.acme, 2024)
	statement := a.named("Kontoauszug Mai 24.pdf", statements)
	payment := a.named("Zahlung Acme Mai 24.pdf", statements)
	a.exec(`UPDATE documents SET filed_kind = 'payment-confirmation' WHERE id = $1`, payment.ID)
	a.exec(`UPDATE documents SET filed_kind = 'bank-statement' WHERE id = $1`, statement.ID)
	year := a.e.clientYear(a.b, a.acme, 2024)
	filedContract := a.named("Vertrag Acme 2023.pdf", year)
	a.exec(`UPDATE documents SET filed_kind = 'contract' WHERE id = $1`, filedContract.ID)
	plain := a.e.folder(a.b, "Verträge", nil)
	a.named("Vertrag Acme plain.pdf", plain.ID)
	a.backfill()
	want := []string{"Vertrag Acme_June 2024.pdf"}
	if got := a.portal(a.acme, ""); !slices.Equal(got, want) {
		t.Fatalf("Acme sees %v, want %v", got, want)
	}
	if got := a.portal(a.beta, ""); len(got) != 0 {
		t.Fatalf("Beta sees %v", got)
	}
	// An account statement holds other clients' and the business's own movements: never shared by itself.
	for _, d := range []store.Document{statement, payment} {
		if shares, err := a.e.st.DocumentShares(context.Background(), a.b.workspace, d.ID); err != nil || len(shares) != 0 {
			t.Fatalf("%s is shared: %+v %v", d.Name, shares, err)
		}
	}
}

// A share a person stops stays stopped through re-filing and the backfill; one the app made goes when the file leaves
// the folder, one a person made stays.
func TestContractShareFollowsTheFolder(t *testing.T) {
	a := newAutoEnv(t)
	contracts := a.contractsFolder(a.acme, 2024)
	stopped := a.named("Vertrag Stopped.pdf", contracts)
	moved := a.named("Vertrag Moved.pdf", contracts)
	manual := a.named("Vertrag Manual.pdf", a.e.clientYear(a.b, a.acme, 2024))
	a.e.do(a.b, "POST", "/api/v1/documents/"+manual.ID+"/shares", map[string]any{"client_id": a.acme}, 204, nil)
	a.e.do(a.b, "PATCH", "/api/v1/documents/"+manual.ID, map[string]any{"folder_id": contracts}, 200, nil)
	if got := a.portal(a.acme, ""); !slices.Equal(got, []string{"Vertrag Manual.pdf", "Vertrag Moved.pdf", "Vertrag Stopped.pdf"}) {
		t.Fatalf("Acme sees %v", got)
	}

	a.e.do(a.b, "DELETE", "/api/v1/documents/"+stopped.ID+"/shares?client_id="+a.acme, nil, 204, nil)
	a.e.do(a.b, "PATCH", "/api/v1/documents/"+stopped.ID, map[string]any{"name": "Vertrag Stopped 2024.pdf"}, 200, nil)
	a.backfill()
	a.backfill()
	if got := a.portal(a.acme, ""); !slices.Equal(got, []string{"Vertrag Manual.pdf", "Vertrag Moved.pdf"}) {
		t.Fatalf("after stopping a share Acme sees %v", got)
	}

	out := a.e.clientYear(a.b, a.acme, 2024)
	for _, d := range []store.Document{moved, manual} {
		a.e.do(a.b, "PATCH", "/api/v1/documents/"+d.ID, map[string]any{"folder_id": out}, 200, nil)
	}
	if got := a.portal(a.acme, ""); !slices.Equal(got, []string{"Vertrag Manual.pdf"}) {
		t.Fatalf("after moving out Acme sees %v", got)
	}

	// Into another client's Contracts: shared with that client.
	a.e.do(a.b, "PATCH", "/api/v1/documents/"+moved.ID, map[string]any{"folder_id": a.contractsFolder(a.beta, 2024)}, 200, nil)
	if got := a.portal(a.beta, ""); !slices.Equal(got, []string{"Vertrag Moved.pdf"}) {
		t.Fatalf("Beta sees %v", got)
	}
}

// A contract made from a quote reaches the portal only once emailed, and one the portal shows with its record (sent
// for signature) is not shared as well.
func TestRecordContractsAreNotShared(t *testing.T) {
	a := newAutoEnv(t)
	a.contract("2026/Q/020", "2026/C/020")
	signed := a.named("Vertrag Acme signiert.pdf", a.contractsFolder(a.acme, 2026))
	a.exec(`INSERT INTO signature_requests (id, workspace_id, document_id, title, signing_order, status,
			original_key, original_sha256, page_count, expires_at, created_at, updated_at)
		VALUES ('sig_share', $1, $2, 'Contract', 'parallel', 'pending', 'k', repeat('a', 64), 1, now(), now(), now())`,
		a.b.workspace, signed.ID)
	a.backfill()
	if got := a.portal(a.acme, ""); len(got) != 0 {
		t.Fatalf("Acme sees %v as shared files", got)
	}
}

// When a company's documents go to its participants, a contract naming one participant is shared with them, any other
// with the company.
func TestContractSharedWithItsParticipant(t *testing.T) {
	a := newAutoEnv(t)
	a.exec(`UPDATE clients SET is_company = true, documents_to = 'participants' WHERE id = $1`, a.acme)
	for _, p := range [][2]string{{"con_diana", "Diana Nyambura Njenga"}, {"con_pia", "Pia Muster"}} {
		a.exec(`INSERT INTO client_contacts (id, client_id, workspace_id, name, roles, created_at, updated_at)
			VALUES ($1, $2, $3, $4, '{participant}', now(), now())`, p[0], a.acme, a.b.workspace, p[1])
	}
	contracts := a.contractsFolder(a.acme, 2024)
	a.named("Vertrag Diana Nyambura Njenga_June 2024.pdf", contracts)
	a.named("Rahmenvertrag Acme.pdf", contracts)
	if got := a.portal(a.acme, "con_diana"); !slices.Equal(got, []string{"Vertrag Diana Nyambura Njenga_June 2024.pdf"}) {
		t.Fatalf("Diana sees %v", got)
	}
	if got := a.portal(a.acme, "con_pia"); len(got) != 0 {
		t.Fatalf("Pia sees %v", got)
	}
	if got := a.portal(a.acme, ""); !slices.Equal(got, []string{"Rahmenvertrag Acme.pdf"}) {
		t.Fatalf("the company sees %v", got)
	}
}

// The backfill shares the contracts from before once, never another workspace's.
func TestBackfillSharesContractsOnce(t *testing.T) {
	a := newAutoEnv(t)
	ctx := context.Background()
	other := a.e.workspace()
	foreign := a.e.client(other, "Foreign AG")
	mine := a.named("Vertrag Acme.pdf", a.contractsFolder(a.acme, 2024))
	var theirs string
	if err := a.e.st.Tx(ctx, func(q store.Q) error {
		var err error
		theirs, err = q.ContractsFolder(ctx, other.workspace, foreign, 2024, other.user, time.Now())
		return err
	}); err != nil {
		t.Fatal(err)
	}
	stopped := a.e.uploaded(other, "Vertrag Foreign.pdf", pdf+"foreign", "folder_id", theirs)
	a.e.do(other, "DELETE", "/api/v1/documents/"+stopped.ID+"/shares?client_id="+foreign, nil, 204, nil)
	// As 00129 finds Acme's: never shared.
	a.exec(`DELETE FROM document_shares WHERE document_id = $1`, mine.ID)
	a.exec(`UPDATE documents SET auto_shared_with = NULL WHERE id = $1`, mine.ID)
	for run := range 2 {
		a.backfill()
		var n int
		if err := a.e.raw.QueryRow(ctx, `SELECT count(*) FROM document_shares WHERE document_id = $1 AND client_id = $2 AND auto`,
			mine.ID, a.acme).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 1 {
			t.Fatalf("run %d: %d automatic shares", run, n)
		}
	}
	if got := a.e.portalNames(other.workspace, foreign, ""); len(got) != 0 {
		t.Fatalf("the other workspace's client sees %v", got)
	}
}
