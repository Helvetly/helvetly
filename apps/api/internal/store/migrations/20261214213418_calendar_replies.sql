-- +goose Up
-- A client's answer to a session's calendar invitation (accept, decline, maybe), received as an iCalendar REPLY by
-- email. It is the latest answer for the session and stops counting once the session's time changes (a new
-- invitation goes out and asks again).
ALTER TABLE scheduling_occurrences
    ADD COLUMN client_reply text CHECK (client_reply IN ('accepted', 'declined', 'tentative')),
    ADD COLUMN client_reply_at timestamptz,
    ADD COLUMN client_reply_email text CHECK (char_length(client_reply_email) <= 320),
    ADD CONSTRAINT scheduling_occurrences_client_reply_answered_check CHECK ((client_reply IS NULL) = (client_reply_at IS NULL));

-- +goose StatementBegin
CREATE FUNCTION scheduling_occurrences_reply_reset() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.ends_at IS DISTINCT FROM OLD.ends_at THEN
        NEW.client_reply := NULL;
        NEW.client_reply_at := NULL;
        NEW.client_reply_email := NULL;
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER scheduling_occurrences_reply_reset BEFORE UPDATE OF starts_at, ends_at ON scheduling_occurrences
    FOR EACH ROW EXECUTE FUNCTION scheduling_occurrences_reply_reset();

-- Each email Resend received is handled once (its id), whatever the webhook retries.
CREATE TABLE inbound_emails (
    email_id text PRIMARY KEY CHECK (char_length(email_id) <= 100),
    received_at timestamptz NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE inbound_emails;
DROP TRIGGER scheduling_occurrences_reply_reset ON scheduling_occurrences;
DROP FUNCTION scheduling_occurrences_reply_reset();
ALTER TABLE scheduling_occurrences DROP COLUMN client_reply, DROP COLUMN client_reply_at, DROP COLUMN client_reply_email;
