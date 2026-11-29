-- Correct the two code-enforced guards in the shipped offers. Their IDs, prices and
-- entitlements used for admission stay the same. No custom offer document is rewritten.
-- +goose Up
SELECT pg_advisory_xact_lock(hashtextextended('offers', 0));

UPDATE limits SET scope = 'workspace_pool' WHERE key = 'ai_concurrency';

ALTER TABLE offer_versions DISABLE TRIGGER offer_versions_immutable;
ALTER TABLE limit_plans DISABLE TRIGGER limit_plans_immutable;

WITH corrected AS (
    SELECT v.id, v.checksum AS previous_checksum, c.new_checksum,
        jsonb_agg(
            CASE r.record->>'key'
                WHEN 'ai_concurrency' THEN jsonb_set(r.record, '{scope}', '"workspace_pool"')
                WHEN 'ai_import_batch_max_usd_micros' THEN jsonb_set(r.record, '{values}', (
                    SELECT jsonb_object_agg(p.plan, jsonb_set(p.value, '{value}', '5000000'))
                    FROM jsonb_each(r.record->'values') AS p(plan, value)
                ))
                ELSE r.record
            END ORDER BY r.position
        ) AS records
    FROM offer_versions v
    JOIN (VALUES
        ('helvetly-v1', 'ccdbb2c996dafb353d3d6b28b33ca785e22dbf6a63ad01717c55ffab95c477c2', '730667988b5f2ad44aa20871034bd75f751051454ec0bbc066332a8c4593f630'),
        ('helvetly-v2', '070ed184950760ace7879c66ed260a4098e558b09139b3d1d84d7ca9acf007fc', '26eef5d12789e1b8fdc7095729a001d93b21f8e29db667911e00620525e2d2d0')
    ) AS c(id, previous_checksum, new_checksum) ON c.id = v.id AND c.previous_checksum = v.checksum
    CROSS JOIN LATERAL jsonb_array_elements(v.document->'records') WITH ORDINALITY AS r(record, position)
    GROUP BY v.id, v.checksum, c.new_checksum
), updated AS (
    UPDATE offer_versions v SET document = jsonb_set(v.document, '{records}', c.records), checksum = c.new_checksum
    FROM corrected c WHERE v.id = c.id
    RETURNING v.id, c.previous_checksum, v.checksum
), plan_values AS (
    UPDATE limit_plans p SET value = 5000000
    FROM updated u WHERE p.offer_id = u.id AND p.limit_key = 'ai_import_batch_max_usd_micros'
)
INSERT INTO offer_audit (actor, action, target, before, after, reason)
SELECT 'migration 00107', 'offer.correct_guards', id,
    jsonb_build_object('offer_id', id, 'checksum', previous_checksum),
    jsonb_build_object('offer_id', id, 'checksum', checksum),
    'Document the enforced USD 5 import batch guard and one in-flight call per workspace and pool'
FROM updated;

ALTER TABLE limit_plans ENABLE TRIGGER limit_plans_immutable;
ALTER TABLE offer_versions ENABLE TRIGGER offer_versions_immutable;

-- +goose Down
SELECT pg_advisory_xact_lock(hashtextextended('offers', 0));
UPDATE limits SET scope = 'workspace' WHERE key = 'ai_concurrency';

ALTER TABLE offer_versions DISABLE TRIGGER offer_versions_immutable;
ALTER TABLE limit_plans DISABLE TRIGGER limit_plans_immutable;

WITH restored AS (
    SELECT v.id, c.old_checksum,
        jsonb_agg(
            CASE r.record->>'key'
                WHEN 'ai_concurrency' THEN jsonb_set(r.record, '{scope}', '"workspace"')
                WHEN 'ai_import_batch_max_usd_micros' THEN jsonb_set(r.record, '{values}', (
                    SELECT jsonb_object_agg(p.plan, jsonb_set(p.value, '{value}', '1000000'))
                    FROM jsonb_each(r.record->'values') AS p(plan, value)
                ))
                ELSE r.record
            END ORDER BY r.position
        ) AS records
    FROM offer_versions v
    JOIN (VALUES
        ('helvetly-v1', '730667988b5f2ad44aa20871034bd75f751051454ec0bbc066332a8c4593f630', 'ccdbb2c996dafb353d3d6b28b33ca785e22dbf6a63ad01717c55ffab95c477c2'),
        ('helvetly-v2', '26eef5d12789e1b8fdc7095729a001d93b21f8e29db667911e00620525e2d2d0', '070ed184950760ace7879c66ed260a4098e558b09139b3d1d84d7ca9acf007fc')
    ) AS c(id, corrected_checksum, old_checksum) ON c.id = v.id AND c.corrected_checksum = v.checksum
    CROSS JOIN LATERAL jsonb_array_elements(v.document->'records') WITH ORDINALITY AS r(record, position)
    GROUP BY v.id, c.old_checksum
), updated AS (
    UPDATE offer_versions v SET document = jsonb_set(v.document, '{records}', r.records), checksum = r.old_checksum
    FROM restored r WHERE v.id = r.id
    RETURNING v.id
)
UPDATE limit_plans p SET value = 1000000
FROM updated u WHERE p.offer_id = u.id AND p.limit_key = 'ai_import_batch_max_usd_micros';

ALTER TABLE limit_plans ENABLE TRIGGER limit_plans_immutable;
ALTER TABLE offer_versions ENABLE TRIGGER offer_versions_immutable;
