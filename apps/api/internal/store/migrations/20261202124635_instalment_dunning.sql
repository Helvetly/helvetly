-- Instalments are dunned like any invoice: each open instalment of a schedule runs the dunning steps from its own due
-- date, so a notice names its instalment (seq, 0 = the whole invoice). The separate instalment reminders go: their
-- days become dunning steps of the workspaces that use instalments, and instalments.remind_before_days and
-- remind_after_days leave the settings (instalments.reminders_enabled stays: the steps run for instalments too).
--   * Dunning never set up (no steps saved, not on): its steps become the reminders' days, a note before the due date
--     (remind_before_days, when > 0), a reminder after it on the first of remind_after_days and one after the previous
--     for each further one, on the same days (each counted from the one sent before, so a late start never sends two at
--     once). Neither: reminders off.
--   * Dunning set up: its steps stay. Without a note before the due date, the reminders' one is put first and the
--     notices sent so far move one step on with their steps (not with a notice from before titles were stored, whose
--     title follows its step: then the note is left out).
-- Reminders already sent stay in reminder_log and count as the steps up to their day (dunning.load), never sent again.
-- +goose Up
ALTER TABLE dunning_notices DROP CONSTRAINT dunning_notices_pkey,
    ADD COLUMN seq integer NOT NULL DEFAULT 0 CONSTRAINT dunning_notices_seq_check CHECK (seq >= 0);

-- +goose StatementBegin
DO $$
DECLARE
    r record;
    inst jsonb;
    dun jsonb;
    steps jsonb;
    before_days int;
    after_days int[];
    d int;
    prev int;
    step jsonb := '{"name": null, "fee": "0.00", "qr_bill": true}';
BEGIN
    FOR r IN SELECT workspace_id, settings FROM invoice_settings FOR UPDATE LOOP
        inst := COALESCE(r.settings->'instalments', '{}');
        dun := COALESCE(r.settings->'dunning', '{}');
        before_days := LEAST(COALESCE((inst->>'remind_before_days')::int, 5), 30);
        after_days := CASE WHEN jsonb_typeof(inst->'remind_after_days') = 'array'
            THEN ARRAY(SELECT x::int FROM jsonb_array_elements_text(inst->'remind_after_days') x ORDER BY 1)
            ELSE ARRAY[3, 10] END;
        IF COALESCE((inst->>'reminders_enabled')::boolean, true) AND (
            EXISTS (SELECT 1 FROM invoices i WHERE i.workspace_id = r.workspace_id AND (i.instalment_interval IS NOT NULL OR i.plan_id IS NOT NULL))
            OR EXISTS (SELECT 1 FROM instalment_plans p WHERE p.workspace_id = r.workspace_id)) THEN
            IF NOT (dun ? 'steps' OR dun ? 'levels') AND NOT COALESCE((dun->>'enabled')::boolean, false) THEN
                steps := '[]';
                IF before_days > 0 THEN
                    steps := steps || (step || jsonb_build_object('timing', 'before_due', 'days', before_days));
                END IF;
                prev := 0;
                FOREACH d IN ARRAY after_days LOOP
                    steps := steps || (step || CASE WHEN prev = 0 THEN jsonb_build_object('timing', 'after_due', 'days', d)
                        ELSE jsonb_build_object('timing', 'after_previous', 'days', d - prev) END);
                    prev := d;
                END LOOP;
                IF jsonb_array_length(steps) = 0 THEN
                    inst := inst || '{"reminders_enabled": false}';
                ELSE
                    dun := dun || jsonb_build_object('steps', steps);
                END IF;
            ELSIF before_days > 0 AND NOT (dun ? 'levels' AND NOT dun ? 'steps') THEN
                steps := COALESCE(dun->'steps', jsonb_build_array(step || '{"timing": "after_due", "days": 10}',
                    step || '{"timing": "after_previous", "days": 10}', step || '{"timing": "after_previous", "days": 10}'));
                IF jsonb_array_length(steps) < 10
                    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(steps) s WHERE s->>'timing' = 'before_due')
                    AND NOT EXISTS (SELECT 1 FROM dunning_notices n WHERE n.workspace_id = r.workspace_id AND (n.title IS NULL OR n.levels >= 10)) THEN
                    dun := dun || jsonb_build_object('steps',
                        jsonb_build_array(step || jsonb_build_object('timing', 'before_due', 'days', before_days)) || steps);
                    UPDATE dunning_notices SET level = level + 1, levels = levels + 1 WHERE workspace_id = r.workspace_id;
                END IF;
            END IF;
        END IF;
        UPDATE invoice_settings SET settings = r.settings || jsonb_build_object(
                'instalments', inst - 'remind_before_days' - 'remind_after_days', 'dunning', dun)
            WHERE workspace_id = r.workspace_id;
    END LOOP;
END
$$;
-- +goose StatementEnd

ALTER TABLE dunning_notices ADD CONSTRAINT dunning_notices_pkey PRIMARY KEY (invoice_id, seq, level);

-- +goose Down
DELETE FROM dunning_notices WHERE seq > 0;
ALTER TABLE dunning_notices DROP CONSTRAINT dunning_notices_pkey, DROP COLUMN seq,
    ADD CONSTRAINT dunning_notices_pkey PRIMARY KEY (invoice_id, level);
