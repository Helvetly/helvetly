package invoices

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/openapi"
	"helvetly.com/api/internal/permissions"
)

func TestCAMTReconcilesWithoutCreditingDuplicates(t *testing.T) {
	e := newEnv(t)
	b, client := e.ready()
	invoice := e.issued(b, client, nil)
	authService := e.svc.auth.(*auth.Service)
	authService.BearerRoutes = openapi.BearerRoutes()
	authService.BearerMember = permissions.MayUseAPI
	authService.TokenResources = []string{"invoices"}
	var credential struct {
		Data struct{ Token string }
	}
	e.do(b, "POST", "/api/v1/account/tokens", map[string]any{
		"name": "Bank relay", "scopes": []string{"write:invoices"},
	}, http.StatusCreated, &credential)
	const path = "/api/v1/invoices/bank-payments"
	importCredit := func(ref, bankID, amount, remittance, account, entryRef string) bankPaymentResult {
		t.Helper()
		xml := fmt.Sprintf(`<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
<BkToCstmrStmt><Stmt><Acct><Id><IBAN>%s</IBAN></Id></Acct><Ntry>
<NtryRef>%s</NtryRef><Amt Ccy="CHF">%s</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>%s</Dt></BookgDt>
<NtryDtls><TxDtls><Refs><AcctSvcrRef>%s</AcctSvcrRef></Refs>
<RmtInf><Strd><CdtrRefInf><Ref>%s</Ref></CdtrRefInf></Strd><Ustrd>%s</Ustrd></RmtInf>
</TxDtls></NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>`, account, entryRef, amount,
			invoice.IssueDate, bankID, ref, remittance)
		if entryRef == *invoice.Payment.IBAN+"/123456" {
			xml = strings.NewReplacer("camt.053", "camt.054", "BkToCstmrStmt", "BkToCstmrDbtCdtNtfctn",
				"<Stmt>", "<Ntfctn>", "</Stmt>", "</Ntfctn>").Replace(xml)
		}
		var response *http.Response
		var body []byte
		if bankID == "credit-3" {
			response, body = e.send(b, "POST", path, map[string]string{"xml": xml})
		} else {
			req, err := http.NewRequest(http.MethodPost, e.srv.URL+path, strings.NewReader(xml))
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Content-Type", "application/xml")
			req.Header.Set("Authorization", "Bearer "+credential.Data.Token)
			response, err = http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer response.Body.Close()
			body, err = io.ReadAll(response.Body)
			if err != nil {
				t.Fatal(err)
			}
		}
		var out struct{ Data []bankPaymentResult }
		if response.StatusCode != http.StatusOK || json.Unmarshal(body, &out) != nil || len(out.Data) != 1 {
			t.Fatalf("CAMT import: %d %s", response.StatusCode, body)
		}
		return out.Data[0]
	}
	account, qrIBAN := "CH9300762011623852957", *invoice.Payment.IBAN
	if got := importCredit(*invoice.Payment.Reference, "credit-1", "10.00", "", account, ""); got.Status != "unmatched" {
		t.Fatalf("credit to unrelated account: %+v", got)
	}
	if got := importCredit(*invoice.Payment.Reference, "credit-1", "10.00", "", account, qrIBAN+"/123456"); got.Status != "partially_paid" {
		t.Fatalf("partial credit: %+v", got)
	}
	if got := importCredit(*invoice.Payment.Reference, "credit-1", "10.00", "", account, qrIBAN); got.Status != "duplicate" {
		t.Fatalf("replayed credit: %+v", got)
	}
	if got := importCredit(*invoice.Payment.Reference, "credit-2", invoice.AmountDue, "", account, qrIBAN); got.Status != "overpaid" {
		t.Fatalf("overpayment: %+v", got)
	}
	paid := e.invoice(b, "GET", "/api/v1/invoices/"+invoice.ID, nil, http.StatusOK)
	due, _ := invoicecalc.ParseMoney(invoice.AmountDue)
	if paid.Status != "paid" || paid.AmountPaid != (due+1000).String() {
		t.Fatalf("settled balance: status=%s paid=%s", paid.Status, paid.AmountPaid)
	}
	manual := e.issued(b, client, nil)
	if got := importCredit("", "credit-3", "1.00", "Invoice "+*manual.Number, qrIBAN, ""); got.Status != "unmatched" {
		t.Fatalf("wrong amount matched invoice number: %+v", got)
	}
	if got := importCredit("", "credit-3", manual.AmountDue, "Invoice "+*manual.Number+".", qrIBAN, ""); got.Status != "paid" {
		t.Fatalf("manual remittance: %+v", got)
	}
}
