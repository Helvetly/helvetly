package engagements

import (
	"net/http"
	"slices"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

var errSettingsForbidden = auth.Error(http.StatusForbidden, "forbidden", "Only owners and admins can change the engagement settings.", nil)

func (s *Service) registerSettings(mux *http.ServeMux) {
	handle := func(pattern string, h func(http.ResponseWriter, *http.Request, store.Session) error) {
		mux.HandleFunc(pattern, s.auth.SignedIn(func(w http.ResponseWriter, r *http.Request, sess store.Session) {
			if err := h(w, r, sess); err != nil {
				s.auth.WriteError(w, r, err)
			}
		}))
	}
	handle("GET /api/v1/engagement-settings", func(w http.ResponseWriter, r *http.Request, sess store.Session) error {
		got, err := s.db.EngagementSettings(r.Context(), sess.Workspace.ID)
		if err != nil {
			return err
		}
		auth.WriteJSON(w, http.StatusOK, data(got))
		return nil
	})
	handle("PUT /api/v1/engagement-settings", func(w http.ResponseWriter, r *http.Request, sess store.Session) error {
		if !canManage(sess) {
			return errSettingsForbidden
		}
		var body struct {
			Digest          *bool   `json:"digest"`
			DigestFrequency *string `json:"digest_frequency"`
			DigestWeekday   *int    `json:"digest_weekday"`
		}
		if !s.auth.Decode(w, r, &body) {
			return nil
		}
		if body.Digest == nil {
			return validationFailed(map[string]string{"digest": "Choose on or off."})
		}
		put, err := s.db.EngagementSettings(r.Context(), sess.Workspace.ID)
		if err != nil {
			return err
		}
		put.Digest = *body.Digest
		if body.DigestFrequency != nil { // a client that sends only the switch keeps the schedule
			if !slices.Contains(store.DigestFrequencies, *body.DigestFrequency) {
				return validationFailed(map[string]string{"digest_frequency": "Choose daily, weekly, every two weeks or monthly."})
			}
			put.DigestFrequency = *body.DigestFrequency
		}
		if body.DigestWeekday != nil {
			if *body.DigestWeekday < 0 || *body.DigestWeekday > 6 {
				return validationFailed(map[string]string{"digest_weekday": "Choose a day of the week."})
			}
			put.DigestWeekday = *body.DigestWeekday
		}
		if put.Digest { // switching the digest off stays possible on every plan
			if err := s.db.RequireFeature(r.Context(), sess.Workspace.ID, store.FeatureEngagementAutomation); err != nil {
				return err
			}
		}
		if err := s.db.PutEngagementSettings(r.Context(), sess.Workspace.ID, put, s.now()); err != nil {
			return err
		}
		auth.WriteJSON(w, http.StatusOK, data(put))
		return nil
	})
}
