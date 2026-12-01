package templates

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

func TestAITypesCatalogue(t *testing.T) {
	kinds := []string{"", "contract", "consent", "power_of_attorney"}
	groups := []string{"agreements", "letters", "policies", "records", "other"}
	seen := map[string]bool{}
	for _, ty := range aiTypes {
		switch {
		case seen[ty.ID]:
			t.Errorf("%s twice", ty.ID)
		case !slices.Contains(kinds, ty.Kind) || !slices.Contains(groups, ty.Group):
			t.Errorf("%s: kind %q, group %q", ty.ID, ty.Kind, ty.Group)
		case !strings.Contains(ty.Outline, ": ") && ty.ID != "other":
			t.Errorf("%s: the outline names the document, then its points: %q", ty.ID, ty.Outline)
		}
		seen[ty.ID] = true
	}
	for _, id := range []string{"contract", "proposal", "engagement_letter", "nda", "terms", "privacy_policy", "client_letter",
		"payment_reminder", "termination_letter", "power_of_attorney", "consent_form", "meeting_minutes", "report", "certificate",
		"invoice_cover_letter", "other"} {
		if !seen[id] {
			t.Errorf("no type %s", id)
		}
	}

	e := newEnv(t, false)
	b := e.workspace()
	var out struct {
		Data struct {
			Types []map[string]any
			Law   struct{ Default struct{ Code string } }
		}
	}
	e.do(b, "GET", "/api/v1/documents/ai/types", nil, http.StatusOK, &out)
	if len(out.Data.Types) != len(aiTypes) || out.Data.Types[0]["outline"] != nil || out.Data.Law.Default.Code == "" {
		t.Fatalf("listed: %+v", out.Data)
	}
}

// company: a company client with a participant, as the client people model keeps them.
func (e *env) company(b *browser) (clientID, participantID string) {
	e.t.Helper()
	ctx, now := context.Background(), time.Now()
	clientID, participantID = auth.NewID("cli"), auth.NewID("con")
	if err := e.st.CreateClient(ctx, b.workspace, clientID, map[string]any{"name": "Müller AG", "is_company": true,
		"email": "info@mueller.ch", "street": "Seestrasse", "street_number": "1", "zip": "8000", "city": "Zürich", "country": "CH"}, now); err != nil {
		e.t.Fatal(err)
	}
	if err := e.st.CreateContact(ctx, b.workspace, clientID, auth.NewID("con"), map[string]any{"name": "Hans Müller", "roles": []string{"contact"}}, true, now); err != nil {
		e.t.Fatal(err)
	}
	if err := e.st.CreateContact(ctx, b.workspace, clientID, participantID, map[string]any{"name": "Eva Keller", "roles": []string{"participant"}}, false, now); err != nil {
		e.t.Fatal(err)
	}
	return clientID, participantID
}

func (e *env) aiDraft(b *browser, body obj) writtenOut {
	e.t.Helper()
	var out struct{ Data writtenOut }
	e.do(b, "POST", "/api/v1/documents/ai/drafts", body, http.StatusOK, &out)
	return out.Data
}

func TestAIDocumentDraft(t *testing.T) {
	e := newEnv(t, false)
	b := e.workspace()
	e.consent(b, true)
	model := e.withWriter(nil, answer("Geheimhaltungsvereinbarung", "Zwischen den Parteien.",
		[2]string{"Vertragsstrafe", "Bei Verletzung CHF 1'200.00, sonst CHF 9'999.00 bis 15.01.2027, ab 31.12.2030 verfallen."},
		[2]string{"Kontakt", "Fragen an eva@example.org oder hans.muster@example.ch."}))
	clientID, participantID := e.company(b)
	pdf := e.document(b, samplePDF(t, 1), "application/pdf")
	text := e.document(b, []byte("Our letters always open with a short thank-you."), "text/plain")

	got := e.aiDraft(b, obj{"type": "nda", "language": "de", "description": "NDA für das Projekt Atlas, Strafe CHF 1'200.00, Frist 15.01.2027, Kontakt eva@example.org",
		"clients": []obj{{"client_id": clientID, "participant_id": participantID}}, "reference_ids": []string{pdf, text}})

	r := model.last()
	for _, want := range []string{"<facts>", "client 1.name: Müller AG", "client 1.kind: company", "client 1.participant: Eva Keller",
		"client 1.contact: Hans Müller", "<law>\ngoverning law: ", "<description>\nNDA für das Projekt Atlas",
		"<reference>\nOur letters always open with a short thank-you.\n</reference>"} {
		if !strings.Contains(r.Message, want) {
			t.Errorf("message lacks %q:\n%s", want, r.Message)
		}
	}
	for _, want := range []string{"Write in German", "a non-disclosure agreement. Cover these points", "a signature block",
		"Cite a statute only from its list", "follow their structure, tone and wording"} {
		if !strings.Contains(r.Instructions, want) {
			t.Errorf("instructions lack %q:\n%s", want, r.Instructions)
		}
	}
	if len(r.Files) != 1 || !bytes.HasPrefix(r.Files[0].Bytes, []byte("%PDF")) {
		t.Errorf("the PDF reference is attached: %d files", len(r.Files))
	}
	if n := e.count(`SELECT count(*) FROM ai_calls WHERE workspace_id = $1 AND pool = 'automation' AND kind = 'document'`, b.workspace); n != 1 {
		t.Fatalf("automation pool calls: %d", n)
	}

	kinds := map[string][]string{}
	for _, w := range got.Warnings {
		kinds[w.Kind] = append(kinds[w.Kind], w.Text)
	}
	// what the description gave stays, the rest is flagged or removed
	if fmt.Sprint(kinds["amount"]) != "[CHF 9'999.00]" || fmt.Sprint(kinds["date"]) != "[31.12.2030]" ||
		fmt.Sprint(kinds["personal_data"]) != "[hans.muster@example.ch]" {
		t.Fatalf("warnings: %+v", kinds)
	}
	if body := got.Clauses[1].Body; body != "Fragen an eva@example.org oder […]." {
		t.Fatalf("redacted: %s", body)
	}

	// regenerating sends the reviewed draft and the change asked for
	e.aiDraft(b, obj{"type": "nda", "language": "de", "description": "NDA", "change": "Kürzer, bitte.",
		"draft": obj{"title": "NDA", "intro": "", "clauses": []obj{{"heading": "Zweck", "body": "Atlas."}}}})
	if msg := model.last().Message; !strings.Contains(msg, "<change>\nKürzer, bitte.\n</change>") || !strings.Contains(msg, `"heading":"Zweck"`) ||
		!strings.Contains(model.last().Instructions, "only the change asked for") {
		t.Fatalf("change request:\n%s", msg)
	}
	// a letter has no law and no signature block
	e.aiDraft(b, obj{"type": "client_letter", "language": "en", "description": "Thank them for the year."})
	if r := model.last(); strings.Contains(r.Message, "<law>") || strings.Contains(r.Instructions, "signature block") || len(r.Files) != 0 {
		t.Fatalf("letter request: %s\n%s", r.Instructions, r.Message)
	}
}

func TestAIDocumentRefusals(t *testing.T) {
	e := newEnv(t, false)
	b := e.workspace()
	path := "/api/v1/documents/ai/drafts"
	ok := obj{"type": "report", "language": "en", "description": "Quarterly report."}
	if got := e.fail(b, "POST", path, ok, http.StatusServiceUnavailable); got.Code != "ai_unavailable" {
		t.Fatalf("no model: %+v", got)
	}
	model := e.withWriter(nil, answer("Report", "", [2]string{"Summary", "Fine."}))
	if got := e.fail(b, "POST", path, ok, http.StatusForbidden); got.Code != "ai_consent_required" {
		t.Fatalf("consent: %+v", got)
	}
	e.consent(b, true)

	other := e.workspace()
	hr := e.document(b, samplePDF(t, 1), "application/pdf")
	e.exec(`UPDATE documents SET hr_private = true WHERE id = $1`, hr)
	clientID, _ := e.company(b)
	plain := e.client(b)
	with := func(k string, v any) obj {
		body := obj{"type": "report", "language": "en", "description": "Quarterly report."}
		body[k] = v
		return body
	}
	for name, tc := range map[string]struct {
		body  obj
		field string
	}{
		"unknown type":             {with("type", "will"), "type"},
		"language":                 {with("language", "pl"), "language"},
		"no description":           {with("description", " "), "description"},
		"law":                      {with("governing_law", "XX"), "governing_law"},
		"too many references":      {with("reference_ids", []string{"a", "b", "c", "d"}), "reference_ids"},
		"an HR file":               {with("reference_ids", []string{hr}), "reference_ids.0"},
		"another workspace's":      {with("reference_ids", []string{e.document(other, samplePDF(t, 1), "application/pdf")}), "reference_ids.0"},
		"an image":                 {with("reference_ids", []string{e.document(b, []byte("png"), "image/png")}), "reference_ids.0"},
		"another workspace's one":  {with("clients", []obj{{"client_id": e.client(other)}}), "clients.0.client_id"},
		"a client twice":           {with("clients", []obj{{"client_id": plain}, {"client_id": plain}}), "clients.1.client_id"},
		"no participant":           {with("clients", []obj{{"client_id": clientID, "participant_id": "con_nobody"}}), "clients.0.participant_id"},
		"a draft without a change": {with("draft", obj{"title": "R", "clauses": []obj{{"heading": "A", "body": "B"}}}), "change"},
	} {
		if got := e.fail(b, "POST", path, tc.body, http.StatusUnprocessableEntity); got.Details.Fields[tc.field] == "" {
			t.Errorf("%s: %+v", name, got)
		}
	}
	if model.calls() != 0 {
		t.Fatalf("the model was asked %d times", model.calls())
	}

	e.withWriter(func(context.Context, store.Q, string) (int64, error) { return 0, nil }, "{}")
	if got := e.fail(b, "POST", path, ok, http.StatusForbidden); got.Code != "quota_exceeded" {
		t.Fatalf("pool: %+v", got)
	}
	e.st.SetFeatureGate(func(_ context.Context, _ store.Q, _, feature string) error {
		if feature == store.FeatureDocumentTemplates {
			return auth.Error(http.StatusPaymentRequired, "feature_not_in_plan", "Not in your plan.", nil)
		}
		return nil
	})
	if got := e.fail(b, "POST", path, ok, http.StatusPaymentRequired); got.Code != "feature_not_in_plan" {
		t.Fatalf("plan: %+v", got)
	}
}

// A reference is read only as the member may read it: a client's file is hidden from a member without client access.
func TestAIDocumentReferenceAccess(t *testing.T) {
	e := newEnv(t, false)
	b := e.workspace()
	doc := e.document(b, samplePDF(t, 1), "application/pdf")
	if err := e.st.AddDocumentLink(context.Background(), b.workspace, doc, "client", e.client(b), b.user, time.Now()); err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		denied store.DocumentRestriction
		files  int
	}{"readable": {0, 1}, "restricted": {store.RestrictClientDocuments, 0}} {
		ctx := store.WithDocumentRestrictions(context.Background(), b.workspace, tc.denied)
		bad := map[string]string{}
		files, _, err := e.svc.references(ctx, b.workspace, []string{doc}, bad)
		if err != nil || len(files) != tc.files || (tc.files == 0) != (bad["reference_ids.0"] != "") {
			t.Errorf("%s: %d files, %v, %v", name, len(files), bad, err)
		}
	}
}

func (e *env) exec(sql string, args ...any) {
	e.t.Helper()
	if _, err := e.raw.Exec(context.Background(), sql, args...); err != nil {
		e.t.Fatal(err)
	}
}

// folderPath: a document's folders from the top, "/"-separated.
func (e *env) folderPath(docID string) string {
	e.t.Helper()
	var path string
	if err := e.raw.QueryRow(context.Background(), `WITH RECURSIVE up(id, name, parent_id, depth) AS (
			SELECT f.id, f.name, f.parent_id, 0 FROM document_folders f JOIN documents d ON d.folder_id = f.id WHERE d.id = $1
			UNION ALL SELECT f.id, f.name, f.parent_id, up.depth + 1 FROM document_folders f JOIN up ON f.id = up.parent_id)
		SELECT coalesce(string_agg(name, '/' ORDER BY depth DESC), '') FROM up`, docID).Scan(&path); err != nil {
		e.t.Fatal(err)
	}
	return path
}

func TestAIDocumentFiling(t *testing.T) {
	year := fmt.Sprint(time.Now().Year())
	text := obj{"title": "Atlas", "intro": "Hello.", "clauses": []obj{{"heading": "Purpose", "body": "The project."}}}
	cases := []struct {
		name     string
		typ      string
		clients  func(e *env, b *browser) []obj
		folder   bool
		path     string
		kind     string
		links    int
		numbered bool
	}{
		{"no client: the folder given", "meeting_minutes", nil, true, "Board", "", 0, false},
		{"no client, a contract: numbered", "contract", nil, false, "", "contract", 0, true},
		{"one client: its Documents", "client_letter", func(e *env, b *browser) []obj { return []obj{{"client_id": e.client(b)}} },
			false, "Clients/Müller AG/Documents/" + year, "", 1, false},
		{"a consent: its own folder", "consent_form", func(e *env, b *browser) []obj { return []obj{{"client_id": e.client(b)}} },
			false, "Clients/Müller AG/Documents/" + year + "/Consents", "consent", 1, false},
		{"several clients: the first's, linked to all", "nda", func(e *env, b *browser) []obj {
			c, p := e.company(b)
			other := auth.NewID("cli")
			if err := e.st.CreateClient(context.Background(), b.workspace, other, map[string]any{"name": "Beta GmbH"}, time.Now()); err != nil {
				e.t.Fatal(err)
			}
			return []obj{{"client_id": c, "participant_id": p}, {"client_id": other}}
		}, false, "Clients/Müller AG/Documents/" + year, "contract", 2, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := newEnv(t, false)
			b := e.workspace()
			body := obj{"type": tc.typ, "language": "en"}
			for k, v := range text {
				body[k] = v
			}
			if tc.clients != nil {
				body["clients"] = tc.clients(e, b)
			}
			if tc.folder {
				var f struct{ ID string }
				f.ID = auth.NewID("fld")
				if err := e.st.CreateFolder(context.Background(), b.workspace, f.ID, "Board", nil, b.user, time.Now()); err != nil {
					t.Fatal(err)
				}
				body["folder_id"] = f.ID
			}

			var preview struct{ Data struct{ PDF string } }
			e.do(b, "POST", "/api/v1/documents/ai/preview", body, http.StatusOK, &preview)
			if raw, _ := base64.StdEncoding.DecodeString(preview.Data.PDF); !bytes.HasPrefix(raw, []byte("%PDF")) {
				t.Fatal("no preview")
			}

			var out struct {
				Data struct {
					Document       struct{ ID, Name string }
					ContractNumber *string `json:"contract_number"`
				}
			}
			e.do(b, "POST", "/api/v1/documents/ai/documents", body, http.StatusCreated, &out)
			d := e.mustDoc(b, out.Data.Document.ID)
			if got := e.folderPath(d.ID); got != tc.path {
				t.Errorf("filed in %q, want %q", got, tc.path)
			}
			if (out.Data.ContractNumber != nil) != tc.numbered || !strings.HasSuffix(d.Name, "Atlas.pdf") {
				t.Errorf("number %v, name %s", out.Data.ContractNumber, d.Name)
			}
			if tc.kind != "" && !slices.Contains(d.Tags, strings.ReplaceAll(tc.kind, "_", "-")) {
				t.Errorf("kind tag %s missing: %v", tc.kind, d.Tags)
			}
			links := 0
			for _, l := range d.Links {
				if l.Type == "client" {
					links++
				}
			}
			if links != tc.links {
				t.Errorf("client links: %d, want %d", links, tc.links)
			}
			if n := e.count(`SELECT count(*) FROM financial_events WHERE workspace_id = $1 AND kind = 'documents.ai_written' AND subject_id = $2`,
				b.workspace, d.ID); n != 1 {
				t.Errorf("audited %d times", n)
			}
			if raw := e.files.objects[d.ObjectKey]; !bytes.HasPrefix(raw, []byte("%PDF")) {
				t.Error("no PDF stored")
			}
		})
	}
}
