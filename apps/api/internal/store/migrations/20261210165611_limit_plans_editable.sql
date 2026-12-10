-- +goose Up
-- A plan's limits change without a new offer: limit_plans is the live value of each plan's feature and limit, edited
-- in place (an operator's UPDATE applies at once, to every workspace on that offer). Publishing a new offer stays
-- what changes prices; the offer document's records are the values it was published with.
DROP TRIGGER limit_plans_immutable ON limit_plans;
DROP TRIGGER limit_plans_no_truncate ON limit_plans;
DROP TRIGGER limit_plans_published_now ON limit_plans;
DROP FUNCTION limit_plans_published_now();

-- +goose Down
-- +goose StatementBegin
CREATE FUNCTION limit_plans_published_now() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    -- Values join an offer only in the transaction that publishes it.
    IF NOT EXISTS (SELECT 1 FROM offer_versions WHERE id = NEW.offer_id AND published_at = now()) THEN
        RAISE EXCEPTION 'limit_plans of a published offer are immutable: publish a new version';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER limit_plans_immutable BEFORE DELETE OR UPDATE ON limit_plans FOR EACH ROW EXECUTE FUNCTION offers_immutable();
CREATE TRIGGER limit_plans_no_truncate BEFORE TRUNCATE ON limit_plans FOR EACH STATEMENT EXECUTE FUNCTION offers_immutable();
CREATE TRIGGER limit_plans_published_now BEFORE INSERT ON limit_plans FOR EACH ROW EXECUTE FUNCTION limit_plans_published_now();
