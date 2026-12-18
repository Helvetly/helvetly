package invoices

import (
	"context"
	"image/png"
	"net/http"
	"strings"
	"testing"

	"helvetly.com/api/internal/store"
)

func TestReplyAddress(t *testing.T) {
	office, billing := "office@muster.ch", "billing@muster.ch"
	for _, c := range []struct {
		name string
		own  *string
		set  Settings
		want string
	}{
		{"the workspace's reply address", &office, Settings{Seller: Seller{Party: store.Party{Email: &billing}}}, office},
		{"else the company email", nil, Settings{Seller: Seller{Party: store.Party{Email: &billing}}}, billing},
		{"else the member", nil, Settings{}, "ana@muster.ch"},
	} {
		if got := replyAddress(c.own, c.set, "ana@muster.ch"); got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
}

func TestMailBrandAndReplyTo(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	blank := e.workspace()
	got, err := e.svc.MailBrand(ctx, blank.workspace)
	if err != nil || got.Name != "Acme" || got.Workspace != "Acme" || got.ReplyTo != "" || got.LogoPath != "" || !strings.HasSuffix(got.Owner, "@example.com") ||
		got.Language != "de" || len(got.Address) != 0 {
		t.Fatalf("no seller details: %+v, %v", got, err)
	}

	b, client := e.ready()
	got, err = e.svc.MailBrand(ctx, b.workspace)
	if err != nil || got.Name != "Muster GmbH" || got.Workspace != "Acme" || got.ReplyTo != "billing@muster.ch" || got.Email != "billing@muster.ch" ||
		got.VAT != "CHE-109.322.551 MWST" || strings.Join(got.Address, "|") != "Bahnhofstrasse 1|8001 Zürich" {
		t.Fatalf("seller details: %+v, %v", got, err)
	}
	inv := e.issued(b, client, nil)
	draft := func() string {
		var out struct {
			Data struct {
				ReplyTo string `json:"reply_to"`
			}
		}
		e.do(b, "GET", "/api/v1/invoices/"+inv.ID+"/email", nil, http.StatusOK, &out)
		return out.Data.ReplyTo
	}
	if r := draft(); r != "billing@muster.ch" {
		t.Fatalf("draft reply-to %q", r)
	}

	office := "office@muster.ch" // the workspace's reply address (Settings → Workspace, tested in internal/workspaces)
	if err := e.st.SetWorkspaceReplyTo(ctx, b.workspace, &office); err != nil {
		t.Fatal(err)
	}
	if got, _ = e.svc.MailBrand(ctx, b.workspace); got.ReplyTo != "office@muster.ch" || draft() != "office@muster.ch" {
		t.Fatalf("reply address: brand %q, draft %q", got.ReplyTo, draft())
	}
	// cleared, and no company email: the member who sends
	if err := e.st.SetWorkspaceReplyTo(ctx, b.workspace, nil); err != nil {
		t.Fatal(err)
	}
	e.do(b, "PUT", "/api/v1/invoice-settings", map[string]any{"seller": map[string]any{"email": nil}}, http.StatusOK, nil)
	if got, _ = e.svc.MailBrand(ctx, b.workspace); got.ReplyTo != "" || !strings.HasSuffix(draft(), "@example.com") {
		t.Fatalf("fallback: brand %q, draft %q", got.ReplyTo, draft())
	}
}

func TestEmailLogo(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	b := e.workspace()
	if resp, body := e.upload(b, "logo.png", pngOf(200, 100)); resp.StatusCode != http.StatusOK {
		t.Fatalf("upload: %d %s", resp.StatusCode, body)
	}
	set, err := loadSettings(ctx, e.st.Q, b.workspace)
	if err != nil || set.LogoFileID == nil {
		t.Fatalf("document logo %v, %v", set.LogoFileID, err)
	}
	brand, err := e.svc.MailBrand(ctx, b.workspace)
	if err != nil || brand.LogoPath != "" {
		t.Fatalf("only a document logo: logo path %q, %v; want none, the name alone heads the email", brand.LogoPath, err)
	}

	workspaceLogo := "wlg_1"
	e.files.objects[store.WorkspaceLogoKey(b.workspace, workspaceLogo)] = pngOf(128, 128)
	if err := e.st.SetWorkspaceLogoID(ctx, b.workspace, &workspaceLogo); err != nil {
		t.Fatal(err)
	}
	brand, err = e.svc.MailBrand(ctx, b.workspace)
	if err != nil || brand.LogoPath != emailLogoPath+b.workspace+"/"+workspaceLogo {
		t.Fatalf("logo path %q, %v; want the workspace logo", brand.LogoPath, err)
	}
	noRedirect := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	for _, c := range []struct {
		path string
		want int
	}{
		{brand.LogoPath, http.StatusOK}, // no session: mail clients carry none
		{emailLogoPath + b.workspace + "/" + *set.LogoFileID, http.StatusNotFound},
		{emailLogoPath + b.workspace + "/wlg_other", http.StatusNotFound},
		{emailLogoPath + "wsp_nope/" + workspaceLogo, http.StatusNotFound},
	} {
		resp, err := noRedirect.Get(e.srv.URL + c.path)
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode != c.want {
			t.Errorf("%s: %d, want %d", c.path, resp.StatusCode, c.want)
		}
		if c.want == http.StatusOK {
			cfg, err := png.DecodeConfig(resp.Body)
			if err != nil || cfg.Width != 44 || cfg.Height != 44 {
				t.Errorf("email logo %dx%d, %v; want 44x44", cfg.Width, cfg.Height, err)
			}
		}
		resp.Body.Close()
	}
}

// A US business gives its EIN (stored as NN-NNNNNNN) and its email signs with it; a Swiss one keeps its UID check.
func TestSellerEIN(t *testing.T) {
	e := newEnv(t)
	b, _ := e.ready()
	e.do(b, "PUT", "/api/v1/invoice-settings", map[string]any{"vat_registered": false,
		"seller": map[string]any{"country": "US", "vat_number": "123456789"}}, http.StatusOK, nil)
	got, err := e.svc.MailBrand(context.Background(), b.workspace)
	if err != nil || got.VAT != "EIN 12-3456789" {
		t.Fatalf("brand VAT %q, %v", got.VAT, err)
	}
	e.do(b, "PUT", "/api/v1/invoice-settings", map[string]any{"seller": map[string]any{"vat_number": "CHE-109.322.551"}},
		http.StatusUnprocessableEntity, nil)
	e.do(b, "PUT", "/api/v1/invoice-settings", map[string]any{"seller": map[string]any{"country": "CH", "vat_number": "12-3456789"}},
		http.StatusUnprocessableEntity, nil)
}
