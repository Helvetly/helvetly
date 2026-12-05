-- +goose Up
-- +goose StatementBegin
CREATE FUNCTION guard_legacy_invoice_counter() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (SELECT private_numbering_only FROM workspaces WHERE id = NEW.workspace_id FOR SHARE) THEN
        RAISE EXCEPTION 'Private numbering is required for this workspace' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER guard_legacy_invoice_counter BEFORE INSERT OR UPDATE ON invoice_counters
    FOR EACH ROW EXECUTE FUNCTION guard_legacy_invoice_counter();

-- +goose Down
DROP TRIGGER guard_legacy_invoice_counter ON invoice_counters;
DROP FUNCTION guard_legacy_invoice_counter();
