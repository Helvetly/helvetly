package invoices

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/salestax"
	"helvetly.com/api/internal/store"
)

// SalesTaxer is internal/salestax's Service (a fake in tests): Stripe Tax for US sellers.
type SalesTaxer interface {
	Calculate(ctx context.Context, workspaceID string, in salestax.Input, idempotencyKey string) (store.SalesTax, error)
	Record(ctx context.Context, workspaceID string)
}

// SetSalesTax is startup wiring: US sellers' documents carry sales tax from Stripe Tax.
func (s *Service) SetSalesTax(t SalesTaxer) { s.salesTax = t }

// usSeller: sales tax replaces VAT for a seller in the United States; every other seller is untouched.
func usSeller(set Settings) bool { return set.Seller.Country == "US" }

var (
	reasonSalesTaxNotConfigured = reason{"sales_tax_not_configured", "settings.sales_tax",
		"Connect Stripe and set up Stripe Tax (head office) in Settings → Company to issue invoices with US sales tax."}
	reasonSalesTaxAddress = reason{"sales_tax_address", "client.address",
		"Stripe Tax cannot place the client's address: check the street, ZIP code and state."}
	reasonSalesTaxVAT = reason{"sales_tax_vat", "settings.vat_registered",
		"A US business charges sales tax, not VAT: turn off VAT in Settings → Company."}
	reasonSalesTaxKind = reason{"sales_tax_unsupported", "kind",
		"With US sales tax, correct an invoice with a credit note; prepayment deductions are not supported yet."}
	reasonSalesTaxNegative = reason{"sales_tax_negative_line", "lines",
		"Stripe Tax takes no negative lines: use a document discount instead."}
)

// applySalesTax puts a US seller's sales tax on a draft being issued, inside its transaction: an invoice's from a
// fresh Stripe Tax calculation (an idempotency key from the draft and its amounts, so a retried issue asks once), a
// credit note's as its share of its invoice's stored tax. The stored result is what the document keeps; Stripe
// records it once the issue committed (Record).
func (s *Service) applySalesTax(ctx context.Context, q store.Q, sess store.Session, inv *store.Invoice, client *store.Client,
	credited *store.Invoice) error {
	switch {
	case inv.Kind == "credit_note" && credited != nil:
		if credited.SalesTax == nil {
			return nil // its invoice was issued without sales tax
		}
		inv.SalesTax = creditSalesTax(*inv, *credited)
	case inv.Kind == "corrected" || len(inv.Prepayments) > 0:
		return cannotIssue([]reason{reasonSalesTaxKind})
	case inv.VATMode != invoicecalc.None:
		return cannotIssue([]reason{reasonSalesTaxVAT})
	default:
		st, err := s.calculateSalesTax(ctx, sess.Workspace.ID, *inv, snapshotBuyer(client, *inv, credited))
		if err != nil {
			return err
		}
		st.Record = Receivable(inv.Kind) // a pro forma is no sale
		inv.SalesTax = &st
	}
	withSalesTax(inv)
	return q.SetInvoiceSalesTax(ctx, sess.Workspace.ID, *inv)
}

// withSalesTax adds the stored sales tax to the draft's computed totals.
func withSalesTax(inv *store.Invoice) {
	t := invoicecalc.WithSalesTax(invoicecalc.Totals{NetTotal: inv.NetTotal, VATTotal: inv.VATTotal}, inv.Currency, inv.SalesTax.Amount)
	inv.Total, inv.RoundingAmount = t.Total, t.RoundingAmount
	inv.AmountDue, inv.PayableTotal = t.Payable(), t.Payable()
}

// calculateSalesTax asks Stripe Tax about the draft's lines after discounts, for the buyer's address.
func (s *Service) calculateSalesTax(ctx context.Context, workspaceID string, inv store.Invoice, buyer store.Party) (store.SalesTax, error) {
	if s.salesTax == nil {
		return store.SalesTax{}, cannotIssue([]reason{reasonSalesTaxNotConfigured})
	}
	draft := inv
	draft.Lines = copyLines(inv.Lines)
	lines := invoicecalc.NetLines(compute(&draft))
	for _, l := range lines {
		if l < 0 {
			return store.SalesTax{}, cannotIssue([]reason{reasonSalesTaxNegative})
		}
	}
	in := salestax.Input{Currency: inv.Currency, Lines: lines, Customer: salestax.Address{Line1: buyer.StreetLine(),
		City: buyer.City, PostalCode: buyer.Zip, Country: buyer.Country, State: state(buyer)}}
	raw, err := json.Marshal(in)
	if err != nil {
		return store.SalesTax{}, err
	}
	sum := sha256.Sum256(raw)
	st, err := s.salesTax.Calculate(ctx, workspaceID, in, "salestax-calc-"+inv.ID+"-"+hex.EncodeToString(sum[:8]))
	switch {
	case errors.Is(err, salestax.ErrNotConfigured):
		return st, cannotIssue([]reason{reasonSalesTaxNotConfigured})
	case errors.Is(err, salestax.ErrAddress):
		return st, cannotIssue([]reason{reasonSalesTaxAddress})
	}
	return st, err
}

// state is the buyer's US state ("CA" of the region "US-CA"), or the region's subdivision elsewhere.
func state(p store.Party) string {
	if p.Region == nil {
		return ""
	}
	_, sub, ok := strings.Cut(*p.Region, "-")
	if !ok {
		return *p.Region
	}
	return sub
}

// creditSalesTax is a credit note's share of its invoice's sales tax, by net amount: the tax, each jurisdiction and
// each line shared exactly (largest remainder); the whole invoice credited reverses its transaction in full.
func creditSalesTax(credit, credited store.Invoice) *store.SalesTax {
	orig := credited.SalesTax
	tax := invoicecalc.Proportion(orig.Amount, credit.NetTotal, credited.NetTotal)
	st := store.SalesTax{Amount: tax, Reason: orig.Reason, Record: orig.Record, Reverses: credited.ID,
		Full: credit.NetTotal == credited.NetTotal && credited.AmountCredited == 0, Jurisdictions: []store.SalesTaxJurisdiction{}}
	parts := make([]invoicecalc.Money, len(orig.Jurisdictions))
	for i, j := range orig.Jurisdictions {
		parts[i] = j.Amount
	}
	for i, share := range invoicecalc.Allocate(tax, parts) {
		j := orig.Jurisdictions[i]
		j.Taxable, j.Amount = invoicecalc.Proportion(j.Taxable, credit.NetTotal, credited.NetTotal), share
		st.Jurisdictions = append(st.Jurisdictions, j)
	}
	amounts := make([]invoicecalc.Money, len(credit.Lines))
	for i, l := range credit.Lines {
		amounts[i] = l.Amount
	}
	st.Lines = invoicecalc.Allocate(tax, amounts)
	st.Gross = credit.NetTotal + tax
	return &st
}

// recordSalesTax has Stripe record what an issue just committed; a failure waits for salestax's job.
func (s *Service) recordSalesTax(ctx context.Context, sess store.Session) {
	if s.salesTax != nil {
		s.salesTax.Record(context.WithoutCancel(ctx), sess.Workspace.ID)
	}
}

// salesTaxPreview answers a US seller's draft with what Stripe Tax would charge now, nothing stored: the editor's
// estimate. The issue calculates again.
func (s *Service) salesTaxPreview(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	ctx := r.Context()
	inv, err := s.db.Invoice(ctx, sess.Workspace.ID, r.PathValue("id"), s.today(sess.Workspace), false)
	if err != nil {
		return err
	}
	if inv.Status != "draft" {
		return invalidState("Only a draft's sales tax is estimated; an issued document keeps its own.")
	}
	set, err := loadSettings(ctx, s.db.Q, sess.Workspace.ID)
	if err != nil {
		return err
	}
	if !usSeller(set) {
		return auth.Error(http.StatusConflict, "sales_tax_unavailable", "Sales tax applies to businesses in the United States.", nil)
	}
	client, err := s.db.ClientForIssue(ctx, sess.Workspace.ID, inv.ClientID)
	if err != nil {
		return err
	}
	if inv.VATMode != invoicecalc.None {
		return cannotIssue([]reason{reasonSalesTaxVAT})
	}
	st, err := s.calculateSalesTax(ctx, sess.Workspace.ID, inv, snapshotBuyer(&client, inv, nil))
	if err != nil {
		return err
	}
	st.Calculation = "" // an estimate is never recorded
	auth.WriteJSON(w, http.StatusOK, map[string]any{"sales_tax": st})
	return nil
}
