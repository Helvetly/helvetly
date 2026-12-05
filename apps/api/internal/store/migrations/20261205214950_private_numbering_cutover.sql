-- +goose Up
ALTER TABLE workspaces ADD COLUMN private_numbering_only boolean NOT NULL DEFAULT false;

-- +goose StatementBegin
CREATE FUNCTION guard_legacy_invoice_number() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.number IS NULL OR (TG_OP = 'UPDATE' AND NEW.number IS NOT DISTINCT FROM OLD.number
        AND NEW.workspace_id = OLD.workspace_id) THEN
        RETURN NEW;
    END IF;
    IF (SELECT private_numbering_only FROM workspaces WHERE id = NEW.workspace_id FOR SHARE) THEN
        RAISE EXCEPTION 'Private numbering is required for this workspace' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER guard_legacy_invoice_number BEFORE INSERT OR UPDATE OF number, workspace_id ON invoices
    FOR EACH ROW EXECUTE FUNCTION guard_legacy_invoice_number();

-- +goose Down
ALTER TABLE workspaces ADD CHECK (NOT private_numbering_only);
DROP TRIGGER guard_legacy_invoice_number ON invoices;
DROP FUNCTION guard_legacy_invoice_number();
ALTER TABLE workspaces DROP COLUMN private_numbering_only;
