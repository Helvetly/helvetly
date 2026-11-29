package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

// AITokenPack is a bought AI token pack (ai_token_packs), keyed by its Checkout Session: it feeds only its Pool, for
// tokens beyond the plan's monthly allowance of that pool, until ExpiresAt. Used is what months drew from it for good,
// Revoked what a refund or chargeback took back; Used + Revoked never exceeds Tokens. CostMicros is the cost guard its
// tokens carry, given in proportion to the tokens left.
type AITokenPack struct {
	SessionID, WorkspaceID, Pool string
	Period                       string // the month it was paid in
	Tokens, Used, Revoked        int64
	CostMicros                   int64
	ExpiresAt                    time.Time
}

// PackLeft is one open pack in drawing order: its tokens, those it has left and its cost guard.
type PackLeft struct {
	ID                 string
	Tokens, Left, Cost int64
}

// PackDraw is what one draw takes from one pack: tokens and the cost guard they carried.
type PackDraw struct {
	ID             string
	Tokens, Micros int64
}

// PackMicros is the cost guard left tokens of a pack of tokens carrying cost hold, rounded down; drawing every token
// of a pack therefore draws all of its cost guard.
func PackMicros(cost, tokens, left int64) int64 {
	if tokens <= 0 || left <= 0 {
		return 0
	}
	return cost * left / tokens
}

// PackNeed is how many more tokens a month's usage must take from packs: what it used beyond the plan's allowance,
// less what packs gave the month already; none without a recorded allowance (unlimited, a trial, no plan).
func PackNeed(used int64, plan *int64, drawn int64) int64 {
	if plan == nil {
		return 0
	}
	return max(used-*plan-drawn, 0)
}

// DrawPacks takes need tokens from packs in their order (the oldest-expiring first), each at most what it has left;
// with too little left it takes everything there is.
func DrawPacks(packs []PackLeft, need int64) []PackDraw {
	var out []PackDraw
	for _, p := range packs {
		if need <= 0 {
			break
		}
		take := min(need, p.Left)
		if take <= 0 {
			continue
		}
		micros := PackMicros(p.Cost, p.Tokens, p.Left) - PackMicros(p.Cost, p.Tokens, p.Left-take)
		out = append(out, PackDraw{ID: p.ID, Tokens: take, Micros: micros})
		need -= take
	}
	return out
}

// AIPackBalance is what a pool's packs hold at a moment: tokens, the cost guard they carry, and the nearest expiry of
// a pack with tokens left (nil without one).
type AIPackBalance struct {
	Tokens, Micros int64
	NextExpiry     *time.Time
}

// openPacks are the pool's packs with tokens left at now, oldest-expiring first; lock takes them FOR UPDATE.
func (q Q) openPacks(ctx context.Context, workspaceID, pool string, now time.Time, lock bool) ([]PackLeft, []time.Time, error) {
	sql := `SELECT checkout_session_id, tokens, tokens - used - revoked, cost_micros, expires_at FROM ai_token_packs
		WHERE workspace_id = $1 AND pool = $2 AND expires_at > $3 AND used + revoked < tokens
		ORDER BY expires_at, created_at, checkout_session_id`
	if lock {
		sql += ` FOR UPDATE`
	}
	rows, err := q.db.Query(ctx, sql, workspaceID, pool, now)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	var packs []PackLeft
	var expiries []time.Time
	for rows.Next() {
		var p PackLeft
		var at time.Time
		if err := rows.Scan(&p.ID, &p.Tokens, &p.Left, &p.Cost, &at); err != nil {
			return nil, nil, err
		}
		packs, expiries = append(packs, p), append(expiries, at)
	}
	return packs, expiries, rows.Err()
}

// AIPackBalance is what the pool's packs hold at now.
func (q Q) AIPackBalance(ctx context.Context, workspaceID, pool string, now time.Time) (AIPackBalance, error) {
	packs, expiries, err := q.openPacks(ctx, workspaceID, pool, now, false)
	var b AIPackBalance
	for i, p := range packs {
		b.Tokens += p.Left
		b.Micros += PackMicros(p.Cost, p.Tokens, p.Left)
		if i == 0 {
			b.NextExpiry = &expiries[0]
		}
	}
	return b, err
}

// SetAIPlanTokens records the plan's allowance of the pool for the month period: usage beyond it is drawn from packs.
func (q Q) SetAIPlanTokens(ctx context.Context, workspaceID, pool, period string, tokens int64, now time.Time) error {
	_, err := q.db.Exec(ctx, `INSERT INTO heidi_usage (workspace_id, period, pool, plan_tokens, updated_at) VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (workspace_id, period, pool) DO UPDATE SET plan_tokens = EXCLUDED.plan_tokens
		WHERE heidi_usage.plan_tokens IS DISTINCT FROM EXCLUDED.plan_tokens`, workspaceID, period, pool, tokens, now)
	return err
}

// drawAIPacks moves the month's usage beyond the plan's allowance onto the pool's open packs, for good (PackNeed,
// DrawPacks). It runs in the transaction that changed the usage, with the usage row locked; the packs are locked too, so
// a refund taking tokens back waits and never takes tokens already spent.
func (q Q) drawAIPacks(ctx context.Context, workspaceID, pool, period string, now time.Time) error {
	var plan *int64
	var used, drawn int64
	err := q.db.QueryRow(ctx, `SELECT plan_tokens, tokens_used, pack_tokens FROM heidi_usage
		WHERE workspace_id = $1 AND period = $2 AND pool = $3`, workspaceID, period, pool).Scan(&plan, &used, &drawn)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	need := PackNeed(used, plan, drawn)
	if need == 0 {
		return nil
	}
	packs, _, err := q.openPacks(ctx, workspaceID, pool, now, true)
	if err != nil {
		return err
	}
	var tokens, micros int64
	for _, d := range DrawPacks(packs, need) {
		if _, err := q.db.Exec(ctx, `UPDATE ai_token_packs SET used = used + $2 WHERE checkout_session_id = $1`, d.ID, d.Tokens); err != nil {
			return fmt.Errorf("draw AI token pack: %w", err)
		}
		tokens, micros = tokens+d.Tokens, micros+d.Micros
	}
	if tokens == 0 {
		return nil
	}
	_, err = q.db.Exec(ctx, `UPDATE heidi_usage SET pack_tokens = pack_tokens + $4, pack_micros = pack_micros + $5
		WHERE workspace_id = $1 AND period = $2 AND pool = $3`, workspaceID, period, pool, tokens, micros)
	return err
}

// AddAITokenPack records a paid pack; false when its Checkout Session was recorded before (Stripe delivers at least
// once, and a refund may have recorded it first).
func (q Q) AddAITokenPack(ctx context.Context, p AITokenPack, now time.Time) (bool, error) {
	tag, err := q.db.Exec(ctx, `INSERT INTO ai_token_packs (checkout_session_id, workspace_id, period, pool, tokens, cost_micros,
		expires_at, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING`,
		p.SessionID, p.WorkspaceID, p.Period, p.Pool, p.Tokens, p.CostMicros, p.ExpiresAt, now)
	return tag.RowsAffected() == 1, err
}

// AITokenPacks is the workspace's packs, the latest first, for its billing page and tests.
func (q Q) AITokenPacks(ctx context.Context, workspaceID string) ([]AITokenPack, error) {
	rows, err := q.db.Query(ctx, `SELECT checkout_session_id, workspace_id, pool, period, tokens, used, revoked, cost_micros, expires_at
		FROM ai_token_packs WHERE workspace_id = $1 ORDER BY created_at DESC, checkout_session_id`, workspaceID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (AITokenPack, error) {
		var p AITokenPack
		err := r.Scan(&p.SessionID, &p.WorkspaceID, &p.Pool, &p.Period, &p.Tokens, &p.Used, &p.Revoked, &p.CostMicros, &p.ExpiresAt)
		return p, err
	})
}

// RevokeAITokenPack takes back up to want of a refunded or charged-back pack's tokens in total: never more than it has
// unused, never less than before. A pack not recorded yet is recorded as p with want taken back, so its late credit adds
// only the rest. revoked is the pack's total taken back; ok is false when nothing changed (or the pack is another
// workspace's).
func (q Q) RevokeAITokenPack(ctx context.Context, p AITokenPack, want int64, now time.Time) (revoked int64, ok bool, err error) {
	err = q.db.QueryRow(ctx, `INSERT INTO ai_token_packs (checkout_session_id, workspace_id, period, pool, tokens, cost_micros,
			expires_at, revoked, revoked_at, created_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
		ON CONFLICT (checkout_session_id) DO UPDATE SET revoked_at = $9,
			revoked = least($8, ai_token_packs.tokens - ai_token_packs.used)
		WHERE ai_token_packs.workspace_id = EXCLUDED.workspace_id
			AND least($8, ai_token_packs.tokens - ai_token_packs.used) > ai_token_packs.revoked
		RETURNING revoked`, p.SessionID, p.WorkspaceID, p.Period, p.Pool, p.Tokens, p.CostMicros, p.ExpiresAt,
		min(max(want, 0), p.Tokens), now).Scan(&revoked)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, false, nil
	}
	return revoked, err == nil, err
}

// AIPackCheckout is what a pack Checkout was opened for (ai_pack_checkouts), recorded before Stripe is asked; the
// webhook credits exactly this.
type AIPackCheckout struct {
	ID, WorkspaceID, OfferID, Pool, Pack string
	Tokens, CostMicros, Amount           int64
	Currency, PriceID, CreatedBy         string
}

func (q Q) InsertAIPackCheckout(ctx context.Context, c AIPackCheckout, now time.Time) error {
	_, err := q.db.Exec(ctx, `INSERT INTO ai_pack_checkouts (id, workspace_id, offer_id, pool, pack, tokens, cost_micros,
		currency, amount, price_id, created_by, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
		c.ID, c.WorkspaceID, c.OfferID, c.Pool, c.Pack, c.Tokens, c.CostMicros, c.Currency, c.Amount, c.PriceID, c.CreatedBy, now)
	return err
}

// AIPackCheckout reads a recorded pack Checkout; ErrNotFound when none has the id.
func (q Q) AIPackCheckout(ctx context.Context, id string) (AIPackCheckout, error) {
	var c AIPackCheckout
	err := q.db.QueryRow(ctx, `SELECT id, workspace_id, offer_id, pool, pack, tokens, cost_micros, currency, amount, price_id, created_by
		FROM ai_pack_checkouts WHERE id = $1`, id).Scan(&c.ID, &c.WorkspaceID, &c.OfferID, &c.Pool, &c.Pack, &c.Tokens,
		&c.CostMicros, &c.Currency, &c.Amount, &c.PriceID, &c.CreatedBy)
	if errors.Is(err, pgx.ErrNoRows) {
		return AIPackCheckout{}, ErrNotFound
	}
	return c, err
}
