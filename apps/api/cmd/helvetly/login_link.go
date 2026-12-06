package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/config"
	"helvetly.com/api/internal/store"
)

const loginLinkUsage = `usage: helvetly login-link -email ADDRESS [-workspace wsp_…] [-ttl 24h] [-note TEXT] [-reusable]`

// loginLinkCommand runs `helvetly login-link …`: the operator's one-use link that signs a person in (support, an
// OAuth reviewer). Only shell access to the server makes one; the app has no way to.
func loginLinkCommand(args []string, out io.Writer) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	if cfg.PrivatePreview {
		return errors.New("operator login links are unavailable in the private preview")
	}
	db, err := store.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer db.Close()
	return runLoginLink(ctx, db, cfg.PublicURL, args, out, time.Now().UTC())
}

func runLoginLink(ctx context.Context, db *store.Store, publicURL string, args []string, out io.Writer, now time.Time) error {
	fs := flag.NewFlagSet("login-link", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	email := fs.String("email", "", "the person's email address")
	workspace := fs.String("workspace", "", "the workspace to sign in to (default: the person's first)")
	ttl := fs.Duration("ttl", 24*time.Hour, "how long the link stays usable, 1m to 720h")
	reusable := fs.Bool("reusable", false, "usable any number of times until it expires (an OAuth reviewer), not once")
	note := fs.String("note", "", "why the link was made, kept with it and in the workspace's audit log")
	if err := fs.Parse(args); err != nil || fs.NArg() > 0 || strings.TrimSpace(*email) == "" {
		return errors.New(loginLinkUsage)
	}
	if *ttl < time.Minute || *ttl > 30*24*time.Hour {
		return fmt.Errorf("-ttl must be between 1m and 720h (30 days), not %s", *ttl)
	}
	user, err := db.UserByEmail(ctx, strings.ToLower(strings.TrimSpace(*email)))
	if errors.Is(err, store.ErrNotFound) {
		return fmt.Errorf("no account with the email address %s", *email)
	}
	if err != nil {
		return err
	}
	ws := *workspace
	if ws == "" {
		if ws, err = db.HomeWorkspace(ctx, user.ID); errors.Is(err, store.ErrNotFound) {
			return fmt.Errorf("%s is not a member of any workspace", user.Email)
		} else if err != nil {
			return err
		}
	} else if ok, err := db.IsLiveMember(ctx, ws, user.ID); err != nil {
		return err
	} else if !ok {
		return fmt.Errorf("%s is not a member of the workspace %s", user.Email, ws)
	}
	expires := now.Add(*ttl)
	token, err := auth.CreateLoginLink(ctx, db.Q,
		store.LoginLink{UserID: user.ID, WorkspaceID: ws, Note: strings.TrimSpace(*note), Reusable: *reusable}, now, expires)
	if err != nil {
		return err
	}
	uses := "once"
	if *reusable {
		uses = "any number of times"
	}
	fmt.Fprintf(out, "%s/signin/link#%s\nsigns in %s to %s, %s, until %s\n",
		strings.TrimRight(publicURL, "/"), token, user.Email, ws, uses, expires.Format(time.RFC3339))
	return nil
}
