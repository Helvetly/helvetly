-- Enable token creation for Basic in the shipped offers, including earlier Basic subscriptions.
-- Keeping the offer IDs preserves the Stripe prices and existing workspace assignments.
-- +goose Up
SELECT pg_advisory_xact_lock(hashtextextended('offers', 0));

ALTER TABLE offer_versions DISABLE TRIGGER offer_versions_immutable;
ALTER TABLE limit_plans DISABLE TRIGGER limit_plans_immutable;

WITH changed AS (
    UPDATE offer_versions v
    SET checksum = c.after_checksum,
        document = v.document || jsonb_build_object(
            'records', (SELECT jsonb_agg(CASE WHEN r.record->>'key' = 'api_access'
                THEN jsonb_set(r.record, '{values,basic,state}', '"enabled"')
                ELSE r.record END ORDER BY r.position)
                FROM jsonb_array_elements(v.document->'records') WITH ORDINALITY AS r(record, position)),
            'public_pricing', (v.document->'public_pricing') || jsonb_build_object(
                'internal_only_keys', (v.document #> '{public_pricing,internal_only_keys}') - 'api_access',
                'comparison_rows', (v.document #> '{public_pricing,comparison_rows}') ||
                    '[{"key":"api_access","label_en":"API tokens and MCP","feature_keys":["api_access"],"limit_keys":[]}]'::jsonb
            )
        )
    FROM (VALUES
        ('helvetly-v1', '730667988b5f2ad44aa20871034bd75f751051454ec0bbc066332a8c4593f630', '1a723d6233607cd07a61e993098bcbde3ece48878f66024a64d3af36f167a2ea'),
        ('helvetly-v2', '26eef5d12789e1b8fdc7095729a001d93b21f8e29db667911e00620525e2d2d0', 'c60206a12d68604017c6c5a1dbb42b357cf4572384975d74b735fe1e801d5ef7')
    ) AS c(id, before_checksum, after_checksum)
    WHERE v.id = c.id AND v.checksum = c.before_checksum
    RETURNING v.id, c.before_checksum, v.checksum
), plan_values AS (
    UPDATE limit_plans p SET state = 'enabled'
    FROM changed v WHERE p.offer_id = v.id AND p.plan_id = 'basic' AND p.limit_key = 'api_access'
)
INSERT INTO offer_audit (actor, action, target, before, after, reason)
SELECT 'migration 00108', 'offer.api_from_basic', id,
    jsonb_build_object('offer_id', id, 'checksum', before_checksum),
    jsonb_build_object('offer_id', id, 'checksum', checksum),
    'Enable new API tokens on Basic and include API tokens and MCP in the public comparison'
FROM changed;

ALTER TABLE limit_plans ENABLE TRIGGER limit_plans_immutable;
ALTER TABLE offer_versions ENABLE TRIGGER offer_versions_immutable;

-- +goose Down
SELECT pg_advisory_xact_lock(hashtextextended('offers', 0));

ALTER TABLE offer_versions DISABLE TRIGGER offer_versions_immutable;
ALTER TABLE limit_plans DISABLE TRIGGER limit_plans_immutable;

WITH changed AS (
    UPDATE offer_versions v
    SET checksum = c.before_checksum,
        document = v.document || jsonb_build_object(
            'records', (SELECT jsonb_agg(CASE WHEN r.record->>'key' = 'api_access'
                THEN jsonb_set(r.record, '{values,basic,state}', '"disabled"')
                ELSE r.record END ORDER BY r.position)
                FROM jsonb_array_elements(v.document->'records') WITH ORDINALITY AS r(record, position)),
            'public_pricing', (v.document->'public_pricing') || jsonb_build_object(
                'internal_only_keys', jsonb_insert(v.document #> '{public_pricing,internal_only_keys}', '{3}', '"api_access"'),
                'comparison_rows', (v.document #> '{public_pricing,comparison_rows}') - (-1)
            )
        )
    FROM (VALUES
        ('helvetly-v1', '730667988b5f2ad44aa20871034bd75f751051454ec0bbc066332a8c4593f630', '1a723d6233607cd07a61e993098bcbde3ece48878f66024a64d3af36f167a2ea'),
        ('helvetly-v2', '26eef5d12789e1b8fdc7095729a001d93b21f8e29db667911e00620525e2d2d0', 'c60206a12d68604017c6c5a1dbb42b357cf4572384975d74b735fe1e801d5ef7')
    ) AS c(id, before_checksum, after_checksum)
    WHERE v.id = c.id AND v.checksum = c.after_checksum
    RETURNING v.id
)
UPDATE limit_plans p SET state = 'disabled'
FROM changed v WHERE p.offer_id = v.id AND p.plan_id = 'basic' AND p.limit_key = 'api_access';

ALTER TABLE limit_plans ENABLE TRIGGER limit_plans_immutable;
ALTER TABLE offer_versions ENABLE TRIGGER offer_versions_immutable;
