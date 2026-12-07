package invoices

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"regexp"
	"strings"

	"helvetly.com/api/internal/camt"
	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/swissqr"
)

const maxBankStatement = 4 << 20

var remittanceToken = regexp.MustCompile(`[\pL\pN][\pL\pN/._-]*`)

type bankPaymentResult struct {
	Transaction camt.Transaction `json:"transaction"`
	InvoiceID   string           `json:"invoice_id,omitempty"`
	Status      string           `json:"status"`
}

// BankTransactionProvider supplies booked credits in the reconciliation format.
type BankTransactionProvider interface {
	Transactions(context.Context) ([]camt.Transaction, error)
}

type camtStatement []byte

func (body camtStatement) Transactions(_ context.Context) ([]camt.Transaction, error) {
	transactions, err := camt.Parse(body)
	if err != nil {
		return nil, badRequest("Upload a CAMT.053 or CAMT.054 XML bank statement.")
	}
	return transactions, nil
}

// importBankPayments accepts the same CAMT XML from a browser upload or a workspace API token.
func (s *Service) importBankPayments(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if !permissions.Allows(sess.Role, sess.Scopes, "write:invoices") {
		return errForbidden
	}
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	r.Body = http.MaxBytesReader(w, r.Body, maxBankStatement)
	var body []byte
	if media == "application/json" {
		var input struct {
			XML string `json:"xml"`
		}
		if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
			return badRequest("Upload a CAMT.053 or CAMT.054 XML bank statement.")
		}
		body = []byte(input.XML)
	} else if media == "application/xml" || media == "text/xml" {
		var err error
		body, err = io.ReadAll(r.Body)
		if err != nil {
			return badRequest("Upload a CAMT.053 or CAMT.054 XML bank statement.")
		}
	} else {
		return badRequest("Upload a CAMT.053 or CAMT.054 XML bank statement.")
	}
	out, err := s.reconcileBankPayments(r.Context(), sess, camtStatement(body))
	if err != nil {
		return err
	}
	w.Header().Set("Content-Type", "application/json")
	return json.NewEncoder(w).Encode(data(out))
}

func (s *Service) reconcileBankPayments(ctx context.Context, sess store.Session, provider BankTransactionProvider) ([]bankPaymentResult, error) {
	transactions, err := provider.Transactions(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]bankPaymentResult, 0, len(transactions))
	seen := make(map[string]int, len(transactions))
	for _, transaction := range transactions {
		seen[bankTransactionKey(transaction)]++
	}
	for _, transaction := range transactions {
		result := bankPaymentResult{Transaction: transaction, Status: "ambiguous"}
		if transaction.BankID != "" || seen[bankTransactionKey(transaction)] == 1 {
			result, err = s.reconcileBankPayment(ctx, sess, transaction)
			if err != nil {
				return nil, err
			}
		}
		out = append(out, result)
	}
	return out, nil
}

func bankTransactionKey(t camt.Transaction) string {
	fields := []string{t.Account, t.BankID}
	if t.BankID == "" {
		fields = append(fields, t.Currency, t.Amount.String(), t.BookingDate, t.Reference,
			strings.Join(strings.Fields(t.Remittance), " "), t.DebtorIBAN)
	}
	raw, _ := json.Marshal(fields)
	hash := sha256.Sum256(raw)
	return hex.EncodeToString(hash[:])
}

func bankPaymentLookup(t camt.Transaction) (refs, numbers []string, requireExactAmount bool) {
	if t.Reference != "" {
		return []string{t.Reference}, nil, false
	}
	for _, match := range remittanceToken.FindAllString(strings.ToUpper(t.Remittance), -1) {
		match = strings.TrimRight(match, "./-_")
		if swissqr.ValidSCOR(match) || swissqr.ValidQRR(match) {
			refs = append(refs, match)
		}
		numbers = append(numbers, match)
	}
	return refs, numbers, true
}

func (s *Service) reconcileBankPayment(ctx context.Context, sess store.Session, t camt.Transaction) (bankPaymentResult, error) {
	result := bankPaymentResult{Transaction: t, Status: "unmatched"}
	today := s.today(sess.Workspace)
	if t.BookingDate > today {
		result.Status = "future_date"
		return result, nil
	}
	key, workspace := bankTransactionKey(t), sess.Workspace.ID
	refs, numbers, requireExactAmount := bankPaymentLookup(t)
	err := s.db.Tx(ctx, func(q store.Q) error {
		applied, err := q.BankPaymentImported(ctx, workspace, key)
		if err != nil {
			return err
		}
		if applied {
			result.Status = "duplicate"
			return nil
		}
		account := t.Account
		if t.CreditorAccount != "" && swissqr.ValidQRR(t.Reference) {
			account = t.CreditorAccount
		}
		ids, err := q.BankPaymentCandidates(ctx, workspace, account, t.Currency, t.BookingDate, refs, numbers)
		if err != nil || len(ids) == 0 {
			return err
		}
		if len(ids) > 1 {
			result.Status = "ambiguous"
			return nil
		}
		inv, err := q.Invoice(ctx, workspace, ids[0], today, true)
		if err != nil {
			return err
		}
		if payable(inv) != nil || (requireExactAmount && inv.AmountDue != t.Amount) {
			applied, err := q.BankPaymentImported(ctx, workspace, key)
			if applied {
				result.Status = "duplicate"
			}
			return err
		}
		claimed, err := q.ClaimBankPayment(ctx, workspace, key)
		if err != nil {
			return err
		}
		if !claimed {
			result.Status = "duplicate"
			return nil
		}
		switch {
		case t.Amount < inv.AmountDue:
			result.Status = "partially_paid"
		case t.Amount > inv.AmountDue:
			result.Status = "overpaid"
		default:
			result.Status = "paid"
		}
		result.InvoiceID = inv.ID
		notify := false
		payment := store.Payment{Amount: t.Amount, PaidOn: t.BookingDate, Method: "bank_transfer"}
		return s.recordPayment(ctx, q, sess, inv, payment, &notify, map[string]any{
			"bank_transaction_key": key, "debtor_name": t.DebtorName, "debtor_iban": t.DebtorIBAN,
			"bank_reference": t.BankID, "booking_date": t.BookingDate, "bank_account": t.Account,
		})
	})
	if errors.Is(err, errPeriodClosed) {
		result.Status, result.InvoiceID = "closed_period", ""
		err = nil
	}
	return result, err
}
