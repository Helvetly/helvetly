package privaterecords

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/config"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/store/storetest"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/http/httptrace"
	"net/url"
	"strings"
	"testing"
	"time"
)

type browser struct {
	c            *http.Client
	csrf, userID string
}

func join(t *testing.T, db *store.Store, serverURL, ws, role string) *browser {
	t.Helper()
	ctx, now := context.Background(), time.Now()
	u := store.User{ID: auth.NewID("usr"), Email: strings.ToLower(rand.Text()) + "@example.com", Name: "Anna"}
	token, csrf := rand.Text(), rand.Text()
	sum := sha256.Sum256([]byte(token))
	for _, err := range []error{
		db.CreateUser(ctx, u, now),
		db.AddMember(ctx, ws, u.ID, role, now),
		db.CreateSession(ctx, auth.NewID("ses"), hex.EncodeToString(sum[:]), csrf, u.ID, ws, now, now.Add(time.Hour)),
	} {
		if err != nil {
			t.Fatal(err)
		}
	}
	jar, _ := cookiejar.New(nil)
	base, _ := url.Parse(serverURL)
	jar.SetCookies(base, []*http.Cookie{{Name: "helvetly_session", Value: token, Path: "/"}})
	return &browser{c: &http.Client{Jar: jar}, csrf: csrf, userID: u.ID}
}
func TestPrivateRecordHTTP(t *testing.T) {
	db, raw := storetest.New(t)
	a, err := auth.New(config.Config{PublicURL: "https://example.com", SecretKey: bytes.Repeat([]byte{7}, 32), SessionTTL: time.Hour}, db, slog.Default())
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	Register(mux, db, a)
	srv := httptest.NewServer(mux)
	defer srv.Close()
	ws := auth.NewID("wsp")
	if err := db.CreateWorkspace(t.Context(), store.Workspace{ID: ws, Name: "Test"}, "UTC", time.Now()); err != nil {
		t.Fatal(err)
	}
	owner := join(t, db, srv.URL, ws, "owner")
	member := join(t, db, srv.URL, ws, "member")
	path := srv.URL + "/api/v1/private-records/" + ws + "/518aa4dd-8fcc-4813-a5e4-6a143289c037/30738fd0-b428-4294-a04c-71b2d22ba456"
	body := make([]byte, 4427)
	if _, err := rand.Read(body); err != nil {
		t.Fatal(err)
	}
	body[0] = 2
	scopeHeader := ""
	call := func(b *browser, method, csrf string, want int, payload []byte, contentType ...string) []byte {
		t.Helper()
		req, err := http.NewRequest(method, path, bytes.NewReader(payload))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("X-Helvetly-Workspace", ws)
		req.Header.Set("X-Helvetly-Revision-Scope", scopeHeader)
		req.Header.Set("Content-Type", "application/octet-stream")
		if len(contentType) > 0 {
			req.Header.Set("Content-Type", contentType[0])
		}
		req.Header.Set("X-CSRF-Token", csrf)
		req.Header.Set("X-Helvetly-User", b.userID)
		res, err := b.c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		out, err := io.ReadAll(res.Body)
		if err != nil || res.StatusCode != want {
			t.Fatalf("%s status %d want %d: %s %v", method, res.StatusCode, want, out, err)
		}
		return out
	}
	recordPath := path
	path = srv.URL + "/api/v1/private-records/" + ws + "/reviewers/" + member.userID + "/fingerprint"
	fingerprint := bytes.Repeat([]byte{3}, 32)
	call(member, "PUT", member.csrf, 403, fingerprint)
	call(owner, "PUT", "", 403, fingerprint)
	call(owner, "PUT", owner.csrf, 400, fingerprint[:31])
	call(owner, "PUT", owner.csrf, 204, fingerprint)
	call(owner, "PUT", owner.csrf, 204, fingerprint)
	call(owner, "PUT", owner.csrf, 409, bytes.Repeat([]byte{4}, 32))
	// Concurrent self-enrollment must select one key and allow retries of that key.
	type pinResult struct {
		key byte
		ok  bool
		err error
	}
	pinStart, pinResults := make(chan struct{}), make(chan pinResult, 8)
	for i := range cap(pinResults) {
		go func() {
			<-pinStart
			key := byte(i%2 + 1)
			ok, err := db.PinPrivateReviewer(t.Context(), ws, owner.userID, owner.userID, bytes.Repeat([]byte{key}, 32))
			pinResults <- pinResult{key, ok, err}
		}()
	}
	close(pinStart)
	accepted := map[byte]int{}
	for range cap(pinResults) {
		result := <-pinResults
		if result.err != nil {
			t.Fatal(result.err)
		}
		if result.ok {
			accepted[result.key]++
		}
	}
	if len(accepted) != 1 || accepted[1]+accepted[2] != 4 {
		t.Fatalf("competing reviewer fingerprints accepted: %v", accepted)
	}
	path = srv.URL + "/api/v1/private-migration/" + ws + "/invoice-numbers"
	call(owner, "GET", "", 200, nil)
	call(member, "GET", "", 403, nil)
	tags := bytes.Repeat([]byte{7}, 64)
	call(member, "PUT", member.csrf, 403, tags)
	call(owner, "PUT", "", 403, tags)
	call(owner, "PUT", owner.csrf, 400, tags[:31])
	call(owner, "PUT", owner.csrf, 415, tags, "text/plain")
	for range 2 {
		call(owner, "PUT", owner.csrf, 204, tags)
	}
	var claims int
	if err := raw.QueryRow(t.Context(), "SELECT count(*) FROM private_record_revisions WHERE workspace_id=$1 AND read_resource='legacy-invoice-number'", ws).Scan(&claims); err != nil || claims != 1 {
		t.Fatalf("historical claims: %d, %v", claims, err)
	}
	path = recordPath
	call(owner, "PUT", "", 403, body)
	call(owner, "PUT", owner.csrf, 400, body[:12])
	call(owner, "PUT", owner.csrf, 201, body)
	call(owner, "PUT", owner.csrf, 204, body)
	switched := *owner
	switched.userID = member.userID
	if got := call(&switched, "GET", "", 403, nil); len(got) != 0 {
		t.Fatal("returned a revision after the browser user changed")
	}
	// Two authors race to create distinct revisions under one previously unused record.
	start := make(chan struct{})
	results := make(chan bool, 2)
	for revision, author := range map[string]string{"651f3ea4-4158-4f8e-9130-5e13102010d1": owner.userID, "6fe031a0-deab-4b07-b4c5-cd5cd4ee505a": member.userID} {
		go func() {
			<-start
			ok, err := db.AddPrivateRevision(t.Context(), ws, author, "880d1d38-6795-4533-9d32-2834c8e51750", revision, body, "")
			if err != nil {
				t.Error(err)
			}
			results <- ok
		}()
	}
	close(start)
	if first, second := <-results, <-results; first == second {
		t.Fatal("expected exactly one creator")
	}
	if _, err := raw.Exec(t.Context(), "DELETE FROM private_record_revisions WHERE workspace_id=$1 AND record_id='880d1d38-6795-4533-9d32-2834c8e51750'", ws); err != nil {
		t.Fatal(err)
	}
	changed := bytes.Clone(body)
	changed[len(changed)-1] ^= 1
	call(owner, "PUT", owner.csrf, 409, changed)
	call(member, "GET", "", 404, nil)
	call(member, "PUT", member.csrf, 409, body)
	if !bytes.Equal(call(owner, "GET", "", 200, nil), body) {
		t.Fatal("changed envelope")
	}
	// Promoting a member must not expose another user's private revision or key grant.
	for _, role := range []string{"admin", "member"} {
		if _, err := raw.Exec(t.Context(), "UPDATE workspace_members SET role=$3 WHERE workspace_id=$1 AND user_id=$2", ws, member.userID, role); err != nil {
			t.Fatal(err)
		}
		call(member, "GET", "", 404, nil)
		path += "/invoice-grant"
		call(member, "GET", "", 404, nil)
		path = strings.TrimSuffix(path, "/invoice-grant")
	}
	itemPath := path
	path = srv.URL + "/api/v1/private-records/" + ws
	var listing struct {
		Data []store.PrivateRevisionAddress
	}
	if err := json.Unmarshal(call(owner, "GET", "", 200, nil), &listing); err != nil || len(listing.Data) != 1 || !strings.HasSuffix(itemPath, listing.Data[0].Record+"/"+listing.Data[0].Revision) {
		t.Fatalf("unexpected owner listing: %v %v", listing, err)
	}
	address := listing.Data[0]
	if err := json.Unmarshal(call(member, "GET", "", 200, nil), &listing); err != nil || len(listing.Data) != 0 {
		t.Fatal("another member could list record addresses")
	}
	base := path
	path = base + "?record=" + address.Record
	if json.Unmarshal(call(owner, "GET", "", 200, nil), &listing) != nil || len(listing.Data) != 1 {
		t.Fatal("missing selected record")
	}
	path = base + "?record=ffffffff-ffff-4fff-bfff-ffffffffffff"
	if json.Unmarshal(call(owner, "GET", "", 200, nil), &listing) != nil || len(listing.Data) != 0 {
		t.Fatal("unrelated record in filtered list")
	}
	path = base + "?record=invalid"
	call(owner, "GET", "", 400, nil)
	path = base
	path += "?after_record=" + address.Record
	call(owner, "GET", "", 400, nil)
	path += "&after_revision=" + address.Revision
	if err := json.Unmarshal(call(owner, "GET", "", 200, nil), &listing); err != nil || len(listing.Data) != 0 {
		t.Fatal("cursor repeated a revision")
	}
	path = itemPath
	grant := make([]byte, 6432)
	grant[0] = 2
	setScopes := func(scopes []string) {
		t.Helper()
		if _, err := raw.Exec(t.Context(), "UPDATE workspace_members SET scopes=$3 WHERE workspace_id=$1 AND user_id=$2", ws, member.userID, scopes); err != nil {
			t.Fatal(err)
		}
	}
	legacyPath := base + "/a1dfd8dc-0165-4327-a889-46d9c623193d/" + address.Revision
	path = legacyPath
	setScopes([]string{"read:invoices", "read:expenses"})
	call(member, "PUT", member.csrf, 201, body)
	scopeHeader = "invoices"
	call(member, "PUT", member.csrf, 409, changed)
	call(member, "PUT", member.csrf, 204, body)
	call(member, "PUT", member.csrf, 204, body)
	scopeHeader = "expenses"
	call(member, "PUT", member.csrf, 409, body)
	scopeHeader = ""
	call(member, "PUT", member.csrf, 409, body)
	setScopes([]string{"read:expenses"})
	call(member, "GET", "", 404, nil)
	path = base + "/aa983f73-b8d6-413b-895c-d3ba98fbe632/" + address.Revision + "/invoice-draft"
	scopeHeader = "invoices"
	setScopes([]string{"read:invoices"})
	call(member, "PUT", member.csrf, 403, body)
	setScopes([]string{"write:invoices"})
	call(member, "PUT", member.csrf, 201, body)
	call(member, "PUT", member.csrf, 204, body)
	invoiceRoot := path
	path = strings.Replace(path, address.Revision, "31dfd8dc-0165-4327-a889-46d9c623193d", 1)
	call(member, "PUT", member.csrf, 409, body)
	path = strings.TrimSuffix(path, "/invoice-draft")
	call(member, "PUT", member.csrf, 409, body)
	path = invoiceRoot
	setScopes([]string{"read:invoices"})
	call(member, "PUT", member.csrf, 403, body)
	numbering := base + "/ffe49a05-5f97-48d8-8093-b1c47c96c843/" + address.Revision
	path = numbering
	scopeHeader = "invoice-numbering"
	call(owner, "PUT", owner.csrf, 400, body)
	path += "/invoice-numbering"
	call(member, "PUT", member.csrf, 403, body)
	call(owner, "PUT", owner.csrf, 201, body)
	call(owner, "PUT", owner.csrf, 204, body)
	call(owner, "PUT", owner.csrf, 409, changed)
	path = base + "/60bb242e-c127-43d0-9d41-3c706384d1ac/" + address.Revision + "/invoice-numbering"
	call(owner, "PUT", owner.csrf, 409, body)
	path = numbering
	call(owner, "GET", "", 200, nil)
	call(member, "GET", "", 404, nil)
	path = base + "?resource=invoice-numbering"
	if err := json.Unmarshal(call(owner, "GET", "", 200, nil), &listing); err != nil || len(listing.Data) != 1 || listing.Data[0].Record != "ffe49a05-5f97-48d8-8093-b1c47c96c843" {
		t.Fatalf("unexpected private numbering directory: %+v, %v", listing, err)
	}
	path = numbering + "/invoice-numbering-grants/" + member.userID
	call(owner, "PUT", owner.csrf, 409, grant)
	setScopes([]string{"write:invoices"})
	call(owner, "PUT", owner.csrf, 204, grant)
	path = numbering + "/invoice-numbering-grant"
	if got := call(member, "GET", "", 200, nil); !bytes.Equal(got, append(bytes.Clone(grant), body...)) {
		t.Fatal("incorrect numbering grant bundle")
	}
	counterPath := srv.URL + "/api/v1/private-numbering/" + ws + "/counter"
	path = counterPath
	call(owner, "GET", "", 404, nil)
	initialCounter := bytes.Clone(body)
	initialCounter[0] = 1
	payload, err := json.Marshal(map[string]any{
		"digest": strings.Repeat("0", 64), "tags": []string{}, "counters": []store.LegacyInvoiceCounter{}, "envelope": initialCounter,
	})
	if err != nil {
		t.Fatal(err)
	}
	path = srv.URL + "/api/v1/private-migration/" + ws + "/invoice-numbers/cutover"
	call(member, "POST", member.csrf, 403, payload, "application/json")
	call(owner, "POST", owner.csrf, 400, []byte("{}"), "application/json")
	stale := bytes.Replace(payload, []byte(strings.Repeat("0", 64)), []byte(strings.Repeat("1", 64)), 1)
	call(owner, "POST", owner.csrf, 409, stale, "application/json")
	path = counterPath
	call(owner, "GET", "", 404, nil)
	path = srv.URL + "/api/v1/private-migration/" + ws + "/invoice-numbers/cutover"
	minimum := store.Money(10810)
	policy := store.ApprovalPolicy{DocType: "invoice", Enabled: true, MinTotal: &minimum, Rules: []store.ApprovalRule{{Min: 1}}}
	if err := db.SaveApprovalPolicy(t.Context(), ws, policy, owner.userID, time.Now()); err != nil {
		t.Fatal(err)
	}
	call(owner, "POST", owner.csrf, 409, payload, "application/json")
	path = counterPath
	call(owner, "GET", "", 404, nil)
	policy.Enabled = false
	if err := db.SaveApprovalPolicy(t.Context(), ws, policy, owner.userID, time.Now()); err != nil {
		t.Fatal(err)
	}
	path = srv.URL + "/api/v1/private-migration/" + ws + "/invoice-numbers/cutover"
	call(owner, "POST", owner.csrf, 204, payload, "application/json")
	policy.Enabled = true
	if err := db.SaveApprovalPolicy(t.Context(), ws, policy, owner.userID, time.Now()); err != nil {
		t.Fatal(err)
	}
	call(owner, "POST", owner.csrf, 204, payload, "application/json")
	path = counterPath
	if got := call(member, "GET", "", 200, nil); !bytes.Equal(got, initialCounter) {
		t.Fatal("incorrect counter ciphertext")
	}
	if _, err := raw.Exec(t.Context(), `INSERT INTO closed_periods(workspace_id,month,closed_at,closed_by) VALUES ($1,'2026-01',now(),$2)`, ws, owner.userID); err != nil {
		t.Fatal(err)
	}
	path = counterPath + "?snapshot=1"
	var snapshot store.PrivateInvoiceCounter
	bodyJSON := call(member, "GET", "", 200, nil)
	if err := json.Unmarshal(bodyJSON, &snapshot); err != nil || snapshot.ApprovalMinimums["invoice"] != minimum || len(snapshot.ClosedMonths) != 1 || snapshot.ClosedMonths[0] != "2026-01" || bytes.Contains(bodyJSON, []byte(owner.userID)) {
		t.Fatalf("unexpected private period snapshot: months=%v err=%v", snapshot.ClosedMonths, err)
	}
	usedPath := srv.URL + "/api/v1/private-numbering/" + ws + "/number-used"
	path = usedPath
	tag := bytes.Repeat([]byte{1}, 32)
	call(member, "POST", member.csrf, 400, tag[:31])
	call(member, "POST", member.csrf, 400, append(bytes.Clone(tag), 1))
	checkUsed := func(want bool) {
		t.Helper()
		var result map[string]bool
		if err := json.Unmarshal(call(member, "POST", member.csrf, 200, tag), &result); err != nil || result["used"] != want || len(result) != 1 {
			t.Fatalf("private number check: %v %v", result, err)
		}
	}
	checkUsed(false)
	if ok, err := db.ReserveLegacyInvoiceNumber(t.Context(), ws, tag); err != nil || !ok {
		t.Fatalf("reserve historical number: %t %v", ok, err)
	}
	checkUsed(true)
	setScopes([]string{"read:invoices"})
	call(member, "POST", member.csrf, 403, tag)
	path = counterPath
	setScopes([]string{"read:invoices"})
	call(member, "GET", "", 403, nil)
	path = numbering + "/invoice-numbering-grant"
	setScopes([]string{"read:invoices"})
	call(member, "GET", "", 403, nil)
	path = numbering + "/invoice-numbering-grants/" + member.userID
	call(owner, "DELETE", owner.csrf, 204, nil)
	setScopes([]string{"write:invoices"})
	path = numbering + "/invoice-numbering-grant"
	call(member, "GET", "", 404, nil)
	path = counterPath
	call(member, "GET", "", 404, nil)
	path = usedPath
	call(member, "POST", member.csrf, 404, tag)
	settingsPath := base + "/651f3ea4-4158-4f8e-9130-5e13102010d1/" + address.Revision
	path = settingsPath
	scopeHeader = "invoice-settings"
	setScopes([]string{"read:invoice-settings"})
	call(member, "PUT", member.csrf, 403, body)
	setScopes([]string{"write:invoice-settings"})
	call(member, "PUT", member.csrf, 201, body)
	scopeHeader = ""
	setScopes([]string{"read:invoice-settings"})
	call(member, "GET", "", 200, nil)
	path = base + "?resource=invoice-settings"
	setScopes([]string{"read:invoices", "read:invoice-settings"})
	if err := json.Unmarshal(call(member, "GET", "", 200, nil), &listing); err != nil || len(listing.Data) != 1 || !strings.Contains(settingsPath, listing.Data[0].Record) {
		t.Fatal("settings discovery returned unrelated scoped data", err, listing)
	}
	setScopes([]string{"read:invoices"})
	call(member, "GET", "", 403, nil)
	setScopes([]string{"read:invoice-settings"})
	path = strings.TrimSuffix(settingsPath, address.Revision) + "168d2730-7fa3-4b97-b888-8730c1412c8c"
	call(member, "PUT", member.csrf, 409, body)
	setScopes([]string{"read:invoices"})
	path = settingsPath
	call(member, "GET", "", 404, nil)
	path = settingsPath + "/invoice-settings-grants/" + owner.userID
	call(member, "PUT", member.csrf, 403, grant)
	setScopes([]string{"write:invoice-settings"})
	call(member, "PUT", member.csrf, 204, grant)
	path = settingsPath + "/invoice-grant"
	call(owner, "GET", "", 404, nil)
	path = settingsPath + "/invoice-settings-grant"
	if !bytes.Equal(call(owner, "GET", "", 200, nil), append(bytes.Clone(grant), body...)) {
		t.Fatal("incorrect settings grant bundle")
	}
	// Authentication still sees the previous committed permissions while the update holds the row.
	for _, read := range []struct {
		name, url string
		account   *browser
		want      int
	}{
		{"granted settings", path, owner, http.StatusForbidden},
		{"own settings", settingsPath, member, http.StatusNotFound},
		{"settings directory", base + "?resource=invoice-settings", member, http.StatusForbidden},
	} {
		setScopes([]string{"write:invoice-settings"})
		t.Run(read.name+" waits for an in-flight demotion", func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			tx, err := raw.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback(context.Background())
			var blocker int
			if err := tx.QueryRow(ctx, "UPDATE workspace_members SET role='member',scopes=ARRAY['read:invoices'] WHERE workspace_id=$1 AND user_id=$2 RETURNING pg_backend_pid()", ws, read.account.userID).Scan(&blocker); err != nil {
				t.Fatal(err)
			}
			req, err := http.NewRequestWithContext(ctx, "GET", read.url, nil)
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("X-Helvetly-User", read.account.userID)
			status := make(chan int, 1)
			go func() {
				res, err := read.account.c.Do(req)
				if err != nil {
					status <- 0
					return
				}
				res.Body.Close()
				status <- res.StatusCode
			}()
			for {
				var waiting bool
				if err := raw.QueryRow(ctx, "SELECT EXISTS (SELECT FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid)))", blocker).Scan(&waiting); err != nil {
					t.Fatal(err)
				}
				if waiting {
					break
				}
				select {
				case early := <-status:
					t.Fatalf("private read completed before demotion: %d", early)
				case <-time.After(5 * time.Millisecond):
				}
			}
			if err := tx.Commit(ctx); err != nil {
				t.Fatal(err)
			}
			if got := <-status; got != read.want {
				t.Fatalf("private read after demotion: %d", got)
			}
		})
	}
	setScopes([]string{"write:invoice-settings"})
	if _, err := raw.Exec(t.Context(), "UPDATE workspace_members SET role='owner',scopes=NULL WHERE workspace_id=$1 AND user_id=$2", ws, owner.userID); err != nil {
		t.Fatal(err)
	}
	path = settingsPath + "/invoice-settings-grants/" + owner.userID
	call(member, "DELETE", member.csrf, 204, nil)
	path = settingsPath + "/invoice-settings-grant"
	call(owner, "GET", "", 404, nil)
	setScopes([]string{"read:invoices"})
	expenseID := "168d2730-7fa3-4b97-b888-8730c1412c8c"
	if ok, err := db.AddPrivateRevision(t.Context(), ws, member.userID, expenseID, address.Revision, body, "expenses"); err != nil || !ok {
		t.Fatal("expense insert", err)
	}
	path = base + "/" + expenseID + "/" + address.Revision
	setScopes([]string{"read:expenses"})
	call(member, "GET", "", 200, nil)
	setScopes([]string{"write:invoices"})
	call(member, "GET", "", 404, nil)
	path += "/invoice-grants/" + owner.userID
	call(member, "PUT", member.csrf, 409, grant)
	setScopes([]string{"read:expenses"})
	path = base + "/" + expenseID + "/" + address.Revision + "/expense-grants/" + owner.userID
	call(member, "PUT", member.csrf, 403, grant)
	setScopes([]string{"write:expenses"})
	partID := "eef0e860-a4a2-445e-b405-c4cdc7713796"
	partAddress := partID + "/" + address.Revision
	partGrant := bytes.Clone(grant)
	partGrant[1] ^= 1
	encoded, err := json.Marshal(map[string]any{"grant": grant, "parts": map[string][]byte{partAddress: partGrant}})
	if err != nil {
		t.Fatal(err)
	}
	call(member, "PUT", member.csrf, 409, encoded, "application/json")
	getGrant := base + "/" + expenseID + "/" + address.Revision + "/expense-grant"
	path = getGrant
	call(owner, "GET", "", 404, nil)
	if ok, err := db.AddPrivateRevision(t.Context(), ws, member.userID, partID, address.Revision, body, "expenses"); err != nil || !ok {
		t.Fatal("part insert", err)
	}
	path += "s/" + owner.userID
	call(member, "PUT", member.csrf, 204, encoded, "application/json")
	path = getGrant + "?part=" + partAddress
	if got := call(owner, "GET", "", 200, nil); !bytes.Equal(got, append(bytes.Clone(partGrant), body...)) {
		t.Fatal("wrong receipt part")
	}
	call(member, "GET", "", 404, nil)
	path = getGrant + "s/" + owner.userID
	call(member, "PUT", member.csrf, 204, grant)
	path = base + "/" + expenseID + "/" + address.Revision + "/expense-grant"
	if got := call(owner, "GET", "", 200, nil); !bytes.Equal(got, append(bytes.Clone(grant), body...)) {
		t.Fatal("incorrect expense grant bundle")
	}
	path = base + "/" + expenseID + "/227e5a17-8cb8-469f-84ec-78c4a4b96fb9/invoice-parent/" + address.Revision
	call(owner, "PUT", owner.csrf, 409, body)
	path = base + "/" + expenseID + "/" + address.Revision + "/invoice-grant"
	call(owner, "GET", "", 404, nil)
	setScopes([]string{"write:invoices"})
	path += "s/" + owner.userID
	call(member, "DELETE", member.csrf, 204, nil)
	var count int
	if err := raw.QueryRow(t.Context(), "SELECT count(*) FROM private_revision_grants WHERE workspace_id=$1 AND record_id=$2", ws, expenseID).Scan(&count); err != nil || count != 1 {
		t.Fatal("invoice route removed an expense grant", err)
	}
	setScopes([]string{"write:expenses"})
	path = base + "/" + expenseID + "/" + address.Revision + "/expense-grants/" + owner.userID
	call(member, "DELETE", member.csrf, 204, nil)
	path = base + "/" + expenseID + "/" + address.Revision + "/expense-grant"
	call(owner, "GET", "", 404, nil)
	path = getGrant + "?part=" + partAddress
	call(owner, "GET", "", 404, nil)
	setScopes([]string{"read:expenses"})
	path = itemPath + "/invoice-grants/" + member.userID
	call(owner, "PUT", owner.csrf, 409, grant)
	setScopes([]string{"read:invoices"})
	path = itemPath + "/invoice-grant"
	call(member, "GET", "", 404, nil)
	path = itemPath + "/invoice-grants/" + member.userID
	call(member, "PUT", member.csrf, 403, grant)
	call(owner, "PUT", owner.csrf, 204, grant)
	path = itemPath + "/invoice-grant"
	if !bytes.Equal(call(member, "GET", "", 200, nil), append(bytes.Clone(grant), body...)) {
		t.Fatal("incorrect grant bundle")
	}
	// A read grant must not authorize a fresh revision through the personal-write route.
	path = strings.TrimSuffix(itemPath, address.Revision) + "2d1680ea-d9ed-45fa-bbaa-ea202261d3aa"
	call(member, "PUT", member.csrf, 409, body)
	call(owner, "PUT", owner.csrf, 409, body) // A generic write cannot drop the invoice scope.
	path = itemPath + "/invoice-grant"
	child := strings.TrimSuffix(itemPath, address.Revision) + "6d0caef4-4bf0-4851-a7b4-6f4cc728a43b/invoice-parent/" + address.Revision
	path = child
	call(member, "PUT", member.csrf, 403, body)
	setScopes([]string{"write:invoices"})
	call(member, "PUT", member.csrf, 204, body)
	call(member, "PUT", member.csrf, 204, body)
	call(member, "PUT", member.csrf, 409, changed)
	path = strings.Replace(child, "6d0caef4", "7d0caef4", 1)
	call(member, "PUT", member.csrf, 409, body)
	path = itemPath + "/invoice-grant"
	setScopes([]string{"read:expenses"})
	call(member, "GET", "", 403, nil)
	path = strings.Split(child, "/invoice-parent/")[0]
	call(member, "GET", "", 404, nil)
	path = base
	if err := json.Unmarshal(call(member, "GET", "", 200, nil), &listing); err != nil || len(listing.Data) != 2 || listing.Data[0].Record != expenseID || listing.Data[1].Record != partID {
		t.Fatal("invoice revision listed without scope", err)
	}
	path = itemPath + "/invoice-grant"
	setScopes([]string{"write:invoices"})
	call(member, "GET", "", 200, nil)
	call(owner, "GET", "", 404, nil)
	path = itemPath + "/invoice-grants/" + member.userID
	call(member, "DELETE", member.csrf, 204, nil) // A non-author cannot remove another author's grant.
	path = itemPath + "/invoice-grant"
	call(member, "GET", "", 200, nil)
	path = itemPath + "/invoice-grants/" + member.userID
	call(owner, "DELETE", "", 403, nil)
	call(owner, "DELETE", owner.csrf, 204, nil)
	call(owner, "DELETE", owner.csrf, 204, nil)
	path = itemPath + "/invoice-grant"
	call(member, "GET", "", 404, nil)
	// Revoking the last grant must not make its parent readable through the personal route.
	if _, err := raw.Exec(t.Context(), "UPDATE workspace_members SET role='member',scopes=ARRAY['read:expenses'] WHERE workspace_id=$1 AND user_id=$2", ws, owner.userID); err != nil {
		t.Fatal(err)
	}
	path = itemPath
	call(owner, "GET", "", 404, nil)
	path = base + "?record=" + address.Record
	if err := json.Unmarshal(call(owner, "GET", "", 200, nil), &listing); err != nil {
		t.Fatal(err)
	}
	for _, entry := range listing.Data {
		if entry.Revision == address.Revision {
			t.Fatal("restricted root listed")
		}
	}
	if _, err := raw.Exec(t.Context(), "UPDATE workspace_members SET role='owner',scopes=NULL WHERE workspace_id=$1 AND user_id=$2", ws, owner.userID); err != nil {
		t.Fatal(err)
	}
	path = itemPath + "/invoice-grants/" + member.userID
	// The server has accepted the session when it asks for the encrypted grant body.
	demotion := make(chan error, 1)
	trace := &httptrace.ClientTrace{Got100Continue: func() {
		_, err := raw.Exec(t.Context(), "UPDATE workspace_members SET role='member',scopes=ARRAY['read:invoices'] WHERE workspace_id=$1 AND user_id=$2", ws, owner.userID)
		demotion <- err
	}}
	req, err := http.NewRequestWithContext(httptrace.WithClientTrace(t.Context(), trace), "PUT", path, bytes.NewReader(grant))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Expect", "100-continue")
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("X-CSRF-Token", owner.csrf)
	req.Header.Set("X-Helvetly-User", owner.userID)
	res, err := owner.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusForbidden {
		t.Fatalf("grant during demotion: %d", res.StatusCode)
	}
	select {
	case err := <-demotion:
		if err != nil {
			t.Fatal(err)
		}
	default:
		t.Fatal("server did not request grant body")
	}
	path = itemPath + "/invoice-grant"
	call(member, "GET", "", 404, nil)
	if _, err := raw.Exec(t.Context(), "UPDATE workspace_members SET role='owner',scopes=NULL WHERE workspace_id=$1 AND user_id=$2", ws, owner.userID); err != nil {
		t.Fatal(err)
	}
	path = itemPath + "/invoice-grants/" + member.userID
	call(owner, "PUT", owner.csrf, 204, grant)
	if _, err := raw.Exec(t.Context(), "DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=$2", ws, member.userID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.GrantedPrivateRevision(t.Context(), ws, member.userID, address.Record, address.Revision, "invoices"); !errors.Is(err, store.ErrNotFound) {
		t.Fatal("grant survived membership removal", err)
	}
	// Rejoining restores the member's invoice permission but requires a fresh grant for this revision.
	if _, err := raw.Exec(t.Context(), `INSERT INTO workspace_members (workspace_id,user_id,role,created_at,scopes)
		VALUES ($1,$2,'member',now(),ARRAY['read:invoices'])`, ws, member.userID); err != nil {
		t.Fatal(err)
	}
	path = itemPath + "/invoice-grant"
	call(member, "GET", "", 404, nil)
	path = itemPath + "/invoice-grants/" + member.userID
	call(owner, "PUT", owner.csrf, 204, grant)
	path = itemPath + "/invoice-grant"
	call(member, "GET", "", 200, nil)
	path = itemPath
	path = base + "/79c53a59-334f-489c-bbae-589947392dd4/" + address.Revision + "/expense-draft"
	setScopes([]string{"read:expenses"})
	scopeHeader = "expenses"
	call(member, "PUT", member.csrf, 403, body)
	setScopes([]string{"write:expenses"})
	scopeHeader = "invoices"
	call(member, "PUT", member.csrf, 400, body)
	scopeHeader = "expenses"
	call(member, "PUT", member.csrf, 201, body)
	call(member, "PUT", member.csrf, 204, body)
	path = itemPath
	var stored []byte
	if err := raw.QueryRow(t.Context(), "SELECT envelope FROM private_record_revisions WHERE created_by=$1", owner.userID).Scan(&stored); err != nil || !bytes.Equal(stored, body) {
		t.Fatal("database envelope mismatch", err)
	}

	// A successor keeps their grant and can revoke other holders after the author is deleted.
	successor := join(t, db, srv.URL, ws, "owner")
	path = numbering + "/invoice-numbering-grants/" + successor.userID
	call(owner, "PUT", owner.csrf, 204, grant)
	setScopes([]string{"write:invoices"})
	path = numbering + "/invoice-numbering-grants/" + member.userID
	call(owner, "PUT", owner.csrf, 204, grant)
	if _, err := raw.Exec(t.Context(), "DELETE FROM users WHERE id=$1", owner.userID); err != nil {
		t.Fatal(err)
	}
	path = numbering + "/invoice-numbering-grant"
	call(successor, "GET", "", 200, nil)
	call(member, "GET", "", 200, nil)
	path = numbering + "/invoice-numbering-grants/" + member.userID
	call(successor, "DELETE", successor.csrf, 204, nil)
	path = numbering + "/invoice-numbering-grant"
	call(member, "GET", "", 404, nil)
	call(successor, "GET", "", 200, nil)
	path = numbering + "/invoice-numbering-grants/" + member.userID
	call(successor, "PUT", successor.csrf, 204, grant)
	path = numbering + "/invoice-numbering-grant"
	call(member, "GET", "", 200, nil)
	path = numbering + "/invoice-numbering-grants/" + successor.userID
	call(successor, "DELETE", successor.csrf, 204, nil)
	path = numbering + "/invoice-numbering-grants/" + member.userID
	call(successor, "PUT", successor.csrf, 409, grant)
	var exportQuery string
	for _, table := range store.WorkspaceExportTables {
		if table.Name == "private_record_revisions" {
			exportQuery = table.Query
			break
		}
	}
	var data []byte
	if err := raw.QueryRow(t.Context(), "SELECT payload FROM ("+exportQuery+") exported(payload) WHERE payload->>'record_id'=$2 AND payload->>'revision_id'=$3", ws, address.Record, address.Revision).Scan(&data); err != nil {
		t.Fatal(err)
	}
	var row struct {
		Workspace string  `json:"workspace_id"`
		Author    *string `json:"created_by"`
		Envelope  string  `json:"envelope"`
	}
	if err := json.Unmarshal(data, &row); err != nil {
		t.Fatal(err)
	}
	if row.Workspace != ws || row.Author != nil || row.Envelope != `\x`+hex.EncodeToString(body) {
		t.Fatal("export lost workspace, attribution or ciphertext")
	}
	if err := raw.QueryRow(t.Context(), exportQuery, "other").Scan(&data); err != store.ErrNotFound {
		t.Fatalf("unexpected other workspace export: %v", err)
	}
}

func TestPrivateRevisionParent(t *testing.T) {
	db, raw := storetest.New(t)
	ctx := t.Context()
	ws := auth.NewID("wsp")
	if err := db.CreateWorkspace(ctx, store.Workspace{ID: ws, Name: "Test"}, "UTC", time.Now()); err != nil {
		t.Fatal(err)
	}
	const record = "31dfd8dc-0165-4327-a889-46d9c623193d"
	const root = "d641f7da-4aaa-420f-8f73-80a176cfc77a"
	body := make([]byte, 4427)
	insert := func(record, revision string, parent any) error {
		_, err := raw.Exec(ctx, `INSERT INTO private_record_revisions(workspace_id,record_id,revision_id,parent_revision_id,envelope) VALUES ($1,$2,$3,$4,$5)`, ws, record, revision, parent, body)
		return err
	}
	if err := insert(record, root, nil); err != nil {
		t.Fatal(err)
	}
	const a = "9c7ed2ab-1c0b-4773-bcea-54d4a85a8146"
	const b = "c6f953ed-2110-49f0-b887-7288a0b0f358"
	start := make(chan struct{})
	results := make(chan error, 2)
	for _, revision := range []string{a, b} {
		go func() { <-start; results <- insert(record, revision, root) }()
	}
	close(start)
	first, second := <-results, <-results
	if (first == nil) == (second == nil) {
		t.Fatalf("expected one committed successor, got %v and %v", first, second)
	}
	for _, tc := range []struct{ record, revision, parent string }{{a, b, root}, {record, b, b}} {
		if err := insert(tc.record, tc.revision, tc.parent); err == nil {
			t.Fatal("accepted invalid parent", tc)
		}
	}
}
