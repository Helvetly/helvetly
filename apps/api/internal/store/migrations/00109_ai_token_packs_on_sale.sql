-- AI token packs are sold again, one catalogue per AI pool (Heidi's chat, the automation pool), in the offer on sale
-- (billing.ai_packs of helvetly-v2). A pack feeds only its own pool, lasts 3 months from payment and is spent only
-- beyond the plan's monthly allowance of that pool, oldest-expiring first, across months:
--   ai_token_packs: pool, expires_at, used (tokens drawn so far, for good) and cost_micros (the cost guard its tokens
--     carry). Earlier packs (Heidi's, for the month they were paid in) keep that month as their expiry and get the
--     cost guard the offer's pools carry (0.6 micro-USD a token), so their tokens stay usable.
--   heidi_usage: plan_tokens (the plan's allowance of the month, beyond which packs are drawn; NULL draws nothing),
--     pack_tokens and pack_micros (what packs gave the month).
--   ai_pack_checkouts: what a pack Checkout was opened for, recorded before Stripe is asked.
-- +goose Up
ALTER TABLE ai_token_packs
    ADD COLUMN pool text NOT NULL DEFAULT 'heidi',
    ADD COLUMN expires_at timestamp with time zone,
    ADD COLUMN used bigint NOT NULL DEFAULT 0,
    ADD COLUMN cost_micros bigint NOT NULL DEFAULT 0;
UPDATE ai_token_packs SET expires_at = (to_date(period, 'YYYY-MM') + interval '1 month')::timestamp AT TIME ZONE 'UTC',
    cost_micros = tokens * 3 / 5;
ALTER TABLE ai_token_packs
    ALTER COLUMN expires_at SET NOT NULL,
    ALTER COLUMN pool DROP DEFAULT,
    ADD CONSTRAINT ai_token_packs_pool_check CHECK (pool IN ('heidi', 'automation')),
    ADD CONSTRAINT ai_token_packs_spent_check CHECK (used >= 0 AND used + revoked <= tokens),
    ADD CONSTRAINT ai_token_packs_cost_check CHECK (cost_micros >= 0);
DROP INDEX ai_token_packs_workspace_period;
CREATE INDEX ai_token_packs_open ON ai_token_packs (workspace_id, pool, expires_at);

ALTER TABLE heidi_usage
    ADD COLUMN plan_tokens bigint,
    ADD COLUMN pack_tokens bigint NOT NULL DEFAULT 0,
    ADD COLUMN pack_micros bigint NOT NULL DEFAULT 0,
    ADD CONSTRAINT heidi_usage_packs_check CHECK (pack_tokens >= 0 AND pack_micros >= 0);

CREATE TABLE ai_pack_checkouts (
    id text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    offer_id text NOT NULL,
    pool text NOT NULL CHECK (pool IN ('heidi', 'automation')),
    pack text NOT NULL,
    tokens bigint NOT NULL CHECK (tokens > 0),
    cost_micros bigint NOT NULL CHECK (cost_micros > 0),
    currency text NOT NULL,
    amount bigint NOT NULL CHECK (amount > 0),
    price_id text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL
);
CREATE INDEX ai_pack_checkouts_workspace ON ai_pack_checkouts (workspace_id, created_at);

-- The packs on sale: the same sizes and prices (minor units, VAT included, the same figures in CHF, EUR and USD) for
-- both pools; each raises its pool's cost guard by 0.6 micro-USD a token, as the plans' pools do.
SELECT pg_advisory_xact_lock(hashtextextended('offers', 0));
ALTER TABLE offer_versions DISABLE TRIGGER offer_versions_immutable;
WITH changed AS (
    UPDATE offer_versions v
    SET checksum = c.after_checksum,
        document = jsonb_set(v.document, '{billing,ai_packs}', c.packs)
    FROM (VALUES ('helvetly-v2', 'c60206a12d68604017c6c5a1dbb42b357cf4572384975d74b735fe1e801d5ef7',
        '4bc082124a8205eb326fab61cc0d633822c4a2b19ab0945c3ef472841986def6',
        '{"heidi": [{"id": "small", "tokens": 5000000, "cost_usd_micros": 3000000, "amount_minor": 900},
                    {"id": "medium", "tokens": 15000000, "cost_usd_micros": 9000000, "amount_minor": 2400},
                    {"id": "large", "tokens": 40000000, "cost_usd_micros": 24000000, "amount_minor": 5900}],
          "automation": [{"id": "small", "tokens": 5000000, "cost_usd_micros": 3000000, "amount_minor": 900},
                    {"id": "medium", "tokens": 15000000, "cost_usd_micros": 9000000, "amount_minor": 2400},
                    {"id": "large", "tokens": 40000000, "cost_usd_micros": 24000000, "amount_minor": 5900}]}'::jsonb)
    ) AS c(id, before_checksum, after_checksum, packs)
    WHERE v.id = c.id AND v.checksum = c.before_checksum
    RETURNING v.id, c.before_checksum, v.checksum
)
INSERT INTO offer_audit (actor, action, target, before, after, reason)
SELECT 'migration 00109', 'offer.ai_packs', id,
    jsonb_build_object('offer_id', id, 'checksum', before_checksum),
    jsonb_build_object('offer_id', id, 'checksum', checksum),
    'Sell AI token packs per pool again'
FROM changed;
ALTER TABLE offer_versions ENABLE TRIGGER offer_versions_immutable;

-- +goose Down
SELECT pg_advisory_xact_lock(hashtextextended('offers', 0));
ALTER TABLE offer_versions DISABLE TRIGGER offer_versions_immutable;
UPDATE offer_versions SET checksum = 'c60206a12d68604017c6c5a1dbb42b357cf4572384975d74b735fe1e801d5ef7',
    document = document #- '{billing,ai_packs}'
WHERE id = 'helvetly-v2' AND checksum = '4bc082124a8205eb326fab61cc0d633822c4a2b19ab0945c3ef472841986def6';
ALTER TABLE offer_versions ENABLE TRIGGER offer_versions_immutable;

DROP TABLE ai_pack_checkouts;
ALTER TABLE heidi_usage DROP CONSTRAINT heidi_usage_packs_check,
    DROP COLUMN plan_tokens, DROP COLUMN pack_tokens, DROP COLUMN pack_micros;
DROP INDEX ai_token_packs_open;
CREATE INDEX ai_token_packs_workspace_period ON ai_token_packs USING btree (workspace_id, period);
ALTER TABLE ai_token_packs DROP CONSTRAINT ai_token_packs_pool_check, DROP CONSTRAINT ai_token_packs_spent_check,
    DROP CONSTRAINT ai_token_packs_cost_check,
    DROP COLUMN pool, DROP COLUMN expires_at, DROP COLUMN used, DROP COLUMN cost_micros;
