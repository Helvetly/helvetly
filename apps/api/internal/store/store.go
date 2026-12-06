// Package store is the PostgreSQL database: the connection pool, the embedded migrations (goose, applied
// on Open) and hand-written queries (queries.go).
package store

import (
	"context"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"fmt"
	"io/fs"
	"log/slog"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"github.com/pressly/goose/v3/lock"
)

//go:embed migrations/*.sql
var migrations embed.FS

//go:embed private_migrations/*.sql
var privateMigrations embed.FS

// ErrNotFound: a query for one row found none.
var ErrNotFound = pgx.ErrNoRows

// Store runs queries on the pool (the embedded Q) or in a transaction (Tx).
type Store struct {
	Q
	pool        *pgxpool.Pool
	privateOnly bool
}

func (s *Store) PrivateOnly() bool { return s.privateOnly }

// Q runs the queries on a pool or a transaction.
type Q struct {
	db          dbtx
	adminAlerts bool
	admission   Admission
	features    FeatureGate
	waits       AutomationWait
	admissionAt time.Time
}

type dbtx interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// defaultMaxConns replaces pgxpool's max(4, NumCPU): some requests hold a transaction across S3, SMTP or Stripe
// calls, so a handful of slow ones would otherwise starve every other request.
const defaultMaxConns = 20

// defaultConnectTimeout bounds each dial when url sets no connect_timeout: without it an unreachable host holds startup
// and every redial during an outage for the OS TCP timeout (minutes) instead of failing fast.
const defaultConnectTimeout = 10 * time.Second

// poolConfig parses url and applies defaultMaxConns and defaultConnectTimeout unless url sets pool_max_conns or
// connect_timeout.
func poolConfig(url string) (*pgxpool.Config, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, err
	}
	if !strings.Contains(url, "pool_max_conns") {
		cfg.MaxConns = defaultMaxConns
	}
	if cfg.ConnConfig.ConnectTimeout == 0 {
		cfg.ConnConfig.ConnectTimeout = defaultConnectTimeout
	}
	return cfg, nil
}

// Open connects to the database and brings its schema up to date.
func Open(ctx context.Context, url string) (*Store, error) {
	return open(ctx, url, false)
}

// OpenPrivate opens a fresh private-only schema or one already initialized as private.
func OpenPrivate(ctx context.Context, url string) (*Store, error) {
	return open(ctx, url, true)
}

func open(ctx context.Context, url string, privateOnly bool) (*Store, error) {
	cfg, err := poolConfig(url)
	if err != nil {
		return nil, fmt.Errorf("database: %w", err)
	}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("database: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("database: %w", err)
	}
	apply := migrate
	if privateOnly {
		apply = func(ctx context.Context, pool *pgxpool.Pool) error {
			return migrateSchema(ctx, pool, privateMigrations, "private_migrations", false)
		}
	}
	if err := apply(ctx, pool); err != nil {
		pool.Close()
		return nil, err
	}
	return &Store{Q: Q{db: pool}, pool: pool, privateOnly: privateOnly}, nil
}

// The numbered migrations 00001 to lastLegacyVersion were squashed into the migration baselineVersion, which creates
// the same schema and reference data. lastLegacyRelease is the last release that has them: a database must reach
// lastLegacyVersion through it before this binary can take it over.
const (
	lastLegacyVersion = 130
	baselineVersion   = 20261201143301
	lastLegacyRelease = "v0.10.96"
)

// migrate applies the migrations under a session advisory lock, so instances starting at once take turns. The lock
// id is the schema's, so separate schemas (the tests') do not wait on each other. Migrations are named by their UTC
// creation time and applied out of order: one merged after a later one was released still runs.
func migrate(ctx context.Context, pool *pgxpool.Pool) error {
	return migrateSchema(ctx, pool, migrations, "migrations", true)
}

func migrateSchema(ctx context.Context, pool *pgxpool.Pool, source embed.FS, dir string, standard bool) error {
	files, err := fs.Sub(source, dir)
	if err != nil {
		return err
	}
	var lockID int64
	if err := pool.QueryRow(ctx, `SELECT hashtextextended('goose:' || current_schema(), 0)`).Scan(&lockID); err != nil {
		return fmt.Errorf("migrations: %w", err)
	}
	if standard {
		if err := adoptBaseline(ctx, pool, lockID); err != nil {
			return fmt.Errorf("migrations: %w", err)
		}
	}
	locker, err := lock.NewPostgresSessionLocker(lock.WithLockID(lockID), lock.WithLockTimeout(1, 300))
	if err != nil {
		return fmt.Errorf("migrations: %w", err)
	}
	db := stdlib.OpenDBFromPool(pool)
	defer db.Close()
	p, err := goose.NewProvider(goose.DialectPostgres, db, files, goose.WithSessionLocker(locker),
		goose.WithAllowOutofOrder(true))
	if err != nil {
		return fmt.Errorf("migrations: %w", err)
	}
	if _, err := p.Up(ctx); err != nil {
		return fmt.Errorf("migrations: %w", err)
	}
	return nil
}

// adoptBaseline records the baseline as applied, without running it, on a database the numbered migrations brought to
// lastLegacyVersion: its schema is already the baseline's. A database without them (new) runs the baseline; one at an
// earlier numbered version cannot, and is refused. It holds goose's lock id for its transaction, so instances
// starting at once record it once.
func adoptBaseline(ctx context.Context, pool *pgxpool.Pool, lockID int64) error {
	return pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, lockID); err != nil {
			return err
		}
		var exists bool
		if err := tx.QueryRow(ctx, `SELECT to_regclass('goose_db_version') IS NOT NULL`).Scan(&exists); err != nil || !exists {
			return err
		}
		var legacy int64
		var adopted bool
		if err := tx.QueryRow(ctx, `SELECT coalesce(max(version_id) FILTER (WHERE version_id < $1), 0),
				coalesce(bool_or(version_id = $1), false)
			FROM goose_db_version WHERE is_applied AND version_id > 0`, baselineVersion).Scan(&legacy, &adopted); err != nil {
			return err
		}
		switch {
		case adopted || legacy == 0:
			return nil
		case legacy < lastLegacyVersion:
			return fmt.Errorf("this database is at migration %05d; upgrade to Helvetly %s (migration %05d) first",
				legacy, lastLegacyRelease, lastLegacyVersion)
		case legacy > lastLegacyVersion:
			return fmt.Errorf("this database is at migration %05d, which no release has (the numbered migrations end at %05d)",
				legacy, lastLegacyVersion)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO goose_db_version (version_id, is_applied) VALUES ($1, true)`,
			baselineVersion); err != nil {
			return err
		}
		slog.Info("migrations: recorded the baseline for a database at the last numbered migration",
			"baseline", baselineVersion, "numbered", legacy)
		return nil
	})
}

func (s *Store) Close() { s.pool.Close() }

// on is q on another connection or transaction, with the same admission and feature gate.
func (q Q) on(db dbtx) Q {
	q.db = db
	return q
}

// Ping checks that the database answers (readiness).
func (s *Store) Ping(ctx context.Context) error { return s.pool.Ping(ctx) }

// Tx runs fn in a transaction, committed when fn returns nil.
func (s *Store) Tx(ctx context.Context, fn func(Q) error) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error { return fn(s.Q.on(tx)) })
}

// MigrationsHash identifies the embedded migrations, so a database migrated once can be reused until they change.
func MigrationsHash() (string, error) {
	h := sha256.New()
	err := fs.WalkDir(migrations, "migrations", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := migrations.ReadFile(path)
		if err != nil {
			return err
		}
		fmt.Fprintf(h, "%s\x00%d\x00", path, len(b))
		h.Write(b)
		return nil
	})
	return hex.EncodeToString(h.Sum(nil)), err
}
