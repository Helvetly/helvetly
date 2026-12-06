package employees

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/uploads"
)

func TestSealLegacyEmployeeDocument(t *testing.T) {
	e := newEnv(t)
	ctx := t.Context()
	owner := e.workspace()
	writer := e.join(owner.workspace, "member", []string{"write:employees"})
	pay := e.join(owner.workspace, "member", []string{"read:payroll"})
	id := e.employee(owner, anna)
	documents := "/api/v1/employees/" + id + "/documents"
	status, added := e.upload(writer, documents, "Payroll.pdf", pdf, map[string]string{
		"type": "payroll_record", "document_date": "2024-01-01", "retain_until": "2042-01-01",
	})
	if status != 201 {
		t.Fatalf("legacy upload: %d %v", status, added)
	}
	before := added["data"].(map[string]any)
	document := before["id"].(string)
	path := documents + "/" + document + "/private-migration"
	headers := make(http.Header)
	headers.Set("X-Helvetly-Workspace", owner.workspace)
	headers.Set("X-Helvetly-User", owner.user)
	if res, _ := e.do(writer, "GET", path, nil, "", headers); res.StatusCode != 403 {
		t.Fatalf("non-owner migration inventory: %d", res.StatusCode)
	}

	info, body := e.do(owner, "GET", path, nil, "", headers)
	version := info.Header.Get("ETag")
	if info.StatusCode != 200 || version == "" || !strings.Contains(string(body), writer.user) || strings.Contains(string(body), pay.user) {
		t.Fatalf("inventory: %d %s", info.StatusCode, body)
	}
	headers.Set("If-Match", version)
	const name = "dce118a4-a586-4e38-b032-35e049f0bfb8.42ba630b-e6c8-4b16-ab1f-b6a0d975fabc.json"
	envelope := make([]byte, 4426)
	envelope[0] = 2
	sealed := []byte(uploads.PrivateFilePrefix(name) + base64.StdEncoding.EncodeToString(envelope) + `"}`)
	grant := make([]byte, 6432)
	grant[0] = 2
	grants, err := json.Marshal(map[string][]byte{writer.user: grant})
	if err != nil {
		t.Fatal(err)
	}
	original, err := e.st.HRFile(ctx, owner.workspace, document)
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := e.upload(owner, path, name, sealed, map[string]string{"grants": "{}"}, headers); got != 409 {
		t.Fatalf("migration without a current reader's grant: %d", got)
	}
	newReader := e.join(owner.workspace, "member", []string{"read:employees"})
	if got, _ := e.upload(owner, path, name, sealed, map[string]string{"grants": string(grants)}, headers); got != 409 {
		t.Fatalf("migration with a stale reader roster: %d", got)
	}
	if _, err := e.raw.Exec(ctx, `UPDATE workspace_members SET scopes=ARRAY['read:payroll'] WHERE workspace_id=$1 AND user_id=$2`, owner.workspace, newReader.user); err != nil {
		t.Fatal(err)
	}
	if _, err := e.raw.Exec(ctx, `UPDATE employee_documents SET legal_hold=true WHERE document_id=$1`, document); err != nil {
		t.Fatal(err)
	}
	if got, _ := e.upload(owner, path, name, sealed, map[string]string{"grants": string(grants)}, headers); got != 409 {
		t.Fatalf("migration during a legal hold: %d", got)
	}
	if old, err := e.st.HRFile(ctx, owner.workspace, document); err != nil || old.ObjectKey != original.ObjectKey {
		t.Fatalf("refused migration replaced the original: %v", err)
	}
	if _, err := e.raw.Exec(ctx, `UPDATE employee_documents SET legal_hold=false WHERE document_id=$1`, document); err != nil {
		t.Fatal(err)
	}
	for _, expected := range []int{202, 202} {
		if got, body := e.upload(owner, path, name, sealed, map[string]string{"grants": string(grants)}, headers); got != expected {
			t.Fatalf("migration or replay: %d %v", got, body)
		}
	}
	after := e.list(writer, documents)[0].(map[string]any)
	for _, key := range []string{"id", "type", "document_date", "retain_until", "uploaded_by", "created_at"} {
		if after[key] != before[key] {
			t.Fatalf("migration changed %s from %v to %v", key, before[key], after[key])
		}
	}
	if after["private_author"] != owner.user || after["sealed"] != true {
		t.Fatalf("migration author metadata: %v", after)
	}
	if grant, err := e.st.PrivateDocumentMemberGrant(ctx, document, writer.user); err != nil || len(grant) != 6432 {
		t.Fatalf("retained reader grant: %v", err)
	}
	if res, _ := e.do(writer, "GET", documents+"/"+document+"/download", nil, ""); res.StatusCode != 404 {
		t.Fatalf("legacy download after migration: %d", res.StatusCode)
	}
	if res, status := e.do(owner, "GET", path, nil, "", headers); res.StatusCode != 200 || !strings.Contains(string(status), `"cleanup_pending":true`) {
		t.Fatalf("migration cleanup status: %d %s", res.StatusCode, status)
	}
	key, lease, err := e.st.ClaimPrivateReceiptPurge(ctx, time.Now(), time.Now().Add(time.Minute))
	if err != nil || key != original.ObjectKey {
		t.Fatalf("queued plaintext object: %v", err)
	}
	if err := e.files.Delete(ctx, key); err != nil {
		t.Fatal(err)
	}
	if err := e.st.FinishPrivateReceiptPurge(ctx, key, lease, time.Now()); err != nil {
		t.Fatal(err)
	}
	if res, status := e.do(owner, "GET", path, nil, "", headers); res.StatusCode != 200 || !strings.Contains(string(status), `"cleanup_pending":false`) {
		t.Fatalf("migration cleanup confirmation: %d %s", res.StatusCode, status)
	}
	if got, body := e.upload(owner, path, name, sealed, map[string]string{"grants": string(grants)}, headers); got != 204 {
		t.Fatalf("migration replay after cleanup: %d %v", got, body)
	}
}
