package dataexport

import (
	"encoding/csv"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/employees"
	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/store"
)

func TestWorkspaceBusinessArchive(t *testing.T) {
	e := newEnv(t, fakeFiles{
		"k/doc_a": "%PDF contract", "k/quo_a": "%PDF quote", "k/quo_a_r1": "%PDF revision",
		"k/invoice": "%PDF invoice", "k/credit": "%PDF credit note", "k/original": "%PDF original",
	})
	ctx, now := t.Context(), time.Now()
	root, nested := "fld_root", "fld_nested"
	for _, err := range []error{
		e.st.CreateFolder(ctx, "ws_a", root, "Clients", nil, "usr_a", now),
		e.st.CreateFolder(ctx, "ws_a", nested, "Muster AG", &root, "usr_a", now),
		e.st.CreateFolder(ctx, "ws_a", "fld_empty", "Letters", &nested, "usr_a", now),
		e.st.CreateFolder(ctx, "ws_a", "fld_name_1", "2026: Archive", &nested, "usr_a", now),
		e.st.CreateFolder(ctx, "ws_a", "fld_name_2", "2026_ Archive", &nested, "usr_a", now),
		e.st.CreateFolder(ctx, "ws_b", "fld_b", "Private folder", nil, "usr_a", now),
		e.st.CreateDocument(ctx, "ws_a", "usr_a", store.Document{ID: "doc_original", FolderID: &nested, Name: "Original.pdf",
			ObjectKey: "k/original", Size: 13, ContentType: "application/pdf", CreatedAt: now}),
		e.st.CreateContact(ctx, "ws_a", "cli_a", "cc_a", map[string]any{"name": "Accounts team", "email": "billing@example.test"}, true, now),
	} {
		if err != nil {
			t.Fatal(err)
		}
	}
	_, err := e.raw.Exec(ctx, `INSERT INTO invoices (id, workspace_id, client_id, kind, status, number, credited_invoice_id,
		issue_date, due_date, currency, language, vat_mode, discount_percent, subtotal, discount_amount,
		net_total, vat_total, total, rounding_amount, vat_breakdown, origin, pdf_key, source_document_id, reference, created_at, updated_at)
		VALUES
		('inv_a', 'ws_a', 'cli_a', 'invoice', 'open', 'A/2026/1', NULL, '2026-03-01', '2026-03-31', 'CHF', 'en',
		 'none', 0, 12345, 0, 12345, 0, 12345, 0, '[]', 'helvetly', 'k/invoice', NULL, '=2+2', now(), now()),
		('crn_a', 'ws_a', 'cli_a', 'credit_note', 'open', 'C-2026-1', 'inv_a', '2026-03-01', '2026-03-31',
		 'CHF', 'en', 'none', 0, 2500, 0, 2500, 0, 2500, 0, '[]', 'helvetly', 'k/credit', NULL, NULL, now(), now()),
		('inv_imported', 'ws_a', 'cli_a', 'invoice', 'open', 'External-2', NULL, '2026-03-01', '2026-03-31',
		 'CHF', 'en', 'none', 0, 4567, 0, 4567, 0, 4567, 0, '[]', 'imported', NULL, 'doc_original', NULL, now(), now()),
		('inv_b', 'ws_b', 'cli_b', 'invoice', 'open', 'Foreign-1', NULL, '2026-03-01', '2026-03-31',
		 'CHF', 'en', 'none', 0, 100, 0, 100, 0, 100, 0, '[]', 'helvetly', NULL, NULL, NULL, now(), now())`)
	if err != nil {
		t.Fatal(err)
	}
	if err := e.st.CreatePayment(ctx, "inv_a", "usr_a", store.Payment{ID: "pay_a", Amount: 2500, PaidOn: "2026-03-04", Method: "bank_transfer", CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	w := e.get("/api/v1/workspace/export")
	if w.Code != http.StatusOK {
		t.Fatalf("export: %d %s", w.Code, w.Body)
	}
	files := zipEntries(t, w.Body.String())
	for name, want := range map[string]string{
		"files/documents/Clients/Muster AG/2026_ Archive/":            "",
		"files/documents/Clients/Muster AG/2026_ Archive (2)/":        "",
		"files/documents/Clients/Muster AG/doc_original-Original.pdf": "%PDF original",
		"files/documents/Clients/Muster AG/Letters/":                  "",
		"files/invoices/A_2026_1.pdf":                                 "%PDF invoice",
		"files/invoices/C-2026-1.pdf":                                 "%PDF credit note",
		"files/invoices/External-2.pdf":                               "%PDF original",
		"files/quotes/Q-2026-1.pdf":                                   "%PDF quote",
		"files/quotes/Q-2026-1-r1.pdf":                                "%PDF revision",
	} {
		got, ok := files[name]
		if !ok || got != want {
			t.Errorf("%s = %q, exists %t, want %q", name, got, ok, want)
		}
	}
	for name, want := range map[string][][]string{
		"csv/invoices.csv":     {{"inv_a", "A/2026/1", "123.45", "'=2+2"}, {"inv_imported", "External-2"}},
		"csv/credit-notes.csv": {{"crn_a", "C-2026-1", "inv_a", "25.00"}},
		"csv/quotes.csv":       {{"quo_a", "Q-2026-1"}},
	} {
		rows, err := csv.NewReader(strings.NewReader(files[name])).ReadAll()
		if err != nil || len(rows) != len(want)+1 {
			t.Errorf("%s rows %q, %v", name, rows, err)
			continue
		}
		for _, columns := range want {
			if !slices.ContainsFunc(rows[1:], func(row []string) bool {
				for _, col := range columns {
					if !slices.Contains(row, col) {
						return false
					}
				}
				return true
			}) {
				t.Errorf("%s has no row containing %v: %q", name, columns, rows)
			}
		}
	}
	for name, want := range map[string]string{
		"data/clients.json":          "Kunde A",
		"data/client_contacts.json":  "Accounts team",
		"data/invoice_payments.json": "pay_a",
		"data/document_folders.json": "Letters",
	} {
		if !strings.Contains(files[name], want) {
			t.Errorf("%s missing %q: %s", name, want, files[name])
		}
	}
	for _, name := range []string{"data/portal_sessions.json", "data/invitations.json", "data/ai_calls.json", "data/workspace_billing.json"} {
		if _, ok := files[name]; ok {
			t.Errorf("business ZIP includes operational file %s", name)
		}
	}
	for name, body := range files {
		if strings.Contains(name+body, "Foreign-1") || strings.Contains(name+body, "Private folder") {
			t.Errorf("another workspace's record in %s", name)
		}
	}
}

func TestWorkspaceBusinessArchiveExpensesTimeAndEmployees(t *testing.T) {
	e := newEnv(t, fakeFiles{"k/receipt": "%PDF receipt", "k/employee": "%PDF HR private"})
	ctx, now := t.Context(), time.Now()
	supplier := "Supplies AG"
	employee := "emp_a"
	e.svc.SetHR(employees.New(e.st, nil, nil, []byte("synthetic-test-key"), slog.New(slog.NewTextHandler(io.Discard, nil))))
	engagement := store.Engagement{ID: "eng_a", ClientID: "cli_a", Title: "Consulting project", Quantity: 30000,
		Billing: "advance", PriceBasis: "net", UnitPrice: 10000, Currency: "CHF", VATCategory: "Z",
		StartDate: "2026-03-01", Recurrence: "monthly", Interval: 1}
	for _, err := range []error{
		e.st.CreateProduct(ctx, "ws_a", store.Product{ID: "prd_a", Type: "product", Name: "Workbook", Currency: "CHF",
			PriceBasis: "net", VATCategory: "Z", CreatedAt: now, UpdatedAt: now}),
		e.st.CreateProduct(ctx, "ws_a", store.Product{ID: "svc_a", Type: "service", Name: "Consultation", Currency: "CHF",
			PriceBasis: "net", VATCategory: "Z", CreatedAt: now, UpdatedAt: now}),
		e.st.CreateExpense(ctx, "ws_a", &store.Expense{ID: "exp_a", SupplierName: &supplier, Source: "manual", Status: "draft",
			SupplierCountry: "CH", Currency: "CHF", AmountMode: "gross", EntryMode: "single", InputTax: "none",
			DeductiblePercent: 10000, ExchangeRate: 1_000_000, Base: store.ExpenseBase{Currency: "CHF"}, PaymentStatus: "unpaid",
			CreatedBy: &store.Person{ID: "usr_a"}}, now),
		e.st.CreateEngagement(ctx, "ws_a", &engagement, now),
		e.st.PutInvoiceSettings(ctx, "ws_a", map[string]any{"prefix": "Example settings"}, now),
		e.st.CreateEmployee(ctx, "ws_a", "usr_a", store.Employee{ID: employee, FirstName: "Paula", LastName: "Example",
			EmploymentType: "permanent", EmploymentStart: "2026-01-01", EmployingEntity: "Muster AG", EmployerCountry: "CH",
			WorkCountry: "CH", CreatedAt: now}),
		e.st.CreateDocument(ctx, "ws_a", "usr_a", store.Document{ID: "doc_employee", EmployeeID: &employee, HRPrivate: true,
			Name: "Employment.pdf", ObjectKey: "k/employee", Size: 15, ContentType: "application/pdf", SHA256: new(strings.Repeat("a", 64)), CreatedAt: now}),
		e.st.CreatePayrollEntry(ctx, "ws_a", "usr_a", store.PayrollEntry{ID: "payroll_a", EmployeeID: employee,
			EmployingEntity: "Muster AG", PeriodStart: "2026-03-01", PeriodEnd: "2026-03-31", Currency: "CHF",
			Gross: new(invoicecalc.Money(100000)), Source: "manual", CreatedAt: now}),
	} {
		if err != nil {
			t.Fatal(err)
		}
	}
	if _, err := e.st.InsertPeriod(ctx, store.EngagementPeriod{ID: "ep_a", EngagementID: engagement.ID, Index: 1,
		StartsOn: "2026-03-01", EndsOn: "2026-03-31", Quantity: 30000, UnitPrice: 10000, OverageUnitPrice: 10000}); err != nil {
		t.Fatal(err)
	}
	if err := e.st.CreateEntry(ctx, engagement.ID, store.EngagementEntry{ID: "entry_a", PeriodID: "ep_a", Date: "2026-03-04", Quantity: 1500}, now); err != nil {
		t.Fatal(err)
	}
	grant := make([]byte, 6432)
	grant[0] = 2
	if err := e.st.SetDocumentMemberGrant(ctx, "doc_employee", "usr_a", grant); err != nil {
		t.Fatal(err)
	}
	if _, err := e.raw.Exec(ctx, `INSERT INTO expense_receipts (id, expense_id, workspace_id, object_key, name, size, content_type, created_at)
		VALUES ('rcp_a', 'exp_a', 'ws_a', 'k/receipt', 'Receipt.pdf', 12, 'application/pdf', now())`); err != nil {
		t.Fatal(err)
	}
	w := e.get("/api/v1/workspace/export")
	if w.Code != http.StatusOK {
		t.Fatalf("export: %d %s", w.Code, w.Body)
	}
	files := zipEntries(t, w.Body.String())
	if strings.Contains(files["data/private_document_member_grants.json"], "doc_employee") {
		t.Fatal("an HR grant appeared in the general workspace export")
	}
	for name, wants := range map[string][]string{
		"data/products.json":                                 {"Workbook", "Consultation"},
		"data/expenses.json":                                 {"Supplies AG", `"kind": "business"`, `"deduction_category": null`},
		"data/expense_receipts.json":                         {"rcp_a"},
		"data/engagements.json":                              {"Consulting project"},
		"data/engagement_entries.json":                       {"entry_a"},
		"data/invoice_settings.json":                         {"Example settings"},
		"employees/data/private_document_member_grants.json": {"doc_employee", "usr_a"},
		"employees/data/employees.json":                      {"Paula"},
		"employees/data/payroll_entries.json":                {"payroll_a", "100000"},
		"files/receipts/rcp_a-Receipt.pdf":                   {"%PDF receipt"},
		"employees/files/emp_a/doc_employee-Employment.pdf":  {"%PDF HR private"},
	} {
		for _, want := range wants {
			if !strings.Contains(files[name], want) {
				t.Errorf("%s missing %q: %s", name, want, files[name])
			}
		}
	}
	for name, body := range files {
		if !strings.HasPrefix(name, "employees/") && (strings.Contains(name+body, "doc_employee") || strings.Contains(body, "%PDF HR private")) {
			t.Errorf("private employee file in %s", name)
		}
	}
	e.sess.Role = "admin"
	if w := e.get("/api/v1/workspace/export"); w.Code != http.StatusForbidden {
		t.Fatalf("admin export: %d", w.Code)
	}
}
