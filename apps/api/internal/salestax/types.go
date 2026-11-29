package salestax

import (
	"context"

	"helvetly.com/api/internal/store"
)

// Stripe is the Stripe API calls of sales tax, behind an interface so tests use a fake.
type Stripe interface {
	// CreateAccount makes the workspace's connected account (Accounts v2, the company's own full Dashboard).
	CreateAccount(ctx context.Context, workspaceID, email, name, idempotencyKey string) (string, error)
	OnboardingLink(ctx context.Context, account, returnURL, refreshURL string) (string, error)
	// Account reads whether onboarding is done and whether Stripe Tax is active (head office set).
	Account(ctx context.Context, account string) (AccountState, error)
	// AccountSession opens Stripe's embedded tax settings and registrations for the account.
	AccountSession(ctx context.Context, account string) (string, error)
	Calculate(ctx context.Context, account string, in Input, idempotencyKey string) (store.SalesTax, error)
	RecordTransaction(ctx context.Context, account, calculation, reference, idempotencyKey string) (string, error)
	// Reverse reverses a recorded transaction in full, or by gross (tax included, > 0) when not full.
	Reverse(ctx context.Context, account, original, reference string, full bool, gross store.Money, idempotencyKey string) (string, error)
}

// AccountState is what the settings show of a connected account.
type AccountState struct {
	DetailsSubmitted bool
	TaxActive        bool     // Stripe Tax can calculate: the head office is set
	TaxMissing       []string // what Stripe Tax still needs (head_office)
}

// Address is a customer's address as Stripe Tax takes it.
type Address struct {
	Line1, Line2, City, State, PostalCode, Country string
}

// Input is one calculation: line amounts after discounts, in the document's currency (minor units), tax exclusive.
type Input struct {
	Currency string
	Customer Address
	Lines    []store.Money
}

// ProviderError is a call Stripe refused (502 to the person).
type ProviderError struct {
	Code string
	Err  error
}

func (e *ProviderError) Error() string { return e.Err.Error() }
func (e *ProviderError) Unwrap() error { return e.Err }
