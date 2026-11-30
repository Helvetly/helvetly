package calsync

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/config"
	"helvetly.com/api/internal/store"
)

const hookSecret = "zoom-secret-token"

func sign(secret, message string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(message))
	return hex.EncodeToString(mac.Sum(nil))
}

// zoomHook posts body to the deauthorization endpoint as Zoom signs it, at ts with secret.
func (e *env) zoomHook(body string, ts time.Time, secret string) (int, map[string]any) {
	e.t.Helper()
	stamp := strconv.FormatInt(ts.Unix(), 10)
	req, _ := http.NewRequest("POST", e.srv.URL+zoomPath+"/deauthorize", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-zm-request-timestamp", stamp)
	req.Header.Set("x-zm-signature", "v0="+sign(secret, "v0:"+stamp+":"+body))
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer res.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out
}

func deauthorized(userID, clientID string) string {
	raw, _ := json.Marshal(map[string]any{"event": "app_deauthorized", "event_ts": 1, "payload": map[string]any{
		"account_id": "acc-1", "user_id": userID, "client_id": clientID, "signature": "x", "deauthorization_time": "2026-11-30T10:00:00Z"}})
	return string(raw)
}

func TestZoomDeauthorize(t *testing.T) {
	e := newEnvWith(t, func(c *config.Config) { c.Zoom.WebhookSecret = hookSecret })
	b := e.workspace(pro, "member")
	e.zoomConnect(b, "")
	other := e.workspace(pro, "member") // the same Zoom user in another workspace
	e.zoomConnect(other, "")
	connected := func(b *browser) bool {
		_, err := e.st.ZoomConnection(context.Background(), b.ws, b.userID)
		return !errors.Is(err, store.ErrNotFound)
	}
	for _, tc := range []struct {
		name   string
		body   string
		at     time.Duration
		secret string
		status int
		gone   bool
	}{
		{"url validation", `{"event":"endpoint.url_validation","payload":{"plainToken":"qgg8vlvZRS6UYooatFL8Aw"}}`, 0, hookSecret, 200, false},
		{"another secret", deauthorized("z-100", "zid"), 0, "guess", 401, false},
		{"stale", deauthorized("z-100", "zid"), -6 * time.Minute, hookSecret, 401, false},
		{"from the future", deauthorized("z-100", "zid"), 6 * time.Minute, hookSecret, 401, false},
		{"unknown user", deauthorized("z-unknown", "zid"), 0, hookSecret, 200, false},
		{"another app", deauthorized("z-100", "someone-else"), 0, hookSecret, 200, false},
		{"other events", `{"event":"meeting.started","payload":{}}`, 0, hookSecret, 200, false},
		{"not json", `nope`, 0, hookSecret, 400, false},
		{"deauthorized", deauthorized("z-100", "zid"), -4 * time.Minute, hookSecret, 200, true},
		{"again", deauthorized("z-100", "zid"), 0, hookSecret, 200, true},
	} {
		status, out := e.zoomHook(tc.body, e.clock.Add(tc.at), tc.secret)
		if status != tc.status {
			t.Fatalf("%s: %d", tc.name, status)
		}
		if tc.name == "url validation" && (out["plainToken"] != "qgg8vlvZRS6UYooatFL8Aw" || out["encryptedToken"] != sign(hookSecret, "qgg8vlvZRS6UYooatFL8Aw")) {
			t.Fatalf("challenge: %v", out)
		}
		if connected(b) == tc.gone || connected(other) == tc.gone {
			t.Fatalf("%s: connected %v %v", tc.name, connected(b), connected(other))
		}
	}
	for _, m := range []*browser{b, other} {
		if e.count(`SELECT count(*) FROM financial_events WHERE workspace_id = $1 AND kind = 'scheduling.zoom_deauthorized' AND actor_id IS NULL`, m.ws) != 1 {
			t.Fatalf("%s: deauthorization audited once", m.ws)
		}
		if e.count(`SELECT count(*) FROM notifications WHERE user_id = $1 AND event = 'scheduling.calendar_disconnected'
			AND data->>'provider' = 'zoom'`, m.userID) != 1 {
			t.Fatalf("%s: the member was not told once", m.ws)
		}
	}
}

func TestZoomDeauthorizeWithoutSecret(t *testing.T) {
	e := newEnv(t)
	if status, _ := e.zoomHook(deauthorized("z-100", "zid"), e.clock, ""); status != http.StatusNotFound {
		t.Fatalf("without ZOOM_WEBHOOK_SECRET: %d", status)
	}
}
