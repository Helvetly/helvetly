package ledger

import (
	"bytes"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"helvetly.com/api/internal/store"
)

func TestNECThreshold(t *testing.T) {
	for _, c := range []struct {
		year int
		want store.Money
	}{{2024, 60000}, {2025, 60000}, {2026, 200000}, {2027, 200000}} {
		if got := NECThreshold(c.year); got != c.want {
			t.Errorf("%d: %v, want %v", c.year, got, c.want)
		}
	}
}

func TestFlag1099(t *testing.T) {
	list := []store.Payee{{Name: "A", Total: 200000}, {Name: "B", Total: 199999}, {Name: "C", Total: 60000}}
	for _, c := range []struct {
		year int
		want []bool
	}{{2025, []bool{true, true, true}}, {2026, []bool{true, false, false}}} {
		for i, p := range Flag1099(c.year, list) {
			if p.Reportable != c.want[i] {
				t.Errorf("%d %s: reportable %v", c.year, p.Name, p.Reportable)
			}
		}
	}
}

func TestQBOInvoicesCSV(t *testing.T) {
	var b bytes.Buffer
	err := WriteQBOInvoices(&b, []store.QBOInvoiceLine{{Number: "2026-001", Customer: "=Acme", IssueDate: "2026-03-02",
		DueDate: "2026-04-01", Currency: "USD", Description: "Design", Amount: 100000, Tax: 7250, Total: 107250}})
	want := "InvoiceNo,Customer,InvoiceDate,DueDate,ItemDescription,ItemAmount,ItemTaxAmount,InvoiceTotal,Currency\n" +
		"2026-001,'=Acme,03/02/2026,04/01/2026,Design,1000.00,72.50,1072.50,USD\n"
	if err != nil || b.String() != want {
		t.Errorf("%v\n%s", err, b.String())
	}
}

func TestQBOBillsCSV(t *testing.T) {
	var b bytes.Buffer
	err := WriteQBOBills(&b, []store.QBOBill{{Number: 7, Vendor: "Paper Co", Date: "2026-01-05", DueDate: "2026-02-04",
		Account: "Office supplies", Description: "Toner", Currency: "USD", Total: 4999}})
	want := "Bill No,Vendor,Bill Date,Due Date,Account,Line Description,Line Amount,Currency\n" +
		"7,Paper Co,01/05/2026,02/04/2026,Office supplies,Toner,49.99,USD\n"
	if err != nil || b.String() != want {
		t.Errorf("%v\n%s", err, b.String())
	}
}

// usSeller makes the workspace's seller a US one; usSale issues a USD invoice with stored sales tax and a credit note.
func (e *env) usSeller(ws string) {
	e.t.Helper()
	e.exec(`INSERT INTO invoice_settings (workspace_id, settings, updated_at) VALUES ($1, '{"seller":{"country":"US"}}', now())
		ON CONFLICT (workspace_id) DO UPDATE SET settings = jsonb_set(invoice_settings.settings, '{seller,country}', '"US"')`, ws)
	e.exec(`INSERT INTO invoices (id,workspace_id,kind,status,number,client_id,issue_date,due_date,currency,
		language,vat_mode,discount_percent,subtotal,discount_amount,net_total,vat_total,total,rounding_amount,vat_breakdown,
		amount_paid,amount_credited,created_at,updated_at,sales_tax)
		VALUES ($1||'-us',$1,'invoice','open','2026-010',$1||'-client','2026-05-04','2026-06-03','USD','en','none',0,
		150000,0,150000,0,160875,0,'[]',0,0,now(),now(),
		'{"amount":"108.75","lines":["72.50","36.25"],"jurisdictions":[]}'),
		($1||'-cn',$1,'credit_note','open','2026-011',$1||'-client','2026-05-10','2026-05-10','USD','en','none',0,
		-10000,0,-10000,0,-10000,0,'[]',0,0,now(),now(),NULL)`, ws)
	for i, l := range []struct {
		desc   string
		amount int
	}{{"Design", 100000}, {"Hosting", 50000}} {
		e.exec(`INSERT INTO invoice_lines (id,invoice_id,position,description,quantity,unit_price,discount_percent,vat_category,vat_rate,amount)
			VALUES ($1||'-l'||$5,$1||'-us',$2,$3,1000,$4,0,'O',0,$4)`, ws, i, l.desc, l.amount, strconv.Itoa(i))
	}
	for i, p := range []struct {
		name   string
		total  int
		taxID  any
		status string
	}{{"Jane Doe Design", 150000, "12-3456789", "paid"}, {"jane doe design ", 80000, nil, "paid"}, {"Paper Co", 5000, nil, "unpaid"}} {
		paidOn := any(nil)
		if p.status == "paid" {
			paidOn = "2026-07-01"
		}
		e.exec(`INSERT INTO expenses (id,workspace_id,number,status,supplier_name,supplier_vat_number,document_date,currency,
			amount_mode,input_tax,deductible_percent,net_total,vat_total,total,deductible_vat,vat_breakdown,exchange_rate,
			base_currency,base_net_total,base_vat_total,base_total,base_deductible_vat,payment_status,paid_on,booked_at,created_at,updated_at)
			VALUES ($1||'-e'||$8,$1,$2,'booked',$3,$4,'2026-06-15','USD','gross','none',0,$5,0,$5,0,'[]',1000000,
			'USD',$5,0,$5,0,$6,$7,now(),now(),now())`, ws, i+1, p.name, p.taxID, p.total, p.status, paidOn, strconv.Itoa(i))
	}
}

func TestQuickBooksAndForm1099EndToEnd(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	e.usSeller(b.workspace)

	resp, raw := e.send(b, "GET", "/api/v1/ledger/quickbooks?kind=invoices&from=2026-01-01&to=2026-12-31", nil)
	want := "InvoiceNo,Customer,InvoiceDate,DueDate,ItemDescription,ItemAmount,ItemTaxAmount,InvoiceTotal,Currency\n" +
		"2026-010,Buyer,05/04/2026,06/03/2026,Design,1000.00,72.50,1608.75,USD\n" +
		"2026-010,Buyer,05/04/2026,06/03/2026,Hosting,500.00,36.25,1608.75,USD\n"
	if resp.StatusCode != http.StatusOK || string(raw) != want || resp.Header.Get("X-Skipped-Rows") != "1" ||
		resp.Header.Get("Content-Disposition") != `attachment; filename="quickbooks-invoices-2026-01-01-2026-12-31.csv"` {
		t.Errorf("invoices %d %v\n%s", resp.StatusCode, resp.Header, raw)
	}

	resp, raw = e.send(b, "GET", "/api/v1/ledger/quickbooks?kind=expenses&from=2026-01-01&to=2026-12-31", nil)
	if resp.StatusCode != http.StatusOK || strings.Count(string(raw), "\n") != 4 || !strings.Contains(string(raw), "1,Jane Doe Design,06/15/2026,06/15/2026,,,1500.00,USD\n") {
		t.Errorf("bills %d\n%s", resp.StatusCode, raw)
	}

	resp, raw = e.send(b, "GET", "/api/v1/ledger/1099?year=2026", nil)
	want = "Payee,Tax ID,Total paid,Payments,At or above 1099-NEC threshold (2000.00)\n" +
		"Jane Doe Design,12-3456789,2300.00,2,true\n"
	if resp.StatusCode != http.StatusOK || string(raw) != want {
		t.Errorf("1099 %d\n%s", resp.StatusCode, raw)
	}

	var n int
	if err := e.pool.QueryRow(t.Context(), `SELECT count(*) FROM financial_events WHERE workspace_id = $1 AND kind = 'ledger.exported'`,
		b.workspace).Scan(&n); err != nil || n != 3 {
		t.Errorf("audited %d (%v)", n, err)
	}

	for _, p := range []string{"/api/v1/ledger/quickbooks?kind=pdf", "/api/v1/ledger/1099?year=26"} {
		if resp, raw := e.send(b, "GET", p, nil); resp.StatusCode != http.StatusBadRequest {
			t.Errorf("%s: %d %s", p, resp.StatusCode, raw)
		}
	}
}

// TestUSExportsHiddenElsewhere: a seller outside the US (the default, CH) gets 404 and nothing is audited.
func TestUSExportsHiddenElsewhere(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	e.sale(b.workspace)
	for _, p := range []string{"/api/v1/ledger/quickbooks?kind=invoices", "/api/v1/ledger/quickbooks?kind=expenses", "/api/v1/ledger/1099"} {
		if resp, raw := e.send(b, "GET", p, nil); resp.StatusCode != http.StatusNotFound {
			t.Errorf("%s: %d %s", p, resp.StatusCode, raw)
		}
	}
	var n int
	if err := e.pool.QueryRow(t.Context(), `SELECT count(*) FROM financial_events WHERE kind = 'ledger.exported' AND workspace_id = $1`,
		b.workspace).Scan(&n); err != nil || n != 0 {
		t.Errorf("audited %d (%v)", n, err)
	}
}
