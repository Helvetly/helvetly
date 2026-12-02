package clients

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"

	"helvetly.com/api/internal/auth"
	mailer "helvetly.com/api/internal/mail"
	"helvetly.com/api/internal/store"
)

// Mailer is what the portal invitation needs of internal/mail.
type Mailer interface {
	Send(ctx context.Context, m mailer.Message) error
}

// PortalURLs is where a workspace's clients sign in (internal/portalscope).
type PortalURLs interface {
	CanonicalURL(ctx context.Context, ws store.Workspace) (string, error)
}

// SetMailer lets members send portal invitations; without one, sending answers mail_unavailable.
func (s *Service) SetMailer(m Mailer, urls PortalURLs) { s.mail, s.portalURLs = m, urls }

// PortalLogin is the address a client signs in to the portal with: its email, else its billing email ("" for none).
func PortalLogin(c store.Client) string {
	for _, a := range []*string{c.Email, c.BillingEmail} {
		if a != nil && *a != "" {
			return strings.ToLower(*a)
		}
	}
	return ""
}

type bulkPortalResult struct {
	Updated      int `json:"updated"`
	MissingEmail int `json:"missing_email"`
}

// bulkPortal turns the selected clients' portal on or off; turning it on sends nobody an invitation (bulkInvite does).
func (s *Service) bulkPortal(ctx context.Context, sess store.Session, ids []string, enable bool) (bulkPortalResult, error) {
	var result bulkPortalResult
	err := s.db.Tx(ctx, func(q store.Q) error {
		if enable {
			if err := q.RequireFeature(ctx, sess.Workspace.ID, store.FeatureClientPortal); err != nil {
				return err
			}
			off, err := q.LockPortalOff(ctx, sess.Workspace.ID)
			if err != nil {
				return err
			}
			if off {
				return errPortalClosed
			}
		}
		clients, err := q.LockClientsChangingPortal(ctx, sess.Workspace.ID, ids, enable)
		if err != nil {
			return err
		}
		changed := make([]string, 0, len(clients))
		for _, client := range clients {
			if enable && PortalLogin(client) == "" {
				result.MissingEmail++
				continue
			}
			changed = append(changed, client.ID)
		}
		result.Updated = len(changed)
		if len(changed) == 0 {
			return nil
		}
		return q.SetClientsPortal(ctx, sess.Workspace.ID, changed, enable, s.now())
	})
	if err != nil {
		return bulkPortalResult{}, err
	}
	return result, nil
}

type bulkInviteResult struct {
	Sent         int `json:"sent"`
	MissingEmail int `json:"missing_email"`
	PortalOff    int `json:"portal_off"` // selected clients whose portal is off
	Failed       int `json:"failed"`
}

// bulkInvite sends the portal invitation to each selected client whose portal is on and who has a login email.
func (s *Service) bulkInvite(ctx context.Context, sess store.Session, ids []string) (bulkInviteResult, error) {
	var result bulkInviteResult
	if err := s.db.RequireFeature(ctx, sess.Workspace.ID, store.FeatureClientPortal); err != nil {
		return result, err
	}
	if err := s.canInvite(ctx, sess); err != nil {
		return result, err
	}
	var invitations []store.Client
	for _, id := range slices.Compact(slices.Sorted(slices.Values(ids))) {
		c, err := s.db.Q.Client(ctx, sess.Workspace.ID, id)
		switch {
		case errors.Is(err, store.ErrNotFound):
			continue
		case err != nil:
			return result, err
		case !c.PortalEnabled:
			result.PortalOff++
		case PortalLogin(c) == "":
			result.MissingEmail++
		default:
			invitations = append(invitations, c)
		}
	}
	// Invitations being sent go out even if the browser disconnects. Bound simultaneous mail deliveries.
	ctx = context.WithoutCancel(ctx)
	var mu sync.Mutex
	var workers sync.WaitGroup
	jobs := make(chan store.Client)
	for range min(4, len(invitations)) {
		workers.Go(func() {
			for c := range jobs {
				err := s.sendPortalInvite(ctx, sess, c)
				if err != nil {
					s.log.WarnContext(ctx, "portal invitation not sent", "client", c.ID, "error", err)
				}
				mu.Lock()
				if err != nil {
					result.Failed++
				} else {
					result.Sent++
				}
				mu.Unlock()
			}
		})
	}
	for _, c := range invitations {
		jobs <- c
	}
	close(jobs)
	workers.Wait()
	return result, nil
}

// canInvite refuses an invitation while the whole portal is off or email is not set up.
func (s *Service) canInvite(ctx context.Context, sess store.Session) error {
	off, err := s.db.Q.PortalOff(ctx, sess.Workspace.ID)
	switch {
	case err != nil:
		return err
	case off:
		return errPortalClosed
	case s.mail == nil:
		return errNoMailer
	}
	return nil
}

var (
	errPortalOff     = auth.Error(http.StatusConflict, "portal_off", "Turn the client portal on first.", nil)
	errPortalClosed  = auth.Error(http.StatusConflict, "portal_closed", "The client portal is off for the whole workspace. Turn it on in Settings first.", nil)
	errNoPortalLogin = auth.Error(http.StatusConflict, "no_portal_address", "Add an email to let this client sign in.", nil)
	errNoMailer      = auth.Error(http.StatusServiceUnavailable, "mail_unavailable", "Email is not set up, so the invitation cannot be sent.", nil)
	errInviteFailed  = auth.Error(http.StatusBadGateway, "mail_failed", "The invitation could not be sent. Try again in a moment.", nil)
)

// sendPortalInvitation sends the client the portal invitation on request (POST /clients/{id}/portal-invitation).
func (s *Service) sendPortalInvitation(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	c, err := s.db.Q.Client(r.Context(), sess.Workspace.ID, r.PathValue("id"))
	if err != nil {
		return err
	}
	if !c.PortalEnabled {
		return errPortalOff
	}
	if err := s.canInvite(r.Context(), sess); err != nil {
		return err
	}
	if PortalLogin(c) == "" {
		return errNoPortalLogin
	}
	if err := s.sendPortalInvite(r.Context(), sess, c); err != nil {
		s.log.WarnContext(r.Context(), "portal invitation not sent", "client", c.ID, "error", err)
		return errInviteFailed
	}
	return s.get(w, r, sess)
}

// sendPortalInvite mails the invitation to the client's portal address and records when.
func (s *Service) sendPortalInvite(ctx context.Context, sess store.Session, c store.Client) error {
	to := PortalLogin(c)
	link, err := s.portalURLs.CanonicalURL(ctx, sess.Workspace)
	if err != nil {
		return fmt.Errorf("portal address: %w", err)
	}
	if err := s.mail.Send(ctx, portalInvite(sess.Workspace, c, to, link)); err != nil {
		return fmt.Errorf("send portal invitation: %w", err)
	}
	if err := s.db.Q.MarkPortalInvited(ctx, c.ID, s.now()); err != nil {
		return fmt.Errorf("record portal invitation: %w", err)
	}
	return nil
}

// clientInviteWords: the client's invitation in its language (lead, action, fine print, subject after the
// business's name, title before it).
var clientInviteWords = map[string][5]string{
	"en": {"Use the portal to find your invoices, engagements and shared documents.", "Open the client portal",
		"Enter this email address on the portal and we’ll send you a one-time sign-in code.", " invited you to their client portal", "Your client portal at "},
	"de": {"Im Portal finden Sie Ihre Rechnungen, Aufträge und die Dokumente, die mit Ihnen geteilt wurden.", "Kundenportal öffnen",
		"Geben Sie diese E-Mail-Adresse im Portal ein, und wir senden Ihnen einen einmaligen Anmeldecode.", " hat Sie zu seinem Kundenportal eingeladen", "Ihr Kundenportal bei "},
	"fr": {"Dans le portail, vous trouvez vos factures, vos mandats et les documents partagés avec vous.", "Ouvrir le portail client",
		"Saisissez cette adresse e-mail sur le portail et nous vous enverrons un code de connexion unique.", " vous a invité sur son portail client", "Votre portail client chez "},
	"it": {"Nel portale trova le sue fatture, i suoi incarichi e i documenti condivisi con lei.", "Apri il portale clienti",
		"Inserisca questo indirizzo e-mail nel portale e le invieremo un codice di accesso monouso.", " l’ha invitata al suo portale clienti", "Il suo portale clienti presso "},
}

// inviteLanguage is the client's language when the invitations have words for it, else English.
func inviteLanguage(c store.Client) string {
	if c.Language != nil && clientInviteWords[*c.Language][0] != "" {
		return *c.Language
	}
	return "en"
}

// portalInvite is the client's invitation to the workspace's portal at link, in the client's language.
func portalInvite(ws store.Workspace, c store.Client, to, link string) mailer.Message {
	lang := inviteLanguage(c)
	w := clientInviteWords[lang]
	l := mailer.NewLetter(lang).Greeting(c.GreetingName()).Lead(w[0]).Action(w[1], link).FinePrint(w[2])
	return mailer.Message{Workspace: ws.ID, Language: lang, To: []string{to}, Subject: ws.Name + w[3],
		Text: l.Text(), HTML: mailer.Title(w[4]+ws.Name) + l.HTML()}
}

// sendParticipantInvitation sends a participant the portal invitation on request
// (POST /clients/{id}/contacts/{contact_id}/portal-invitation): their own access, the client's and the workspace's on.
func (s *Service) sendParticipantInvitation(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	c, err := s.db.Q.Client(r.Context(), sess.Workspace.ID, r.PathValue("id"))
	if err != nil {
		return err
	}
	p := c.Participant(new(r.PathValue("contact_id")))
	switch {
	case p == nil:
		return store.ErrNotFound
	case !c.PortalEnabled || !p.PortalEnabled:
		return errPortalOff
	}
	if err := s.canInvite(r.Context(), sess); err != nil {
		return err
	}
	if p.Email == nil || *p.Email == "" {
		return errNoPortalLogin
	}
	link, err := s.portalURLs.CanonicalURL(r.Context(), sess.Workspace)
	if err == nil {
		err = s.mail.Send(context.WithoutCancel(r.Context()), participantInvite(sess.Workspace, c, *p, link))
	}
	if err == nil {
		err = s.db.Q.MarkParticipantInvited(r.Context(), p.ID, s.now())
	}
	if err != nil {
		s.log.WarnContext(r.Context(), "participant invitation not sent", "client", c.ID, "error", err)
		return errInviteFailed
	}
	out, err := s.db.Q.Contact(r.Context(), c.ID, p.ID)
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, data(out))
	return nil
}

// participantWords: the participant's invitation in the client's language.
var participantWords = map[string][5]string{
	"en": {"Use the portal to see your sessions and the documents shared with you.", "Open the portal",
		"Enter this email address on the portal and we’ll send you a one-time sign-in code.", " invited you to their portal", "Your portal at "},
	"de": {"Im Portal sehen Sie Ihre Termine und die Dokumente, die mit Ihnen geteilt wurden.", "Portal öffnen",
		"Geben Sie diese E-Mail-Adresse im Portal ein, und wir senden Ihnen einen einmaligen Anmeldecode.", " hat Sie zu seinem Portal eingeladen", "Ihr Portal bei "},
	"fr": {"Dans le portail, vous voyez vos séances et les documents partagés avec vous.", "Ouvrir le portail",
		"Saisissez cette adresse e-mail sur le portail et nous vous enverrons un code de connexion unique.", " vous a invité sur son portail", "Votre portail chez "},
	"it": {"Nel portale vede le sue sessioni e i documenti condivisi con lei.", "Apri il portale",
		"Inserisca questo indirizzo e-mail nel portale e le invieremo un codice di accesso monouso.", " l’ha invitata al suo portale", "Il suo portale presso "},
}

// participantInvite is a participant's invitation to the workspace's portal at link, from the business (Branded).
func participantInvite(ws store.Workspace, c store.Client, p store.Contact, link string) mailer.Message {
	lang := inviteLanguage(c)
	w := participantWords[lang]
	l := mailer.NewLetter(lang).Greeting(p.Name).Lead(w[0]).Action(w[1], link).FinePrint(w[2])
	return mailer.Message{Workspace: ws.ID, Language: lang, To: []string{*p.Email}, Subject: ws.Name + w[3],
		Text: l.Text(), HTML: mailer.Title(w[4]+ws.Name) + l.HTML()}
}
