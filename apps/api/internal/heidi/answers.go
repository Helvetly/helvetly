package heidi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/engagements"
	"helvetly.com/api/internal/imports"
	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
)

func md(s string) string {
	return strings.NewReplacer("\\", "\\\\", "|", "\\|", "\n", " ", "\r", " ", "*", "\\*", "[", "\\[", "]", "\\]", "`", "\\`").Replace(s)
}
func textValue(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func importForm(sess store.Session) *Form {
	kinds := imports.Offered(func(resource string) bool { return permissions.Allows(sess.Role, sess.Scopes, "write:"+resource) })
	if len(kinds) == 0 {
		return nil
	}
	return &Form{ID: auth.NewID("frm"), Question: "What do the files contain?", Intent: "import", Fields: []Field{{Kind: "choice", Name: "kind", Label: "Import as", Options: kinds}}}
}

func (s *Service) answer(ctx context.Context, q store.Q, sess store.Session, conversation, message string, hasFiles bool) (turn, error) {
	if pending, err := q.HeidiConfirmation(ctx, sess.Workspace.ID, sess.User.ID, conversation); err == nil && pending.ExpiresAt.After(s.now()) {
		// Only a workspace operation is proposed; anything else stored by an older version is stale.
		current := false
		if pending.Kind == "workspace_operation" {
			var change proposedChange
			if err := json.Unmarshal(pending.Payload, &change); err != nil {
				return turn{}, err
			}
			current = change.available(sess)
		}
		if current {
			return turn{}, auth.Error(409, "confirmation_pending", "Answer the pending confirmation before sending another message.", nil)
		}
		// A proposal made with old permissions is no longer reviewable. Let the member start a fresh turn.
		if err := q.DeleteHeidiConfirmation(ctx, sess.Workspace.ID, sess.User.ID, conversation, pending.ID); err != nil {
			return turn{}, err
		}
	} else if err != nil && !errors.Is(err, store.ErrNotFound) {
		return turn{}, err
	}
	// Every message goes to the model, which decides what the person wants; "Import as: …" is the import form's own
	// answer (heidi-form), never typed by the person.
	if !hasFiles && strings.HasPrefix(strings.ToLower(message), "import as:") {
		return turn{Text: "Review the records in the import on that page. Nothing is created until you choose Import."}, nil
	}
	return turn{Provider: true}, nil
}

