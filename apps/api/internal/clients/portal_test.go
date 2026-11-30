package clients

import (
	"bytes"
	"context"
	"errors"
	"helvetly.com/api/internal/portalscope"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/config"
	mailer "helvetly.com/api/internal/mail"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/store/storetest"
)

type fakeMailer struct {
	mu   sync.Mutex
	sent []mailer.Message
	err  error
}

func (m *fakeMailer) Send(_ context.Context, msg mailer.Message) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.sent = append(m.sent, msg)
	return m.err
}

func (m *fakeMailer) count() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.sent)
}

func newPortalEnv(t *testing.T) (*env, *fakeMailer) {
	t.Helper()
	t.Parallel()
	st, raw := storetest.New(t)
	discard := slog.New(slog.NewTextHandler(io.Discard, nil))
	a, err := auth.New(config.Config{PublicURL: "https://helvetly.example.com", SecretKey: bytes.Repeat([]byte{7}, 32),
		SessionTTL: time.Hour}, st, discard)
	if err != nil {
		t.Fatal(err)
	}
	files := &fakeStorage{objects: map[string][]byte{}}
	svc := New(st, a, files, discard)
	m := &fakeMailer{}
	svc.SetMailer(m, portalscope.New("https://portal.example.com", st.Q))
	mux := http.NewServeMux()
	a.Register(mux)
	svc.Register(mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return &env{t: t, st: st, srv: srv, files: files, raw: raw}, m
}

// portalClient makes a client with an email, the portal on and a live session; it returns the id and the token.
func (e *env) portalClient(b *browser) (clientID, token string) {
	e.t.Helper()
	c := e.create(b, address("Acme"))
	e.do(b, "PATCH", "/api/v1/clients/"+c.ID, map[string]any{"email": "ana@acme.ch", "portal_enabled": true}, 200, nil)
	token = "tok_" + c.ID
	now := time.Now().UTC()
	if err := e.st.CreatePortalSession(context.Background(), "pss_"+c.ID, token, "csrf", "ana@acme.ch", c.ID, "", b.workspace, false, now, now.Add(time.Hour)); err != nil {
		e.t.Fatal(err)
	}
	return c.ID, token
}

func (e *env) sessionGone(token string) bool {
	e.t.Helper()
	_, err := e.st.PortalSessionByToken(context.Background(), token, time.Now().UTC())
	return errors.Is(err, store.ErrNotFound)
}

func (e *env) portalBackOn(b *browser, clientID string) {
	e.t.Helper()
	e.do(b, "PATCH", "/api/v1/clients/"+clientID, map[string]any{"portal_enabled": true, "email": "ana@acme.ch"}, 200, nil)
}

func TestContactsHaveNoPortalAccess(t *testing.T) {
	e, m := newPortalEnv(t)
	b := e.workspace()
	c := e.create(b, address("Acme"))
	e.do(b, "POST", "/api/v1/clients/"+c.ID+"/contacts", map[string]any{"name": "Ana", "email": "ana@acme.ch", "portal_access": true}, 400, nil)
	if m.count() != 0 {
		t.Fatal("a contact was invited")
	}
}

func TestClientPortalDisabledEndsSessions(t *testing.T) {
	e, _ := newPortalEnv(t)
	b := e.workspace()
	clientID, token := e.portalClient(b)
	if e.sessionGone(token) {
		t.Fatal("session should be live")
	}
	e.do(b, "PATCH", "/api/v1/clients/"+clientID, map[string]any{"portal_enabled": false}, 200, nil)
	e.portalBackOn(b, clientID)
	if !e.sessionGone(token) {
		t.Fatal("session survived the client switch off")
	}
}

func TestClientDeleteEndsSessions(t *testing.T) {
	e, _ := newPortalEnv(t)
	b := e.workspace()
	clientID, token := e.portalClient(b)
	e.do(b, "DELETE", "/api/v1/clients/"+clientID, nil, 204, nil)
	if !e.sessionGone(token) {
		t.Fatal("session survived client delete")
	}
}

func TestClientEmailChangeEndsSessions(t *testing.T) {
	e, _ := newPortalEnv(t)
	b := e.workspace()
	clientID, token := e.portalClient(b)
	path := "/api/v1/clients/" + clientID
	e.do(b, "PATCH", path, map[string]any{"email": "ANA@acme.ch", "billing_email": "books@acme.ch"}, 200, nil) // same login
	if e.sessionGone(token) {
		t.Fatal("session ended without a login change")
	}
	e.do(b, "PATCH", path, map[string]any{"email": "ana@other.ch"}, 200, nil)
	e.portalBackOn(b, clientID)
	if !e.sessionGone(token) {
		t.Fatal("session survived an address change")
	}
}

// Turning a client's portal on (at creation, later, with a new address or in bulk) emails nobody: a member sends the
// invitation by hand.
func TestEnablingThePortalSendsNothing(t *testing.T) {
	e, m := newPortalEnv(t)
	b := e.workspace()
	body := address("New customer")
	body["portal_enabled"], body["billing_email"] = true, "books@example.test"
	if c := e.create(b, body); !c.PortalEnabled || c.PortalInvitedAt != nil {
		t.Fatalf("created: %+v", c)
	}
	c := e.create(b, address("Acme"))
	path := "/api/v1/clients/" + c.ID
	e.do(b, "PATCH", path, map[string]any{"billing_email": "books@acme.ch", "portal_enabled": true}, 200, nil)
	e.do(b, "PATCH", path, map[string]any{"email": "ana@acme.ch"}, 200, nil) // a new login while on
	e.do(b, "PATCH", path, map[string]any{"portal_enabled": false}, 200, nil)
	e.do(b, "POST", "/api/v1/clients/bulk", map[string]any{"ids": []string{c.ID}, "action": "enable_portal"}, 200, nil)
	if err := e.st.SetPortalOff(context.Background(), b.workspace, true); err != nil {
		t.Fatal(err)
	}
	if err := e.st.SetPortalOff(context.Background(), b.workspace, false); err != nil { // the whole portal back on
		t.Fatal(err)
	}
	if got := e.client(b, c.ID); m.count() != 0 || !got.PortalEnabled || got.PortalInvitedAt != nil {
		t.Fatalf("mails = %+v, client = %+v", m.sent, got)
	}
}

func TestNoMailerNoInvite(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	c := e.create(b, address("Acme"))
	var out struct{ Data store.Client }
	e.do(b, "PATCH", "/api/v1/clients/"+c.ID, map[string]any{"email": "ana@acme.ch", "portal_enabled": true}, 200, &out)
	if out.Data.PortalInvitedAt != nil {
		t.Fatal("invite recorded without a mailer")
	}
}

func TestSendPortalInvite(t *testing.T) {
	e, m := newPortalEnv(t)
	b := e.workspace()
	c := e.create(b, address("Acme"))
	path := "/api/v1/clients/" + c.ID + "/portal-invitation"
	e.fails(b, "POST", path, nil, 409, "portal_off")
	e.do(b, "PATCH", "/api/v1/clients/"+c.ID, map[string]any{"portal_enabled": true, "email": "ana@acme.ch"}, 200, nil)
	e.do(b, "PATCH", "/api/v1/clients/"+c.ID, map[string]any{"email": nil}, 200, nil) // the address removed later
	e.fails(b, "POST", path, nil, 409, "no_portal_address")
	e.do(b, "PATCH", "/api/v1/clients/"+c.ID, map[string]any{"email": "ana@acme.ch"}, 200, nil)
	if m.count() != 0 {
		t.Fatalf("sent before asked: %+v", m.sent)
	}
	var out struct{ Data store.Client }
	e.do(b, "POST", path, nil, 200, &out)
	if m.count() != 1 || m.sent[0].To[0] != "ana@acme.ch" || !strings.Contains(m.sent[0].Text, "https://portal.example.com/w/acme/") ||
		out.Data.PortalInvitedAt == nil {
		t.Fatalf("mails = %+v, invited = %v", m.sent, out.Data.PortalInvitedAt)
	}
	if out.Data.PortalSignedInAt != nil {
		t.Fatal("signed in before any sign-in")
	}
	e.do(b, "POST", path, nil, 200, nil) // again
	if m.count() != 2 {
		t.Fatalf("mails = %d", m.count())
	}
	m.err = errors.New("smtp down")
	e.do(b, "POST", path, nil, 502, nil)
	e.do(b, "POST", "/api/v1/clients/cli_missing/portal-invitation", nil, 404, nil)
	other := e.workspace()
	e.do(other, "POST", path, nil, 404, nil) // another workspace's client
}

func TestResendWithoutMailer(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	c := e.create(b, address("Acme"))
	e.do(b, "PATCH", "/api/v1/clients/"+c.ID, map[string]any{"email": "ana@acme.ch", "portal_enabled": true}, 200, nil)
	e.do(b, "POST", "/api/v1/clients/"+c.ID+"/portal-invitation", nil, 503, nil)
}

// With the whole portal off, a client's switch still saves, but an invitation is refused; on again, it goes.
func TestNoInviteWhilePortalOff(t *testing.T) {
	e, m := newPortalEnv(t)
	b := e.workspace()
	if err := e.st.SetPortalOff(context.Background(), b.workspace, true); err != nil {
		t.Fatal(err)
	}
	c := e.create(b, address("Acme"))
	var out struct{ Data store.Client }
	e.do(b, "PATCH", "/api/v1/clients/"+c.ID, map[string]any{"email": "ana@acme.ch", "portal_enabled": true}, 200, &out)
	if !out.Data.PortalEnabled {
		t.Fatal("switch not saved")
	}
	path := "/api/v1/clients/" + c.ID + "/portal-invitation"
	e.fails(b, "POST", path, nil, 409, "portal_closed")
	e.fails(b, "POST", "/api/v1/clients/bulk", map[string]any{"ids": []string{c.ID}, "action": "invite_portal"}, 409, "portal_closed")
	if err := e.st.SetPortalOff(context.Background(), b.workspace, false); err != nil {
		t.Fatal(err)
	}
	if m.count() != 0 {
		t.Fatalf("mails = %+v", m.sent)
	}
	e.do(b, "POST", path, nil, 200, nil)
	if m.count() != 1 {
		t.Fatalf("mails = %+v", m.sent)
	}
}

// Turning the portal on needs an email or a billing email for the client to sign in with; one already on keeps
// working when its address is removed later (sending the invitation says what is missing).
func TestPortalNeedsAnAddress(t *testing.T) {
	e, m := newPortalEnv(t)
	b := e.workspace()
	withAddress := func(name string, extra map[string]any) map[string]any {
		body := address(name)
		for k, v := range extra {
			body[k] = v
		}
		return body
	}
	for _, tc := range []struct {
		name   string
		body   map[string]any
		status int
	}{
		{"no address", map[string]any{"portal_enabled": true}, 409},
		{"blank email", map[string]any{"portal_enabled": true, "email": " "}, 409},
		{"email", map[string]any{"portal_enabled": true, "email": "ana@acme.ch"}, 201},
		{"billing email", map[string]any{"portal_enabled": true, "billing_email": "books@acme.ch"}, 201},
		{"portal off", map[string]any{"portal_enabled": false}, 201},
	} {
		t.Run("create "+tc.name, func(t *testing.T) {
			if tc.status == 409 {
				e.fails(b, "POST", "/api/v1/clients", withAddress(tc.name, tc.body), 409, "no_portal_address")
				return
			}
			e.create(b, withAddress(tc.name, tc.body))
		})
	}

	c := e.create(b, address("Later"))
	path := "/api/v1/clients/" + c.ID
	for _, tc := range []struct {
		name   string
		body   map[string]any
		status int
	}{
		{"turned on without an address", map[string]any{"portal_enabled": true}, 409},
		{"turned on with a billing email", map[string]any{"portal_enabled": true, "billing_email": "books@later.ch"}, 200},
		{"its address removed while on", map[string]any{"billing_email": nil}, 200},
		{"another change while on", map[string]any{"note": "x"}, 200},
	} {
		t.Run("update "+tc.name, func(t *testing.T) {
			if tc.status == 409 {
				e.fails(b, "PATCH", path, tc.body, 409, "no_portal_address")
				return
			}
			e.do(b, "PATCH", path, tc.body, tc.status, nil)
		})
	}
	if got := e.client(b, c.ID); !got.PortalEnabled || got.BillingEmail != nil {
		t.Fatalf("client = %+v", got)
	}
	if m.count() != 0 {
		t.Fatalf("mails = %d", m.count())
	}
}

func TestBulkPortalEnable(t *testing.T) {
	e, mail := newPortalEnv(t)
	b := e.workspace()
	newClient := func(owner *browser, name, field, email string) string {
		body := address(name)
		body[field] = email
		return e.create(owner, body).ID
	}
	first := newClient(b, "First", "email", "first@example.com")
	billing := newClient(b, "Billing", "billing_email", "billing@example.com")
	alreadyOn, _ := e.portalClient(b)
	missing := e.create(b, address("Missing")).ID
	unselected := newClient(b, "Unselected", "email", "unselected@example.com")
	foreignOwner := e.workspace()
	foreign := newClient(foreignOwner, "Foreign", "email", "foreign@example.com")
	trashed := newClient(b, "Trashed", "email", "trashed@example.com")
	e.do(b, "DELETE", "/api/v1/clients/"+trashed, nil, 204, nil)

	body := map[string]any{"action": "enable_portal", "ids": []string{first, billing, first, alreadyOn, missing, foreign, trashed}}
	type response struct{ Data bulkPortalResult }
	var responses [2]response
	var wg sync.WaitGroup
	for i := range responses {
		wg.Go(func() { e.do(b, "POST", "/api/v1/clients/bulk", body, 200, &responses[i]) })
	}
	wg.Wait()
	if responses[0].Data.Updated+responses[1].Data.Updated != 2 || responses[0].Data.MissingEmail != 1 || responses[1].Data.MissingEmail != 1 {
		t.Fatalf("overlapping selections: %+v", responses)
	}
	for _, id := range []string{first, billing, alreadyOn} {
		if !e.client(b, id).PortalEnabled {
			t.Fatalf("portal off for %s", id)
		}
	}
	if e.client(b, missing).PortalEnabled || e.client(b, unselected).PortalEnabled || e.client(foreignOwner, foreign).PortalEnabled {
		t.Fatal("unintended portal access")
	}
	if mail.count() != 0 {
		t.Fatalf("enabling sent mail: %+v", mail.sent)
	}
}

func TestBulkPortalDisable(t *testing.T) {
	e, mail := newPortalEnv(t)
	b := e.workspace()
	selected, token := e.portalClient(b)
	_, otherToken := e.portalClient(b)
	foreign, foreignToken := e.portalClient(e.workspace())
	body := map[string]any{"action": "disable_portal", "ids": []string{selected, foreign}}
	var out struct{ Data bulkPortalResult }
	e.do(b, "POST", "/api/v1/clients/bulk", body, 200, &out)
	if out.Data.Updated != 1 || e.client(b, selected).PortalEnabled || mail.count() != 0 {
		t.Fatalf("disable: %+v, mails %d", out, mail.count())
	}
	e.do(b, "POST", "/api/v1/clients/bulk", body, 200, &out)
	if out.Data.Updated != 0 {
		t.Fatalf("repeat disable: %+v", out)
	}
	e.portalBackOn(b, selected)
	if !e.sessionGone(token) || e.sessionGone(otherToken) || e.sessionGone(foreignToken) {
		t.Fatal("only the selected client's original session should end")
	}
}

// The bulk invitation goes to each selected client of this workspace whose portal is on and who has an address, and
// reports the rest; a failed delivery is counted, not fatal.
func TestBulkPortalInvite(t *testing.T) {
	e, mail := newPortalEnv(t)
	b := e.workspace()
	on, _ := e.portalClient(b)
	billing := e.create(b, map[string]any{"name": "Billing", "portal_enabled": true, "billing_email": "books@example.com"}).ID
	noEmail, _ := e.portalClient(b)
	e.do(b, "PATCH", "/api/v1/clients/"+noEmail, map[string]any{"email": nil}, 200, nil)
	off := e.create(b, map[string]any{"name": "Off", "email": "off@example.com"}).ID
	foreign, _ := e.portalClient(e.workspace())
	body := map[string]any{"action": "invite_portal", "ids": []string{on, billing, on, noEmail, off, foreign, "cli_missing"}}
	var out struct{ Data bulkInviteResult }
	e.do(b, "POST", "/api/v1/clients/bulk", body, 200, &out)
	if out.Data != (bulkInviteResult{Sent: 2, MissingEmail: 1, PortalOff: 1}) {
		t.Fatalf("result: %+v", out.Data)
	}
	recipients := map[string]int{}
	for _, m := range mail.sent {
		recipients[m.To[0]]++
	}
	if len(mail.sent) != 2 || recipients["ana@acme.ch"] != 1 || recipients["books@example.com"] != 1 {
		t.Fatalf("recipients: %v", recipients)
	}
	if e.client(b, on).PortalInvitedAt == nil || e.client(b, billing).PortalInvitedAt == nil || e.client(b, off).PortalInvitedAt != nil {
		t.Fatal("invitation times not recorded")
	}
	mail.err = errors.New("smtp down")
	e.do(b, "POST", "/api/v1/clients/bulk", map[string]any{"action": "invite_portal", "ids": []string{on}}, 200, &out)
	if out.Data != (bulkInviteResult{Failed: 1}) {
		t.Fatalf("failed delivery: %+v", out.Data)
	}
}
