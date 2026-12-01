package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"syscall"

	"helvetly.com/api/internal/config"
	"helvetly.com/api/internal/store"
)

const verifyChainUsage = `usage: helvetly verify-chain [-workspace wsp_…]`

// verifyChainCommand runs `helvetly verify-chain …`: recomputes every hash of the financial_events chain, read only
// (no migrations, a READ ONLY transaction), and exits non-zero when a chain is broken.
func verifyChainCommand(args []string, out io.Writer) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	return runVerifyChain(ctx, cfg.DatabaseURL, args, out)
}

func runVerifyChain(ctx context.Context, url string, args []string, out io.Writer) error {
	fs := flag.NewFlagSet("verify-chain", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	workspace := fs.String("workspace", "", "one workspace (default: every workspace with events)")
	if err := fs.Parse(args); err != nil || fs.NArg() > 0 {
		return errors.New(verifyChainUsage)
	}
	results, err := store.VerifyChains(ctx, url, *workspace)
	if err != nil {
		return err
	}
	broken := 0
	var events int64
	for _, r := range results {
		events += r.Events
		if r.OK {
			fmt.Fprintf(out, "ok      %s  %d events\n", r.WorkspaceID, r.Events)
			continue
		}
		broken++
		fmt.Fprintf(out, "BROKEN  %s  %d events, first bad seq %d\n", r.WorkspaceID, r.Events, r.BrokenAt)
	}
	fmt.Fprintf(out, "%d workspaces, %d events, %d broken\n", len(results), events, broken)
	if broken > 0 {
		return fmt.Errorf("%d broken chains", broken)
	}
	return nil
}
