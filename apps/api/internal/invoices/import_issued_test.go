package invoices

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

// importSession: a session of the browser's workspace for calling the import functions directly, with a document
// holding the uploaded original.
func (e *env) importSession(b *browser) (store.Session, string) {
	e.t.Helper()
	ctx, now := context.Background(), time.Now()
	u := store.User{ID: auth.NewID("usr"), Email: auth.NewID("u") + "@example.com", Name: "Importer"}
	if err := e.st.CreateUser(ctx, u, now); err != nil {
		e.t.Fatal(err)
	}
	doc := store.Document{ID: auth.NewID("doc"), Name: "Rechnung ALT-7 (alt).pdf", Size: 9, ContentType: "application/pdf",
		ObjectKey: "workspaces/" + b.workspace + "/documents/original.pdf"}
	if err := e.st.CreateDocument(ctx, b.workspace, u.ID, doc); err != nil {
		e.t.Fatal(err)
	}
	e.files.objects[doc.ObjectKey] = []byte("%PDF-orig")
	return store.Session{User: u, Workspace: store.Workspace{ID: b.workspace, Timezone: "Europe/Zurich"}, Role: "owner"}, doc.ID
}

func importData(t *testing.T, extra map[string]any) map[string]json.RawMessage {
	t.Helper()
	body := map[string]any{"number": "ALT-7", "issue_date": "2025-10-01", "due_date": "2025-10-31", "currency": "CHF",
		"issued_elsewhere": true, "lines": []any{map[string]any{"description": "Beratung", "quantity": "8", "unit_price": "125.00",
			"vat_category": "S", "vat_rate": "8.1"}}}
	for k, v := range extra {
		if v == nil {
			delete(body, k)
		} else {
			body[k] = v
		}
	}
	out := map[string]json.RawMessage{}
	for k, v := range body {
		out[k], _ = json.Marshal(v)
	}
	return out
}

func importOnce(e *env, sess store.Session, clientID string, data map[string]json.RawMessage, documentID *string) (string, error) {
	var id string
	err := e.st.Tx(context.Background(), func(q store.Q) error {
		var err error
		id, err = CreateImport(context.Background(), q, sess, clientID, data, documentID)
		return err
	})
	return id, err
}

func errCode(err error) string {
	_, code, _, _ := auth.Describe(err)
	return code
}

func TestImportIssuedElsewherePaymentDates(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	sess, docID := e.importSession(b)
	ctx := context.Background()
	inst := func(amount, due string, paid bool, on any) map[string]any {
		return map[string]any{"amount": amount, "due_date": due, "paid": paid, "paid_on": on}
	}
	tests := []struct {
		name  string
		extra map[string]any
		want  []string // amount@paid_on per payment, oldest first
	}{
		{"payment uses its own date", map[string]any{"number": "D-1", "paid_amount": "1081.00", "paid_on": "2025-10-31"}, []string{"1081.00@2025-10-31"}},
		{"past due without evidence stays open", map[string]any{"number": "D-7"}, []string{}},
		{"stated unpaid (0): stays open", map[string]any{"number": "D-8", "paid_amount": "0"}, []string{}},
		{"payment without an invoice due date", map[string]any{"number": "D-2", "due_date": nil, "paid_amount": "100.00", "paid_on": "2025-10-01"}, []string{"100.00@2025-10-01"}},
		{"paid instalments use their recorded payment dates", map[string]any{"number": "D-3", "instalments": []any{
			inst("400.00", "2025-10-05", true, "2025-10-03"), inst("400.00", "2025-11-05", true, "2025-11-01"), inst("281.00", "2025-12-05", false, nil)}},
			[]string{"400.00@2025-10-03", "400.00@2025-11-01"}},
		{"unpaid instalments stay open regardless of due date", map[string]any{"number": "D-6", "instalments": []any{
			inst("400.00", "2025-10-05", false, nil), inst("681.00", "2099-01-31", false, nil)}},
			[]string{}},
		{"instalments making up paid_amount", map[string]any{"number": "D-4", "paid_amount": "800.00", "paid_on": "2025-11-05", "instalments": []any{
			inst("400.00", "2025-10-05", true, "2025-10-05"), inst("400.00", "2025-11-05", true, "2025-11-05")}}, []string{"400.00@2025-10-05", "400.00@2025-11-05"}},
		{"paid_amount differing from the instalments", map[string]any{"number": "D-5", "paid_amount": "1081.00", "paid_on": "2025-11-20", "instalments": []any{
			inst("400.00", "2025-10-05", true, "2025-10-05")}}, []string{"1081.00@2025-11-20"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			id, err := importOnce(e, sess, clientID, importData(t, tt.extra), &docID)
			if err != nil {
				t.Fatal(err)
			}
			payments, err := e.st.Payments(ctx, id)
			if err != nil {
				t.Fatal(err)
			}
			got := []string{}
			for _, p := range payments {
				got = append(got, p.Amount.String()+"@"+p.PaidOn)
			}
			slices.Sort(got)
			if !slices.Equal(got, tt.want) {
				t.Fatalf("payments %v, want %v", got, tt.want)
			}
		})
	}
}

func TestImportIssuedElsewhereBuyerPostcode(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	sess, docID := e.importSession(b)
	ctx := context.Background()
	client, err := e.st.Client(ctx, b.workspace, clientID)
	if err != nil {
		t.Fatal(err)
	}
	for i, tt := range []struct {
		city, documentCity, documentName, documentZip, want string
	}{
		{"Zürich", "Zürich", client.Name, "8004", "8004"},
		{"Zürich", "Winterthur", client.Name, "8400", ""},
		{"Zürich", "Zürich", "Someone else", "8004", ""},
		{"Zug", "", "", "", "6300"},
	} {
		if _, err := e.st.UpdateClient(ctx, b.workspace, clientID, map[string]any{
			"street": "Bahnhofstrasse", "street_number": "1", "city": tt.city, "country": "CH", "zip": nil,
		}, time.Now()); err != nil {
			t.Fatal(err)
		}
		data := importData(t, map[string]any{
			"number": fmt.Sprintf("ZIP-%d", i), "client_name": tt.documentName, "client_zip": tt.documentZip,
			"client_street": "Bahnhofstrasse", "client_street_number": "1", "client_city": tt.documentCity, "client_country": "CH",
		})
		id, err := importOnce(e, sess, clientID, data, &docID)
		if err != nil {
			t.Fatal(err)
		}
		stored, err := e.st.Invoice(ctx, b.workspace, id, "2026-01-01", false)
		if err != nil || stored.Buyer == nil || stored.Buyer.Zip != tt.want {
			t.Fatalf("buyer snapshot %v, want ZIP %q (%v)", stored.Buyer, tt.want, err)
		}
	}
}

// Instalments that make up the total with their due dates become the invoice's own schedule; paid ones, and the ones
// already past due (imported invoices are history), also become payments on their dates.
func TestImportIssuedElsewhereSchedule(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	sess, docID := e.importSession(b)
	inst := func(amount string, due any, paid bool) map[string]any {
		row := map[string]any{"amount": amount, "due_date": due, "paid": paid}
		if paid {
			row["paid_on"] = due
		}
		return row
	}
	tests := []struct {
		name         string
		instalments  []any
		want         []string // amount@due_date per instalment; nil: no schedule
		wantInterval string
		wantPayments int
	}{
		{"adds up: a schedule", []any{inst("540.50", "2025-10-31", true), inst("540.50", "2025-11-30", false)},
			[]string{"540.50@2025-10-31", "540.50@2025-11-30"}, "monthly", 1},
		{"quarterly, all past due", []any{inst("400.00", "2025-10-31", false), inst("400.00", "2026-01-31", false), inst("281.00", "2026-04-30", false)},
			[]string{"400.00@2025-10-31", "400.00@2026-01-31", "281.00@2026-04-30"}, "quarterly", 0},
		{"short of the total", []any{inst("400.00", "2025-10-31", true), inst("400.00", "2025-11-30", false)}, nil, "", 1},
		{"a row without a due date", []any{inst("540.50", "2025-10-31", false), inst("540.50", nil, false)}, nil, "", 0},
		{"dates out of order", []any{inst("581.00", "2025-11-30", false), inst("500.00", "2025-10-31", false)},
			[]string{"500.00@2025-10-31", "581.00@2025-11-30"}, "monthly", 0},
		{"one row", []any{inst("1081.00", "2025-10-31", false)}, nil, "", 0},
	}
	for i, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			data := importData(t, map[string]any{"number": fmt.Sprintf("S-%d", i), "instalments": tt.instalments})
			id, err := importOnce(e, sess, clientID, data, &docID)
			if err != nil {
				t.Fatal(err)
			}
			inv, err := e.st.Invoice(context.Background(), b.workspace, id, "2026-01-01", false)
			if err != nil {
				t.Fatal(err)
			}
			var got []string
			if inv.Instalments != nil {
				for _, it := range inv.Instalments.Items {
					got = append(got, it.Amount.String()+"@"+it.DueDate)
				}
				if inv.Instalments.Interval != tt.wantInterval || inv.DueDate != inv.Instalments.Items[len(got)-1].DueDate {
					t.Fatalf("interval %q due %s", inv.Instalments.Interval, inv.DueDate)
				}
			}
			if !slices.Equal(got, tt.want) {
				t.Fatalf("schedule %v, want %v", got, tt.want)
			}
			if payments, err := e.st.Payments(context.Background(), id); err != nil || len(payments) != tt.wantPayments {
				t.Fatalf("payments %d %v, want %d", len(payments), err, tt.wantPayments)
			}
		})
	}
}

func TestImportDetectedScheduleRequiresReview(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	sess, docID := e.importSession(b)
	for _, rows := range []any{
		nil,
		[]any{map[string]any{"amount": "700.00", "due_date": "2099-01-31"}},
		[]any{
			map[string]any{"amount": "500.00", "due_date": "2099-01-31"},
			map[string]any{"amount": "581.00", "due_date": nil},
		},
		[]any{
			map[string]any{"amount": "500.00", "due_date": "2099-01-31"},
			map[string]any{"amount": "580.99", "due_date": "2099-02-28"},
		},
	} {
		data := importData(t, map[string]any{"has_instalment_schedule": true, "instalments": rows})
		_, issues, err := CheckImport(context.Background(), e.st.Q, b.workspace, e.today(), clientID, data)
		if err != nil || issues["instalments"] == "" {
			t.Fatalf("rows %+v: issues %v, err %v", rows, issues, err)
		}
		if _, err := importOnce(e, sess, clientID, data, &docID); errCode(err) != "validation_failed" {
			t.Fatalf("rows %+v imported without a schedule: %v", rows, err)
		}
	}
}

func TestImportRoundedEqualSchedule(t *testing.T) {
	rows := json.RawMessage(`[
		{"amount":"333.33","due_date":"2099-06-30"},
		{"amount":"333.33","due_date":"2099-01-31"},
		{"amount":"333.33","due_date":"2099-02-28"},
		{"amount":"333.33","due_date":"2099-03-31"},
		{"amount":"333.33","due_date":"2099-04-30"},
		{"amount":"333.33","due_date":"2099-05-31"}
	]`)
	schedule := importedSchedule(rows, store.Invoice{Kind: "invoice", Total: 200000})
	if schedule == nil || len(schedule.Items) != 6 {
		t.Fatalf("schedule %+v", schedule)
	}
	for i, item := range schedule.Items[:5] {
		if item.Seq != i+1 || item.Amount != 33333 {
			t.Fatalf("instalment %d: %+v", i+1, item)
		}
	}
	if last := schedule.Items[5]; last.DueDate != "2099-06-30" || last.Amount != 33335 {
		t.Fatalf("last instalment %+v", last)
	}
}

func TestImportDraftKeepsSchedule(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	sess, _ := e.importSession(b)
	data := importData(t, map[string]any{
		"issued_elsewhere":        false,
		"has_instalment_schedule": true,
		"instalments": []any{
			map[string]any{"amount": "500.00", "due_date": "2099-01-31"},
			map[string]any{"amount": "581.00", "due_date": "2099-02-28"},
		},
	})
	id, err := importOnce(e, sess, clientID, data, nil)
	if err != nil {
		t.Fatal(err)
	}
	inv, err := e.st.Invoice(context.Background(), b.workspace, id, e.today(), false)
	if err != nil || inv.Status != "draft" || inv.DueDate != "2099-02-28" ||
		inv.Instalments == nil || len(inv.Instalments.Items) != 2 || inv.AmountPaid != 0 {
		t.Fatalf("imported draft: status %s, due %s, schedule %+v, paid %s (%v)",
			inv.Status, inv.DueDate, inv.Instalments, inv.AmountPaid, err)
	}
}

// On a plan without instalments the schedule is left out and the import goes through as before.
func TestImportIssuedElsewhereScheduleWithoutFeature(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	sess, docID := e.importSession(b)
	e.st.SetFeatureGate(func(_ context.Context, _ store.Q, _, feature string) error {
		if feature == store.FeatureInvoiceInstalments {
			return store.ErrFeatureDenied
		}
		return nil
	})
	data := importData(t, map[string]any{"instalments": []any{
		map[string]any{"amount": "540.50", "due_date": "2025-10-31", "paid": true, "paid_on": "2025-10-28"},
		map[string]any{"amount": "540.50", "due_date": "2025-11-30", "paid": false}}})
	id, err := importOnce(e, sess, clientID, data, &docID)
	if err != nil {
		t.Fatal(err)
	}
	inv, err := e.st.Invoice(context.Background(), b.workspace, id, "2026-01-01", false)
	// The plan omits the schedule but still records the documented payment.
	if err != nil || inv.Instalments != nil || inv.AmountPaid != 54050 {
		t.Fatalf("schedule %+v paid %v %v", inv.Instalments, inv.AmountPaid, err)
	}
}

// The audit log tells what an import wrote: the invoice and its payments carry the origin, and a payment the import
// wrote before payments carried it is told apart by the instant it shares with the imported invoice.
func TestImportedEventsOrigin(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	sess, docID := e.importSession(b)
	ctx := context.Background()
	id, err := importOnce(e, sess, clientID, importData(t, map[string]any{"paid_amount": "500.00", "paid_on": "2025-10-15"}), &docID)
	if err != nil {
		t.Fatal(err)
	}
	e.do(b, "POST", "/api/v1/invoices/"+id+"/mark-paid", map[string]any{"paid_on": "2025-11-01"}, http.StatusOK, nil)
	events, err := e.st.Events(ctx, b.workspace, 0, 100)
	if err != nil {
		t.Fatal(err)
	}
	if err := e.st.LogEvent(ctx, store.FinancialEvent{WorkspaceID: b.workspace, Kind: "payment.added", SubjectType: "invoice",
		SubjectID: id, ActorID: &sess.User.ID, At: events[0].At, Payload: []byte(`{"amount": "1.00"}`)}); err != nil {
		t.Fatal(err)
	}
	entries, err := e.st.AuditEntries(ctx, b.workspace, store.AuditFilter{}, 10)
	if err != nil {
		t.Fatal(err)
	}
	origins := []string{}
	for _, a := range entries {
		origins = append(origins, a.Kind+"="+deref(a.Origin))
	}
	if !slices.Equal(origins, []string{"invoice.issued=imported", "payment.added=imported", "payment.added=", "payment.added=imported"}) {
		t.Fatalf("origins %v", origins)
	}
	imported, err := e.st.AuditEntries(ctx, b.workspace, store.AuditFilter{Origin: "imported"}, 10)
	if err != nil || len(imported) != 3 {
		t.Fatalf("imported filter: %d %v", len(imported), err)
	}
}

func TestImportIssuedElsewhere(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	sess, docID := e.importSession(b)
	ctx := context.Background()

	id, err := importOnce(e, sess, clientID, importData(t, map[string]any{"paid_amount": "500.00", "paid_on": "2025-10-15"}), &docID)
	if err != nil {
		t.Fatal(err)
	}
	inv := e.invoice(b, "GET", "/api/v1/invoices/"+id, nil, http.StatusOK)
	if inv.Status != "open" || deref(inv.Number) != "ALT-7" || inv.AmountPaid != "500.00" || inv.AmountDue != "581.00" {
		t.Fatalf("imported: status %s number %v paid %s due %s", inv.Status, inv.Number, inv.AmountPaid, inv.AmountDue)
	}
	stored, err := e.st.Invoice(ctx, b.workspace, id, "2026-01-01", false)
	if err != nil {
		t.Fatal(err)
	}
	if !stored.IssuedElsewhere() || deref(stored.SourceDocumentID) != docID || stored.PDFKey != nil || stored.Payment.Reference != nil {
		t.Fatalf("origin %s document %v pdf %v reference %v", stored.Origin, stored.SourceDocumentID, stored.PDFKey, stored.Payment.Reference)
	}
	if seq, err := e.st.PeekInvoiceSeq(ctx, b.workspace, "invoice", 2025); err != nil || seq != 1 {
		t.Fatalf("the Helvetly series moved: next %d %v", seq, err)
	}
	events, err := e.st.Events(ctx, b.workspace, 0, 100)
	if err != nil {
		t.Fatal(err)
	}
	kinds := []string{}
	for _, ev := range events {
		kinds = append(kinds, ev.Kind)
	}
	if !slices.Equal(kinds, []string{"invoice.issued", "payment.added"}) {
		t.Fatalf("events %v", kinds)
	}
	if trashed, err := e.st.TrashDocument(ctx, b.workspace, docID, sess.User.ID, "2026-01-01", time.Now()); err != nil || trashed {
		t.Fatalf("the original could be trashed: %v %v", trashed, err)
	}

	// The download is the original as uploaded; sending and a Helvetly PDF are refused.
	res, body := e.send(b, "GET", "/api/v1/invoices/"+id+"/pdf?download=1", nil)
	if res.StatusCode != http.StatusOK || string(body) != "%PDF-orig" || res.Header.Get("Content-Type") != "application/pdf" ||
		res.Header.Get("Content-Disposition") != `attachment; filename="Rechnung ALT-7 (alt).pdf"` {
		t.Fatalf("pdf: %d %q %v", res.StatusCode, body, res.Header)
	}
	e.fails(b, "POST", "/api/v1/invoices/"+id+"/send", map[string]any{"to": []string{"ap@kunde.ch"}}, http.StatusConflict, "issued_elsewhere")
	// It is an ordinary receivable otherwise: the rest can be paid in Helvetly.
	e.do(b, "POST", "/api/v1/invoices/"+id+"/mark-paid", map[string]any{"paid_on": "2025-11-01"}, http.StatusOK, nil)
	tests := []struct {
		name     string
		extra    map[string]any
		doc      *string
		close    string
		wantCode string
	}{
		{"number already used", map[string]any{}, &docID, "", "number_taken"},
		{"read from a ZIP entry, no original", map[string]any{"number": "ALT-8"}, nil, "", "validation_failed"},
		{"issue date in a closed month", map[string]any{"number": "ALT-9", "issue_date": "2025-09-15", "due_date": "2025-09-30"}, &docID, "2025-09", "period_closed"},
		{"payment in a closed month", map[string]any{"number": "ALT-10", "paid_amount": "10.00", "paid_on": "2025-09-20"}, &docID, "2025-09", "period_closed"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if tt.close != "" {
				if _, err := e.st.ClosePeriod(ctx, b.workspace, tt.close, nil, time.Now()); err != nil {
					t.Fatal(err)
				}
			}
			if _, err := importOnce(e, sess, clientID, importData(t, tt.extra), tt.doc); errCode(err) != tt.wantCode {
				t.Fatalf("got %v, want %s", err, tt.wantCode)
			}
		})
	}
	if events, _ := e.st.Events(ctx, b.workspace, 0, 100); len(events) != 3 {
		t.Fatalf("a refused import logged events: %d", len(events))
	}
	// Recording that it went out (or that it won't) elsewhere is allowed, and taking that back.
	for _, body := range []map[string]any{
		{"email": false, "skipped": true}, {"email": false, "skipped": false},
		{"email": false}, {"email": false, "sent": false},
	} {
		e.do(b, "POST", "/api/v1/invoices/"+id+"/send", body, http.StatusOK, nil)
	}
}

func TestOverwriteImport(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	sess, docID := e.importSession(b)
	ctx := context.Background()
	overwrite := func(id string, data map[string]json.RawMessage) error {
		return e.st.Tx(ctx, func(q store.Q) error {
			_, err := OverwriteImport(ctx, q, sess, id, clientID, data, &docID)
			return err
		})
	}
	conflict := func(data map[string]json.RawMessage) *store.ImportConflict {
		t.Helper()
		c, err := NumberConflict(ctx, e.st.Q, b.workspace, data)
		if err != nil {
			t.Fatal(err)
		}
		return c
	}

	// Stated unpaid (0): an invoice past due is otherwise imported as paid, and a paid one cannot be replaced.
	id, err := importOnce(e, sess, clientID, importData(t, map[string]any{"paid_amount": "0"}), &docID)
	if err != nil {
		t.Fatal(err)
	}
	if c := conflict(importData(t, map[string]any{"issued_elsewhere": false})); c != nil {
		t.Fatalf("a draft import never conflicts: %+v", c)
	}
	newer := importData(t, map[string]any{"issue_date": "2025-10-02", "paid_amount": "0", "lines": []any{map[string]any{"description": "Workshop",
		"quantity": "1", "unit_price": "200.00", "vat_category": "S", "vat_rate": "8.1"}}})
	if c := conflict(newer); c == nil || c.ID != id || !c.CanOverwrite || c.Why != nil || c.Reason != "number already used" {
		t.Fatalf("untouched import: %+v", c)
	}
	if err := overwrite(id, newer); err != nil {
		t.Fatal(err)
	}
	inv, err := e.st.Invoice(ctx, b.workspace, id, "2026-01-01", false)
	if err != nil {
		t.Fatal(err)
	}
	if inv.Status != "open" || deref(inv.Number) != "ALT-7" || inv.Total != 21620 || inv.IssueDate != "2025-10-02" || len(inv.Lines) != 1 {
		t.Fatalf("overwritten: %s %v %d %s %d", inv.Status, inv.Number, inv.Total, inv.IssueDate, len(inv.Lines))
	}
	if events, _ := e.st.Events(ctx, b.workspace, 0, 100); events[len(events)-1].Kind != "invoice.import_overwritten" {
		t.Fatalf("not logged: %+v", events[len(events)-1])
	}

	helvetly := e.issued(b, clientID, nil)
	paid, err := importOnce(e, sess, clientID, importData(t, map[string]any{"number": "ALT-PAID", "paid_amount": "1.00", "paid_on": "2025-10-05"}), &docID)
	if err != nil {
		t.Fatal(err)
	}
	reminded, err := importOnce(e, sess, clientID, importData(t, map[string]any{"paid_amount": "0", "number": "ALT-DUN"}), &docID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.LogDunningNotice(ctx, b.workspace, store.DunningNotice{InvoiceID: reminded, Level: 1, Levels: 1,
		SentAt: time.Now(), SentOn: "2025-11-15", Open: 1, Total: 1, Email: "a@b.ch"}, nil); err != nil {
		t.Fatal(err)
	}
	credited, err := importOnce(e, sess, clientID, importData(t, map[string]any{"paid_amount": "0", "number": "ALT-CN"}), &docID)
	if err != nil {
		t.Fatal(err)
	}
	e.invoice(b, "POST", "/api/v1/invoices/"+credited+"/credit-note", map[string]any{}, http.StatusCreated)
	closed, err := importOnce(e, sess, clientID, importData(t, map[string]any{"paid_amount": "0", "number": "ALT-OLD", "issue_date": "2025-08-01",
		"due_date": "2025-08-31"}), &docID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.ClosePeriod(ctx, b.workspace, "2025-08", nil, time.Now()); err != nil {
		t.Fatal(err)
	}
	refused := []struct {
		name, id, number, why string
	}{
		{"issued in Helvetly", helvetly.ID, deref(helvetly.Number), "It was issued in Helvetly and cannot be changed. Skip this row; to correct that invoice, issue a credit note."},
		{"with a payment", paid, "ALT-PAID", "It already has payments recorded."},
		{"with a dunning letter", reminded, "ALT-DUN", "A payment reminder was already sent for it."},
		{"with a credit note", credited, "ALT-CN", "It already has a credit note or correction."},
		{"in a closed month", closed, "ALT-OLD", "Its month is closed in the books."},
	}
	for _, tt := range refused {
		t.Run(tt.name, func(t *testing.T) {
			data := importData(t, map[string]any{"number": tt.number})
			c := conflict(data)
			if c == nil || c.ID != tt.id || c.CanOverwrite || c.Why == nil || *c.Why != tt.why {
				t.Fatalf("conflict %+v", c)
			}
			if err := overwrite(tt.id, data); errCode(err) != "cannot_overwrite" {
				t.Fatalf("overwrite: %v", err)
			}
		})
	}
	if err := overwrite(id, importData(t, map[string]any{"number": "ALT-OTHER"})); errCode(err) != "invalid_state" {
		t.Fatalf("overwrite with another number: %v", err)
	}
}

// An invoice issued elsewhere keeps the contract number it states (BT-12).
func TestImportIssuedElsewhereKeepsContractReference(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	sess, docID := e.importSession(b)
	id, err := importOnce(e, sess, clientID, importData(t, map[string]any{"number": "C-1", "contract_reference": "C23-25-CP2302"}), &docID)
	if err != nil {
		t.Fatal(err)
	}
	inv, err := e.st.Invoice(context.Background(), b.workspace, id, "2026-01-01", false)
	if err != nil {
		t.Fatal(err)
	}
	if inv.Status == "draft" || inv.ContractReference == nil || *inv.ContractReference != "C23-25-CP2302" {
		t.Fatalf("status %s, contract %v", inv.Status, inv.ContractReference)
	}
}
