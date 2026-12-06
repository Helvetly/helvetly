package main

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/config"
	"helvetly.com/api/internal/mail"
	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/privaterecords"
	"helvetly.com/api/internal/server"
	"helvetly.com/api/internal/store"
)

func runPrivatePreview(ctx context.Context, cfg config.Config) error {
	db, err := store.OpenPrivate(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer db.Close()
	authentication, err := auth.New(cfg, db, slog.Default())
	if err != nil {
		return err
	}
	if cfg.MailConfigured() {
		authentication.SetMailer(mail.NewSender(cfg.SMTP, cfg.PublicURL))
	}
	api := server.New(http.NotFoundHandler(), func(mux *http.ServeMux) {
		mux.Handle("GET /api/ready", server.Ready(db.Ping))
		authentication.RegisterPrivate(mux)
		privaterecords.RegisterCore(mux, db, authentication)
	})
	handler := server.Robots(cfg.APIURL, auth.ForwardedFor(cfg.TrustedProxies, permissions.Guard(authentication, api)))
	return serveHTTP(ctx, cfg, &http.Server{
		Addr: cfg.Addr, Handler: handler, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 120 * time.Second,
	}, &jobs{})
}
