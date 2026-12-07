// Package camt reads booked incoming transfers from ISO 20022 bank statements.
package camt

import (
	"encoding/xml"
	"errors"
	"regexp"
	"strings"
	"time"

	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/swissqr"
)

type Transaction struct {
	Account         string            `json:"account"`
	CreditorAccount string            `json:"creditor_account,omitempty"`
	Currency        string            `json:"currency"`
	Reference       string            `json:"reference"`
	Remittance      string            `json:"remittance"`
	DebtorName      string            `json:"debtor_name"`
	DebtorIBAN      string            `json:"debtor_iban"`
	BookingDate     string            `json:"booking_date"`
	BankID          string            `json:"bank_id"`
	Amount          invoicecalc.Money `json:"amount"`
}

type amount struct {
	Currency string `xml:"Ccy,attr"`
	Value    string `xml:",chardata"`
}

type detail struct {
	Amount            amount   `xml:"Amt"`
	TransactionAmount amount   `xml:"AmtDtls>TxAmt>Amt"`
	Direction         string   `xml:"CdtDbtInd"`
	Reference         []string `xml:"RmtInf>Strd>CdtrRefInf>Ref"`
	Text              []string `xml:"RmtInf>Ustrd"`
	BankID            string   `xml:"Refs>AcctSvcrRef"`
	TxID              string   `xml:"Refs>TxId"`
	DebtorName        string   `xml:"RltdPties>Dbtr>Nm"`
	PartyName         string   `xml:"RltdPties>Dbtr>Pty>Nm"`
	DebtorIBAN        string   `xml:"RltdPties>DbtrAcct>Id>IBAN"`
	CreditorIBAN      string   `xml:"RltdPties>CdtrAcct>Id>IBAN"`
}

type entry struct {
	Amount    amount `xml:"Amt"`
	Direction string `xml:"CdtDbtInd"`
	Status    struct {
		Text string `xml:",chardata"`
		Code string `xml:"Cd"`
	} `xml:"Sts"`
	Reversed  bool     `xml:"RvslInd"`
	Date      string   `xml:"BookgDt>Dt"`
	DateTime  string   `xml:"BookgDt>DtTm"`
	BankID    string   `xml:"AcctSvcrRef"`
	Reference string   `xml:"NtryRef"`
	Details   []detail `xml:"NtryDtls>TxDtls"`
}

type statement struct {
	IBAN    string  `xml:"Acct>Id>IBAN"`
	Entries []entry `xml:"Ntry"`
}

var namespace = regexp.MustCompile(`^urn:iso:std:iso:20022:tech:xsd:camt\.(053|054)\.001\.[0-9]{2}$`)

func NormalizeReference(s string) string {
	return strings.ToUpper(strings.Join(strings.Fields(s), ""))
}

func Parse(data []byte) ([]Transaction, error) {
	var doc struct {
		XMLName       xml.Name    `xml:"Document"`
		Statements    []statement `xml:"BkToCstmrStmt>Stmt"`
		Notifications []statement `xml:"BkToCstmrDbtCdtNtfctn>Ntfctn"`
	}
	if err := xml.Unmarshal(data, &doc); err != nil {
		return nil, err
	}
	m := namespace.FindStringSubmatch(doc.XMLName.Space)
	if m == nil {
		return nil, errors.New("unsupported CAMT namespace")
	}
	statements := doc.Statements
	if m[1] == "054" {
		statements = doc.Notifications
	}
	if len(statements) == 0 {
		return nil, errors.New("missing CAMT statements")
	}
	var rows []Transaction
	for _, s := range statements {
		account, ok := swissqr.NormalizeIBAN(NormalizeReference(s.IBAN))
		if !ok {
			return nil, errors.New("missing or invalid bank account IBAN")
		}
		for _, e := range s.Entries {
			status := strings.TrimSpace(e.Status.Code + e.Status.Text)
			if e.Reversed || (status != "" && status != "BOOK") {
				continue
			}
			date := e.Date
			if date == "" && len(e.DateTime) >= len(time.DateOnly) {
				date = e.DateTime[:len(time.DateOnly)]
			}
			if len(e.Details) == 0 {
				e.Details = []detail{{}}
			}
			for _, d := range e.Details {
				direction := d.Direction
				if direction == "" {
					direction = e.Direction
				}
				if direction != "CRDT" {
					continue
				}
				a := d.Amount
				if a.Value == "" {
					a = d.TransactionAmount
				}
				if a.Value == "" && len(e.Details) == 1 {
					a = e.Amount
				}
				if _, err := time.Parse(time.DateOnly, date); err != nil {
					return nil, errors.New("missing or invalid credit booking date")
				}
				value, valid := invoicecalc.ParseMoney(strings.TrimSpace(a.Value))
				if !valid || value <= 0 || len(a.Currency) != 3 {
					return nil, errors.New("missing or invalid credit amount")
				}
				if e.Amount.Currency != "" && e.Amount.Currency != a.Currency {
					return nil, errors.New("credit and booking currencies differ")
				}
				bankID := strings.TrimSpace(d.BankID)
				if bankID == "" && len(e.Details) == 1 {
					bankID = strings.TrimSpace(e.BankID)
				}
				if bankID == "" {
					bankID = strings.TrimSpace(d.TxID)
				}
				name := d.DebtorName
				if name == "" {
					name = d.PartyName
				}
				result := Transaction{Account: account, Currency: a.Currency, Amount: value, BookingDate: date,
					BankID: bankID, DebtorName: strings.TrimSpace(name), DebtorIBAN: NormalizeReference(d.DebtorIBAN),
					Remittance: strings.Join(d.Text, " ")}
				if len(d.Reference) == 1 {
					result.Reference = NormalizeReference(d.Reference[0])
				}
				if swissqr.ValidQRR(result.Reference) {
					// Swiss CAMT reports the booking account in Acct and can report the QR-IBAN in NtryRef.
					// Prefer the transaction's own QR-IBAN for combined bookings.
					creditor := NormalizeReference(d.CreditorIBAN)
					if !swissqr.IsQRIBAN(creditor) {
						creditor, _, _ = strings.Cut(NormalizeReference(e.Reference), "/")
					}
					if swissqr.IsQRIBAN(creditor) {
						result.CreditorAccount, _ = swissqr.NormalizeIBAN(creditor)
					}
				}
				rows = append(rows, result)
			}
		}
	}
	return rows, nil
}
