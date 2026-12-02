package portal

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"

	"helvetly.com/api/internal/apimessages"
	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/emailtemplate"
	"helvetly.com/api/internal/invoices"
	"helvetly.com/api/internal/store"
)

const preferencesPath = "/api/v1/public/portal/preferences"

func (s *Service) registerPreferences(handle func(string, handler)) {
	handle("GET "+preferencesPath, s.getPreferences)
	handle("PUT "+preferencesPath, s.putPreferences)
}

// portalLanguages are the portal's interface languages.
var portalLanguages = append([]string{"en"}, apimessages.Languages...)

var errEmailLanguageClientOnly = auth.Error(http.StatusForbidden, "forbidden",
	"Only the client's own sign-in can change the language of its emails.", nil)

// preferences: the login's own interface language (null: the browser's), and the client's language of emails and
// new documents (its own, else the business's), which a participant's session neither reads nor changes.
type preferences struct {
	PortalLanguage *string `json:"portal_language"`
	EmailLanguage  *string `json:"email_language"`
}

func (s *Service) getPreferences(w http.ResponseWriter, r *http.Request, sess store.PortalSession) error {
	p, err := s.preferences(r.Context(), sess)
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, p)
	return nil
}

func (s *Service) preferences(ctx context.Context, sess store.PortalSession) (preferences, error) {
	var p preferences
	lang, err := s.db.Q.PortalLanguage(ctx, sess.ClientID, sess.Email)
	if err != nil {
		return p, err
	}
	if lang != "" {
		p.PortalLanguage = &lang
	}
	if sess.ParticipantID != "" {
		return p, nil
	}
	c, err := s.db.Q.Client(ctx, sess.Workspace.ID, sess.ClientID)
	if err != nil {
		return p, err
	}
	if c.Language == nil {
		def, err := invoices.DocumentLanguage(ctx, s.db.Q, sess.Workspace.ID)
		if err != nil {
			return p, err
		}
		c.Language = &def
	}
	p.EmailLanguage = c.Language
	return p, nil
}

// putPreferences changes the fields sent: portal_language (null clears it) and, for the client's own session,
// email_language, which is the client's language of emails and new documents (audited as the client's choice).
func (s *Service) putPreferences(w http.ResponseWriter, r *http.Request, sess store.PortalSession) error {
	var body map[string]json.RawMessage
	if !s.auth.Decode(w, r, &body) {
		return nil
	}
	fields := map[string]string{}
	var portal, email *string
	if raw, ok := body["portal_language"]; ok {
		if err := json.Unmarshal(raw, &portal); err != nil || (portal != nil && !slices.Contains(portalLanguages, *portal)) {
			fields["portal_language"] = "Choose a language."
		}
	}
	if raw, ok := body["email_language"]; ok {
		if sess.ParticipantID != "" {
			return errEmailLanguageClientOnly
		}
		if err := json.Unmarshal(raw, &email); err != nil || email == nil || !slices.Contains(emailtemplate.Languages, *email) {
			fields["email_language"] = "Choose a language."
		}
	}
	if len(fields) > 0 {
		return auth.Error(http.StatusUnprocessableEntity, "validation_failed", "Check the highlighted fields.", map[string]any{"fields": fields})
	}
	err := s.db.Tx(r.Context(), func(q store.Q) error {
		now := s.now()
		if _, ok := body["portal_language"]; ok {
			if err := q.SetPortalLanguage(r.Context(), sess.Workspace.ID, sess.ClientID, sess.Email, deref(portal), now); err != nil {
				return err
			}
		}
		if email == nil {
			return nil
		}
		before, err := q.SetClientLanguageFromPortal(r.Context(), sess.Workspace.ID, sess.ClientID, *email, now)
		if err != nil || before == *email {
			return err
		}
		payload, err := json.Marshal(map[string]string{"client_id": sess.ClientID, "client_name": sess.ClientName,
			"from": before, "to": *email, "email": sess.Email})
		if err != nil {
			return err
		}
		return q.LogEvent(r.Context(), store.FinancialEvent{WorkspaceID: sess.Workspace.ID, Kind: "portal.email_language_chosen",
			SubjectType: "client", SubjectID: sess.ClientID, At: now, Payload: payload})
	})
	if err != nil {
		return err
	}
	return s.getPreferences(w, r, sess)
}
