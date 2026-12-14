// Package inbound receives clients' answers to session invitations. An invitation's ORGANIZER is a reply address on
// INBOUND_EMAIL_DOMAIN, which Resend receives; Resend posts email.received to /api/webhooks/resend (signed through
// Svix), the email is read from Resend's API and its iCalendar REPLY applied to the session (scheduling.ApplyReply).
package inbound

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/http"
	"net/mail"
	"net/url"
	"strconv"
	"strings"
	"time"

	"helvetly.com/api/internal/config"
	"helvetly.com/api/internal/ical"
	"helvetly.com/api/internal/store"
)

const (
	maxWebhook  = 256 << 10 // the event is metadata only
	maxAPI      = 1 << 20   // a received email's JSON (its HTML inlined)
	maxRaw      = 10 << 20  // the whole message
	maxCalendar = 1 << 20   // one calendar attachment
	tolerance   = 5 * time.Minute
)

// Replies is what the webhook uses of scheduling.Service.
type Replies interface {
	ReplyWorkspace(addr string) (string, bool)
	ApplyReply(ctx context.Context, workspaceID string, r ical.Reply) (bool, error)
}

type Service struct {
	cfg     config.Inbound
	db      *store.Store
	replies Replies
	http    *http.Client
	log     *slog.Logger
	now     func() time.Time
}

func New(cfg config.Inbound, db *store.Store, r Replies, log *slog.Logger) *Service {
	return &Service{cfg: cfg, db: db, replies: r, http: &http.Client{Timeout: 15 * time.Second}, log: log, now: time.Now}
}

// Register adds the webhook; without the settings there is none (404).
func (s *Service) Register(mux *http.ServeMux) {
	if s.cfg.Enabled() {
		mux.HandleFunc("POST /api/webhooks/resend", s.webhook)
	}
}

type event struct {
	Type string `json:"type"`
	Data struct {
		EmailID     string   `json:"email_id"`
		To          []string `json:"to"`
		Cc          []string `json:"cc"`
		ReceivedFor []string `json:"received_for"`
	} `json:"data"`
}

// webhook answers 2xx for anything that is not a usable reply, so Resend does not retry it, and 5xx only when
// reading or applying it failed on the way (Resend retries; the email is handled at most once).
func (s *Service) webhook(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, maxWebhook+1))
	if err != nil || len(body) > maxWebhook {
		http.Error(w, "request too large", http.StatusRequestEntityTooLarge)
		return
	}
	if !verify(s.cfg.WebhookSecret, r.Header, body, s.now()) {
		http.Error(w, "invalid signature", http.StatusUnauthorized)
		return
	}
	var ev event
	if json.Unmarshal(body, &ev) != nil || ev.Type != "email.received" || ev.Data.EmailID == "" || len(ev.Data.EmailID) > 100 {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	workspaceID := ""
	for _, a := range append(append(ev.Data.To, ev.Data.Cc...), ev.Data.ReceivedFor...) {
		if addr, err := mail.ParseAddress(a); err == nil {
			a = addr.Address
		}
		if id, ok := s.replies.ReplyWorkspace(a); ok {
			workspaceID = id
			break
		}
	}
	if workspaceID == "" {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	ctx := r.Context()
	if fresh, err := s.db.Q.ClaimInboundEmail(ctx, ev.Data.EmailID); err != nil || !fresh {
		s.answer(w, r, err)
		return
	}
	if err := s.handle(ctx, workspaceID, ev.Data.EmailID); err != nil {
		// Let Resend's retry handle it again.
		if rerr := s.db.Q.ReleaseInboundEmail(context.WithoutCancel(ctx), ev.Data.EmailID); rerr != nil {
			err = errors.Join(err, rerr)
		}
		s.answer(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) answer(w http.ResponseWriter, r *http.Request, err error) {
	if err == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	s.log.ErrorContext(r.Context(), "inbound email", "error", err)
	http.Error(w, "try again", http.StatusServiceUnavailable)
}

type received struct {
	From           string `json:"from"`
	Authentication struct {
		DMARC string `json:"dmarc"`
	} `json:"authentication"`
	Raw *struct {
		DownloadURL string `json:"download_url"`
	} `json:"raw"`
	Attachments []attachment `json:"attachments"`
}

type attachment struct {
	ID          string `json:"id"`
	Filename    string `json:"filename"`
	ContentType string `json:"content_type"`
	Size        int64  `json:"size"`
	DownloadURL string `json:"download_url"`
}

func isCalendar(contentType, filename string) bool {
	t, _, _ := mime.ParseMediaType(contentType)
	return t == "text/calendar" || t == "application/ics" || strings.HasSuffix(strings.ToLower(filename), ".ics")
}

// handle reads the email and applies each answer in its calendar parts from its sender, the attendee themselves.
func (s *Service) handle(ctx context.Context, workspaceID, emailID string) error {
	var e received
	if err := s.getJSON(ctx, s.cfg.APIURL+"/emails/receiving/"+url.PathEscape(emailID), &e); err != nil {
		return err
	}
	from, err := mail.ParseAddress(e.From)
	if err != nil || strings.EqualFold(e.Authentication.DMARC, "fail") {
		return nil // no sender to check the answer against, or one its domain disowns
	}
	var calendars [][]byte
	if e.Raw != nil && e.Raw.DownloadURL != "" {
		raw, err := s.download(ctx, e.Raw.DownloadURL, maxRaw)
		if err != nil {
			return err
		}
		calendars = calendarParts(raw)
	}
	if len(calendars) == 0 && hasCalendar(e.Attachments) {
		var list struct {
			Data []attachment `json:"data"`
		}
		if err := s.getJSON(ctx, s.cfg.APIURL+"/emails/receiving/"+url.PathEscape(emailID)+"/attachments?limit=100", &list); err != nil {
			return err
		}
		for _, a := range list.Data {
			if !isCalendar(a.ContentType, a.Filename) || a.Size > maxCalendar {
				continue
			}
			b, err := s.download(ctx, a.DownloadURL, maxCalendar)
			if err != nil {
				return err
			}
			calendars = append(calendars, b)
		}
	}
	for _, c := range calendars {
		for _, reply := range ical.ParseReply(c) {
			if !strings.EqualFold(reply.Attendee, from.Address) {
				continue // only the attendee answers for themselves
			}
			if _, err := s.replies.ApplyReply(ctx, workspaceID, reply); err != nil {
				return err
			}
		}
	}
	return nil
}

func hasCalendar(list []attachment) bool {
	for _, a := range list {
		if isCalendar(a.ContentType, a.Filename) {
			return true
		}
	}
	return false
}

func (s *Service) getJSON(ctx context.Context, u string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+s.cfg.APIKey)
	req.Header.Set("Accept", "application/json")
	res, err := s.http.Do(req)
	if err != nil {
		return fmt.Errorf("resend: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("resend %s: %s", req.URL.Path, res.Status)
	}
	return json.NewDecoder(io.LimitReader(res.Body, maxAPI)).Decode(out)
}

// download fetches a file Resend named, only over https (or from the API's own origin, which tests replace).
func (s *Service) download(ctx context.Context, raw string, limit int64) ([]byte, error) {
	u, err := url.Parse(raw)
	api, _ := url.Parse(s.cfg.APIURL)
	if err != nil || u.Host == "" || u.Scheme != "https" && (api == nil || u.Scheme != api.Scheme || u.Host != api.Host) {
		return nil, fmt.Errorf("resend download url %q refused", raw)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	res, err := s.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("resend download: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("resend download: %s", res.Status)
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err == nil && int64(len(b)) > limit {
		err = fmt.Errorf("resend download larger than %d bytes", limit)
	}
	return b, err
}

// calendarParts are the message's text/calendar (and .ics) parts, decoded, wherever they sit: the inline
// alternative mail clients send their answer in, or an attachment.
func calendarParts(raw []byte) [][]byte {
	msg, err := mail.ReadMessage(bytes.NewReader(raw))
	if err != nil {
		return nil
	}
	var out [][]byte
	walk(msg.Header, msg.Body, 0, &out)
	return out
}

type header interface{ Get(string) string }

func walk(h header, body io.Reader, depth int, out *[][]byte) {
	if depth > 5 || len(*out) >= 10 {
		return
	}
	ct := h.Get("Content-Type")
	t, params, err := mime.ParseMediaType(ct)
	if err != nil {
		t = "text/plain"
	}
	if strings.HasPrefix(t, "multipart/") {
		r := multipart.NewReader(body, params["boundary"])
		for {
			p, err := r.NextRawPart() // keeps the transfer encoding for decode
			if err != nil {
				return
			}
			walk(p.Header, p, depth+1, out)
		}
	}
	_, dparams, _ := mime.ParseMediaType(h.Get("Content-Disposition"))
	if !isCalendar(t, cmpOr(dparams["filename"], params["name"])) {
		return
	}
	var r io.Reader = io.LimitReader(body, maxCalendar*2)
	switch strings.ToLower(strings.TrimSpace(h.Get("Content-Transfer-Encoding"))) {
	case "base64":
		r = base64.NewDecoder(base64.StdEncoding, r) // skips the line breaks
	case "quoted-printable":
		r = quotedprintable.NewReader(r)
	}
	if b, err := io.ReadAll(io.LimitReader(r, maxCalendar)); err == nil && len(b) > 0 {
		*out = append(*out, b)
	}
}

func cmpOr(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

// verify checks a Svix signature: base64 HMAC-SHA256 of "id.timestamp.body" under the secret after whsec_, one of
// the space-separated "v1,<signature>" values, and a timestamp within five minutes of now.
func verify(secret string, h http.Header, body []byte, now time.Time) bool {
	id, ts, sigs := h.Get("svix-id"), h.Get("svix-timestamp"), h.Get("svix-signature")
	key, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(secret, "whsec_"))
	if err != nil || id == "" || sigs == "" {
		return false
	}
	sec, err := strconv.ParseInt(ts, 10, 64)
	if err != nil || now.Sub(time.Unix(sec, 0)).Abs() > tolerance {
		return false
	}
	m := hmac.New(sha256.New, key)
	m.Write([]byte(id + "." + ts + "."))
	m.Write(body)
	want := []byte(base64.StdEncoding.EncodeToString(m.Sum(nil)))
	for _, s := range strings.Fields(sigs) {
		if v, sig, ok := strings.Cut(s, ","); ok && v == "v1" && hmac.Equal([]byte(sig), want) {
			return true
		}
	}
	return false
}
