package heidi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

func (s *Service) confirm(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if !s.limit.Allow(r) {
		return auth.Error(429, "rate_limited", "Wait before sending another message.", nil)
	}
	var body struct {
		ConversationID string `json:"conversation_id"`
		ConfirmationID string `json:"confirmation_id"`
		Approved       *bool  `json:"approved"`
		Digest         string `json:"digest"`
	}
	if !s.auth.Decode(w, r, &body) {
		return nil
	}
	if !conversationID.MatchString(body.ConversationID) || body.ConfirmationID == "" || body.Approved == nil {
		return invalid("Send a conversation, confirmation and approval decision.")
	}
	result := turn{Text: "Cancelled. No work was recorded."}
	var dispatch *proposedChange
	appendResult := func(ctx context.Context, q store.Q, t turn) error {
		message := Message{ID: auth.NewID("msg"), Access: accessKey(sess), Role: "assistant", Text: t.Text, Actions: t.Actions, GeneratedBy: t.generatedBy()}
		return q.AppendHeidiMessage(ctx, sess.Workspace.ID, sess.User.ID, body.ConversationID, message.ID, message, s.now())
	}
	err := s.db.Tx(r.Context(), func(q store.Q) error {
		if err := q.LockHeidiConversation(r.Context(), sess.Workspace.ID, sess.User.ID, body.ConversationID, false, s.now()); err != nil {
			return err
		}
		pending, err := q.HeidiConfirmation(r.Context(), sess.Workspace.ID, sess.User.ID, body.ConversationID)
		if errors.Is(err, store.ErrNotFound) {
			return auth.Error(409, "confirmation_consumed", "This confirmation was already answered or does not exist.", nil)
		}
		if err != nil {
			return err
		}
		if pending.ID != body.ConfirmationID || (pending.Kind != "log_entry" && pending.Kind != "workspace_operation") {
			return invalid("This confirmation does not match the pending operation.")
		}
		if !pending.ExpiresAt.After(s.now()) {
			return auth.Error(409, "confirmation_expired", "This confirmation expired. Send the request again.", nil)
		}
		// An approval holds only for exactly what was shown; declining needs no proof.
		if *body.Approved && body.Digest != digest(pending) {
			return auth.Error(409, "confirmation_changed", "This confirmation changed after it was shown. Review it again.", nil)
		}
		if pending.Kind == "workspace_operation" {
			var change proposedChange
			if err := json.Unmarshal(pending.Payload, &change); err != nil {
				return err
			}
			result.Text = "× " + change.Label
			if *body.Approved {
				if !change.available(sess) {
					return auth.Error(403, "forbidden", "Your workspace permissions have changed. Cancel and ask again.", nil)
				}
				dispatch = &change
				// Commit the claim before dispatch. A retry after a lost response cannot issue the write twice.
				result.Text = "Submitted: " + change.Label + ". Check the record if no outcome follows."
			}
		} else if *body.Approved {
			if err := need(sess, "write:engagements"); err != nil {
				return err
			}
			if s.engagements == nil {
				return auth.Error(503, "unavailable", "Engagement assistance is unavailable.", nil)
			}
			var request logRequest
			if err := json.Unmarshal(pending.Payload, &request); err != nil {
				return err
			}
			if _, err = s.engagements.AssistantLog(r.Context(), q, sess, request.EngagementID, request.Quantity, request.Date, request.EngagementUnit, request.Note); err != nil {
				return err
			}
			result.Text = "Recorded " + request.Quantity + " " + request.EngagementUnit + " on **" + md(request.Title) + "**, dated " + request.Date + "."
			result.Statuses = []string{"Recorded engagement entry"}
			result.Actions = []Action{{ID: "open_engagement", EngagementID: request.EngagementID, Label: "Open " + request.Title}}
		}
		if err := q.DeleteHeidiConfirmation(r.Context(), sess.Workspace.ID, sess.User.ID, body.ConversationID, pending.ID); err != nil {
			return err
		}
		if pending.Kind == "log_entry" && *body.Approved {
			if err := s.learn(r.Context(), q, sess, "create_engagement_entry"); err != nil {
				return err
			}
		}
		return appendResult(r.Context(), q, result)
	})
	if err != nil {
		return err
	}
	if dispatch != nil {
		// The member already confirmed; finish the single dispatch and retain its outcome even if the tab disconnects.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), time.Minute)
		defer cancel()
		raw, opErr := s.execute(r.WithContext(confirmed(ctx)), sess, dispatch.Command)
		result.Text = "✓ " + dispatch.Label
		if opErr == nil && dispatch.Command.Issue {
			result.Text = s.issueCredit(r.WithContext(confirmed(ctx)), sess, raw, dispatch.Label)
		} else if opErr == nil && raw != nil {
			var changed bool
			result.Text, changed = bulkReceipt(dispatch.Label, raw)
			if !changed {
				opErr = auth.Error(http.StatusConflict, "operation_not_applied", result.Text, nil)
			}
		}
		if opErr != nil {
			result.Text = "The application could not verify the outcome. Check the record before trying again."
			if status, _, message, ok := auth.Describe(opErr); ok && status < 500 {
				result.Text = message
			}
		}
		if opErr == nil {
			result.Text += s.nextStep(r.WithContext(ctx), sess, body.ConversationID, dispatch.Command)
		}
		saveCtx, stop := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer stop()
		if err := s.db.Tx(saveCtx, func(q store.Q) error {
			if err := q.LockHeidiConversation(saveCtx, sess.Workspace.ID, sess.User.ID, body.ConversationID, false, s.now()); err != nil {
				return err
			}
			if opErr == nil {
				if err := s.learn(saveCtx, q, sess, dispatch.Command.Operation); err != nil {
					return err
				}
			}
			return appendResult(saveCtx, q, result)
		}); err != nil {
			return err
		}
		if opErr != nil {
			return opErr
		}
	}
	_ = writeEvents(&stream{w: w}, result)
	return nil
}

// Bulk handlers return HTTP 200 even when every selected item is skipped.
func bulkReceipt(label string, raw json.RawMessage) (string, bool) {
	var out struct {
		Data struct {
			Updated *int
			Skipped []struct{ ID, Reason string }
		}
	}
	if json.Unmarshal(raw, &out) != nil || out.Data.Updated == nil {
		return label + ": check the record list for the outcome.", false
	}
	text := fmt.Sprintf("%s — updated: %d, skipped: %d.", label, *out.Data.Updated, len(out.Data.Skipped))
	for _, v := range out.Data.Skipped[:min(10, len(out.Data.Skipped))] {
		text += "\n- " + md(v.ID) + ": " + md(v.Reason)
	}
	return text, *out.Data.Updated > 0
}

// issueCredit issues the credit note draft the confirmed step just created. A refused issue (approval, closed period,
// plan) keeps the draft and says exactly why.
func (s *Service) issueCredit(r *http.Request, sess store.Session, created json.RawMessage, label string) string {
	var draft struct{ Data struct{ ID string } }
	if json.Unmarshal(created, &draft) != nil || draft.Data.ID == "" {
		return "✓ " + label + ": the credit note draft was created. Issue it on Invoices → Credit notes."
	}
	res, err := s.dispatch(r, sess, workspaceCommand{Operation: "issue_invoice", Params: map[string]string{"id": draft.Data.ID}}, 256<<10)
	if err != nil {
		reason := "the application could not issue it."
		if status, _, message, ok := auth.Describe(err); ok && status < 500 {
			reason = message
		}
		return "The credit note draft was created but not issued: " + reason
	}
	var issued struct {
		Data struct {
			Number       *string
			Currency     string
			PayableTotal string `json:"payable_total"`
		}
	}
	text := "✓ " + label
	if json.Unmarshal(res.body.Bytes(), &issued) == nil && issued.Data.Number != nil {
		text += ": `" + strings.ReplaceAll(*issued.Data.Number, "`", "") + "`, " + issued.Data.Currency + " " + issued.Data.PayableTotal
	}
	return text
}

// nextSteps offer the logical follow-up of a completed change, in the conversation's language: a question the person
// answers with a yes (requestedWrites reads it as the offer), never an action taken.
var nextSteps = map[string]map[string]string{
	"refund": {"en": "`%s` now has %s to pay back. Once you have sent it, shall I record the refund? Tell me the date and method (bank transfer, cash, card, TWINT).",
		"de": "Bei `%s` sind jetzt %s zurückzuzahlen. Sobald Sie das Geld überwiesen haben: Soll ich die Rückerstattung erfassen? Nennen Sie mir Datum und Zahlungsart (Überweisung, bar, Karte, TWINT).",
		"fr": "`%s` présente maintenant %s à rembourser. Une fois l'argent envoyé, dois-je enregistrer le remboursement ? Indiquez-moi la date et le moyen (virement, espèces, carte, TWINT).",
		"it": "Per `%s` ci sono ora %s da rimborsare. Una volta inviato il denaro, registro il rimborso? Indicami data e metodo (bonifico, contanti, carta, TWINT).",
		"pl": "Do `%s` jest teraz %s do zwrotu. Gdy wyślesz pieniądze, czy zapisać zwrot? Podaj datę i sposób (przelew, gotówka, karta, TWINT)."},
	"issue": {"en": "The draft is ready. Shall I issue it now? It then gets its number and PDF.",
		"de": "Der Entwurf ist bereit. Soll ich ihn jetzt ausstellen? Er erhält dann seine Nummer und sein PDF.",
		"fr": "Le brouillon est prêt. Dois-je l'émettre maintenant ? Il reçoit alors son numéro et son PDF.",
		"it": "La bozza è pronta. La emetto ora? Riceverà il suo numero e il PDF.",
		"pl": "Wersja robocza jest gotowa. Czy wystawić ją teraz? Otrzyma wtedy numer i PDF."},
	"send": {"en": "Shall I send it to the client by email?",
		"de": "Soll ich sie dem Kunden per E-Mail senden?",
		"fr": "Dois-je l'envoyer au client par e-mail ?",
		"it": "La invio al cliente via e-mail?",
		"pl": "Czy wysłać ją klientowi e-mailem?"},
}

func (s *Service) nextStep(r *http.Request, sess store.Session, conversation string, cmd workspaceCommand) string {
	kind := map[string]string{"create_invoice": "issue", "create_debit_note": "issue", "correct_invoice": "issue", "create_credit_note": "issue", "issue_invoice": "send"}[cmd.Operation]
	var args []any
	if cmd.Operation == "create_credit_note" && cmd.Issue {
		kind = ""
		raw, err := s.execute(r, sess, workspaceCommand{Operation: "get_invoice", Params: map[string]string{"id": cmd.Params["id"]}})
		var inv struct {
			Data struct {
				Number    *string
				Currency  string
				RefundDue string `json:"refund_due"`
			}
		}
		if err == nil && json.Unmarshal(raw, &inv) == nil && inv.Data.Number != nil && inv.Data.RefundDue != "" && strings.Trim(inv.Data.RefundDue, "0.") != "" {
			kind, args = "refund", []any{*inv.Data.Number, inv.Data.Currency + " " + inv.Data.RefundDue}
		}
	}
	if kind == "" {
		return ""
	}
	lang := "en"
	if rows, err := s.db.HeidiMessages(r.Context(), sess.Workspace.ID, sess.User.ID, conversation); err == nil {
		for _, raw := range rows {
			var m Message
			if json.Unmarshal(raw, &m) == nil && m.Role == "user" {
				lang = language(m.Text)
			}
		}
	}
	text := nextSteps[kind][lang]
	if text == "" {
		text = nextSteps[kind]["en"]
	}
	return "\n\n" + fmt.Sprintf(text, args...)
}
