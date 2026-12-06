package invitations

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"testing"

	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/store/storetest"
)

func TestPrivateWorkspaceMembership(t *testing.T) {
	st, _ := storetest.NewPrivate(t)
	e := testEnv(t, st, true)
	owner := e.join(e.newWorkspace(), "owner", "private-owner@example.com")
	guest := e.outsider("private-member@example.com")
	invite := e.invite(owner, "private-member@example.com", "member")
	if !invite.EmailSent {
		t.Fatal("private invitation was not mailed")
	}

	status, body, cookies := e.do(guest, http.MethodPost, "/api/v1/invitations/accept", map[string]string{"token": tokenOf(t, invite.URL)})
	if status != http.StatusOK {
		t.Fatalf("accept: %d %s", status, body)
	}
	var session struct {
		CSRF string `json:"csrf_token"`
	}
	if err := json.Unmarshal(body, &session); err != nil || session.CSRF == "" {
		t.Fatalf("invited session: %v", err)
	}
	for _, cookie := range cookies {
		if cookie.Name == "helvetly_session" {
			guest.token = cookie.Value
		}
	}
	guest.csrf = session.CSRF
	var workspaces struct {
		Data []struct {
			ID, Role string
			Current  bool
		}
	}
	raw := e.want(guest, http.MethodGet, "/api/v1/session/workspaces", nil, http.StatusOK, "")
	if err := json.Unmarshal(raw, &workspaces); err != nil || len(workspaces.Data) != 2 {
		t.Fatalf("invited workspaces: %v %s", err, raw)
	}
	var current string
	for _, workspace := range workspaces.Data {
		if workspace.Current && workspace.Role == "member" {
			current = workspace.ID
		}
	}
	if current != owner.workspace {
		t.Fatalf("unexpected current workspace: %q", current)
	}
	preview := "/api/v1/invitations/preview?token=" + tokenOf(t, invite.URL)
	if data := e.want(guest, http.MethodGet, preview, nil, http.StatusOK, ""); !bytes.Contains(data, []byte(`"status":"accepted"`)) {
		t.Fatalf("the invitee could not reopen their accepted link: %s", data)
	}
	if data := e.want(owner, http.MethodGet, preview, nil, http.StatusOK, ""); !bytes.Contains(data, []byte(`"status":"used"`)) {
		t.Fatalf("the invitation appears reusable to another user: %s", data)
	}

	user, err := st.UserByEmail(t.Context(), "private-member@example.com")
	if err != nil {
		t.Fatal(err)
	}
	target := "/api/v1/members/" + user.ID
	e.want(guest, http.MethodPatch, target, map[string]string{"role": "admin"}, http.StatusForbidden, "forbidden")
	e.want(owner, http.MethodPatch, target, map[string]string{"role": "admin"}, http.StatusOK, "")

	const record, revision = "00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"
	author, err := st.UserByEmail(t.Context(), "private-owner@example.com")
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := st.AddPrivateRevision(t.Context(), owner.workspace, author.ID, record, revision, bytes.Repeat([]byte{2}, 4427), "expenses"); err != nil || !ok {
		t.Fatalf("create encrypted revision: %t %v", ok, err)
	}
	if ok, err := st.GrantPrivateRevision(t.Context(), owner.workspace, author.ID, record, revision, user.ID, "expenses", bytes.Repeat([]byte{2}, 6432)); err != nil || !ok {
		t.Fatalf("create encrypted grant: %t %v", ok, err)
	}
	e.want(owner, http.MethodDelete, target, nil, http.StatusNoContent, "")
	e.want(guest, http.MethodGet, "/api/v1/session", nil, http.StatusUnauthorized, "unauthenticated")
	if _, err := st.GrantedPrivateRevision(t.Context(), owner.workspace, user.ID, record, revision, "expenses"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("removed user's grant remained available: %v", err)
	}
}
