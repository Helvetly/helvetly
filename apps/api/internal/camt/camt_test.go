package camt

import "testing"

const sample = `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.054.001.08">
<BkToCstmrDbtCdtNtfctn><Ntfctn><Acct><Id><IBAN>AT61 1904 3002 3457 3201</IBAN></Id></Acct>
<Ntry><Amt Ccy="EUR">900</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><DtTm>2026-12-01T10:00:00+01:00</DtTm></BookgDt>
<NtryDtls>
<TxDtls><AmtDtls><TxAmt><Amt Ccy="EUR">400.00</Amt></TxAmt></AmtDtls><Refs><AcctSvcrRef>credit-1</AcctSvcrRef></Refs>
<RltdPties><Dbtr><Pty><Nm>Jane Doe</Nm></Pty></Dbtr><DbtrAcct><Id><IBAN>DE89370400440532013000</IBAN></Id></DbtrAcct></RltdPties>
<RmtInf><Strd><CdtrRefInf><Ref>rf42 2026000001</Ref></CdtrRefInf></Strd><Ustrd>Paid</Ustrd></RmtInf></TxDtls>
<TxDtls><Amt Ccy="EUR">500.00</Amt><CdtDbtInd>DBIT</CdtDbtInd></TxDtls>
</NtryDtls></Ntry>
<Ntry><Amt Ccy="EUR">10</Amt><CdtDbtInd>CRDT</CdtDbtInd><RvslInd>true</RvslInd><BookgDt><Dt>2026-12-01</Dt></BookgDt></Ntry>
</Ntfctn></BkToCstmrDbtCdtNtfctn></Document>`

func TestParseBookedCredit(t *testing.T) {
	rows, err := Parse([]byte(sample))
	if err != nil || len(rows) != 1 {
		t.Fatalf("rows=%+v, err=%v", rows, err)
	}
	p := rows[0]
	if p.Amount != 40000 || p.Currency != "EUR" || p.Account != "AT611904300234573201" ||
		p.Reference != "RF422026000001" || p.BankID != "credit-1" || p.Remittance != "Paid" ||
		p.DebtorName != "Jane Doe" || p.DebtorIBAN != "DE89370400440532013000" || p.BookingDate != "2026-12-01" {
		t.Fatalf("unexpected transaction: %+v", p)
	}
}
