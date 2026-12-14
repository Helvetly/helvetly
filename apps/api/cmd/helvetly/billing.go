package main

import (
	"cmp"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"helvetly.com/api/internal/billing"
	"helvetly.com/api/internal/store"
)

const billingUsage = `usage:
  helvetly billing reprice -workspace ID [-apply]   move a live subscription onto the offer on sale's tiered price
                                                    (dry run without -apply; discounts and coupons are kept)
  helvetly billing unmanage -workspace ID [-apply]  move a live Managed Payments subscription onto a new one of
                                                    Helvetly's own from its period's end (dry run without -apply)`

// billingCommand runs `helvetly billing …` against DATABASE_URL and the Stripe account of STRIPE_SECRET_KEY
// (STRIPE_API_BASE for a fake): the operator's one-off moves of a subscription, never run by CI.
func billingCommand(args []string, out io.Writer) error {
	if len(args) == 0 || args[0] != "reprice" && args[0] != "unmanage" {
		return errors.New(billingUsage)
	}
	fs := flag.NewFlagSet("billing "+args[0], flag.ContinueOnError)
	ws := fs.String("workspace", "", "workspace id (required)")
	apply := fs.Bool("apply", false, "change the subscription; without it nothing changes")
	if err := fs.Parse(args[1:]); err != nil {
		return err
	}
	if *ws == "" || fs.NArg() != 0 {
		return errors.New(billingUsage)
	}
	key, dbURL := os.Getenv("STRIPE_SECRET_KEY"), os.Getenv("DATABASE_URL")
	if key == "" || dbURL == "" {
		return errors.New("DATABASE_URL and STRIPE_SECRET_KEY must be set")
	}
	base := os.Getenv("STRIPE_API_BASE")
	if base == "" {
		base = "https://api.stripe.com"
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	db, err := store.Open(ctx, dbURL)
	if err != nil {
		return err
	}
	defer db.Close()
	stripe := billing.NewStripeClient(key, base)
	if args[0] == "unmanage" {
		// Like the server (config STRIPE_AUTOMATIC_TAX): on unless set to false.
		tax, err := strconv.ParseBool(cmp.Or(os.Getenv("STRIPE_AUTOMATIC_TAX"), "true"))
		if err != nil {
			return fmt.Errorf("STRIPE_AUTOMATIC_TAX: %w", err)
		}
		return billing.Unmanage(ctx, db, stripe, *ws, tax, *apply, out, time.Now().UTC())
	}
	return billing.Reprice(ctx, db, stripe, *ws, *apply, out)
}
