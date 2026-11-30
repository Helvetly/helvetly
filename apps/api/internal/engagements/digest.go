package engagements

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"time"

	"helvetly.com/api/internal/emailtemplate"
	"helvetly.com/api/internal/mail"
	"helvetly.com/api/internal/store"
)

// noticeKinds are the engagement notice sections in the order the digest lists them.
var noticeKinds = []struct{ kind, icon string }{
	{"draft_created", "＋"}, {"period_closed", "✓"}, {"ending_soon", "◷"}, {"under_pace", "↗"},
}

// DigestLine is one line of a digest section; Path is relative to the platform origin. Key names what the line is
// about (kind, record and step), the same from one day to the next while nothing changed: between two full roundups
// only lines with a key no digest since the last roundup had are mailed.
type DigestLine struct{ Key, Text, Path string }

// DigestSource adds a section to a workspace's digest (instalments: "Instalments"); no lines, no section.
// DigestWorkspaces lists the workspaces it has lines for, so they get a digest without engagement notices.
type DigestSource interface {
	DigestWorkspaces(ctx context.Context, now time.Time) ([]store.Workspace, error)
	DigestSection(ctx context.Context, ws store.Workspace, now time.Time) (heading string, lines []DigestLine, err error)
}

// AddDigestSource adds src's section to every digest.
func (s *Service) AddDigestSource(src DigestSource) { s.sources = append(s.sources, src) }

type digestSection struct {
	heading, icon, description string
	lines                      []DigestLine
}

// digestMessage lists the notices grouped by kind, each linking to its engagement, then the sources' sections: the
// full roundup, or (roundup false) the email of what is new since it.
func digestMessage(language, to, workspace string, roundup bool, notices []store.EngagementNotice, publicURL string, extra ...digestSection) mail.Message {
	words := emailtemplate.Roundup(language)
	var sections []digestSection
	for _, k := range noticeKinds {
		var lines []DigestLine
		for _, n := range notices {
			if n.Kind == k.kind {
				lines = append(lines, DigestLine{Text: fmt.Sprintf("#%d %s", n.Number, n.Title), Path: "/engagements?id=" + url.QueryEscape(n.EngagementID)})
			}
		}
		if len(lines) > 0 {
			sections = append(sections, digestSection{heading: words.Notices[k.kind][0], icon: k.icon, description: words.Notices[k.kind][1], lines: lines})
		}
	}
	sections = append(sections, extra...)
	title, lead, subject, subjectOne := words.Title, words.Lead, words.Subject, words.SubjectOne
	if !roundup {
		title, lead, subject, subjectOne = words.NewTitle, words.NewLead, words.NewSubject, words.NewSubjectOne
	}
	l := mail.NewLetter(language).Lead(emailtemplate.Render(emailtemplate.Template{Body: lead}, map[string]string{"workspace": workspace}).Body)
	updates := 0
	for _, sec := range sections {
		links := make([]mail.Link, 0, len(sec.lines))
		for _, line := range sec.lines {
			links = append(links, mail.Link{Label: line.Text, URL: publicURL + line.Path})
		}
		l.Section(sec.heading, sec.icon, sec.description, links...)
		updates += len(links)
	}
	if updates == 1 {
		subject = subjectOne
	}
	subject = emailtemplate.Render(emailtemplate.Template{Subject: subject}, map[string]string{"count": strconv.Itoa(updates)}).Subject
	return mail.Message{To: []string{to}, Subject: subject, Members: true, Text: l.Text(), HTML: mail.Title(title) + l.HTML()}
}

// biweeklyEpoch is a Monday: a biweekly roundup falls in the even weeks counted from it.
var biweeklyEpoch = time.Date(1970, 1, 5, 0, 0, 0, 0, time.UTC)

// roundupDay is the latest civil day on or before day (midnight UTC) the full roundup is scheduled for.
func roundupDay(s store.EngagementSettings, day time.Time) time.Time {
	switch s.DigestFrequency {
	case "daily":
		return day
	case "monthly":
		return time.Date(day.Year(), day.Month(), 1, 0, 0, 0, 0, time.UTC)
	}
	day = day.AddDate(0, 0, -((int(day.Weekday()) - s.DigestWeekday + 7) % 7))
	if s.DigestFrequency == "biweekly" && int(day.Sub(biweeklyEpoch).Hours()/24)/7%2 == 1 {
		day = day.AddDate(0, 0, -7)
	}
	return day
}

// roundupDue: the full roundup goes out on the first digest day from its scheduled day on (a missed day catches up
// once), and on the first digest of a workspace that never had one.
func roundupDue(s store.EngagementSettings, day, lastRoundup time.Time) bool {
	return lastRoundup.IsZero() || lastRoundup.Before(roundupDay(s, day))
}

// newLines keeps the lines whose key no digest since the last roundup mailed, and the sections left with any.
func newLines(sections []digestSection, mailed []string) []digestSection {
	var out []digestSection
	for _, sec := range sections {
		lines := slices.DeleteFunc(slices.Clone(sec.lines), func(l DigestLine) bool { return slices.Contains(mailed, l.Key) })
		if len(lines) > 0 {
			sec.lines = lines
			out = append(out, sec)
		}
	}
	return out
}

// errDigestSent rolls back a digest's claims when another instance mailed the day's first.
var errDigestSent = errors.New("digest already sent today")

// digestLanguage: members have no language of their own on the server, and the sources write their lines in English.
const digestLanguage = "en"

// digestFrom is the local hour the daily digest may go out.
const digestFrom = 7

// sendDigests mails each workspace's owners and admins, from 07:00 local time and at most once a day, the full
// roundup on its schedule and in between what is new: un-notified notices and lines no digest since the roundup had.
func (s *Service) sendDigests(ctx context.Context, now time.Time) {
	if s.mailer == nil {
		return
	}
	workspaces, err := s.db.DigestWorkspaces(ctx)
	if err != nil {
		s.log.ErrorContext(ctx, "engagement digest workspaces", "error", err)
		return
	}
	for _, src := range s.sources {
		more, err := src.DigestWorkspaces(ctx, now)
		if err != nil {
			s.log.ErrorContext(ctx, "digest source workspaces", "error", err)
			continue
		}
		for _, ws := range more {
			if !slices.ContainsFunc(workspaces, func(w store.Workspace) bool { return w.ID == ws.ID }) {
				workspaces = append(workspaces, ws)
			}
		}
	}
	for _, ws := range workspaces {
		if now.In(ws.Location()).Hour() < digestFrom {
			continue
		}
		if err := s.digest(ctx, ws, now); err != nil {
			s.log.ErrorContext(ctx, "engagement digest", "workspace", ws.ID, "error", err)
		}
	}
}

func (s *Service) digest(ctx context.Context, ws store.Workspace, now time.Time) error {
	if on, err := s.db.FeatureAllowed(ctx, ws.ID, store.FeatureEngagementAutomation); err != nil || !on {
		return err // a scheduled digest is an automation: it waits for a plan with them
	}
	if wait, err := s.db.AutomationWaits(ctx, ws.ID, store.AutomationActions, store.EmailRecipients); err != nil || wait {
		return err // no room for it this month at this cap: the notices wait for a new month or a bigger cap
	}
	var sections []digestSection
	for _, src := range s.sources {
		heading, lines, err := src.DigestSection(ctx, ws, now)
		if err != nil {
			s.log.ErrorContext(ctx, "digest section", "workspace", ws.ID, "error", err)
			continue
		}
		if len(lines) > 0 {
			sections = append(sections, digestSection{heading: heading, icon: "◷", lines: lines})
		}
	}
	err := s.db.Tx(ctx, func(q store.Q) error {
		settings, err := q.EngagementSettings(ctx, ws.ID)
		if err != nil || !settings.Digest {
			return err
		}
		users, _, err := q.DigestRecipients(ctx, ws.ID)
		if err != nil || len(users) == 0 {
			return err
		}
		today := ws.Today(now)
		lastRoundup, mailed, sent, err := q.DigestHistory(ctx, ws.ID, today)
		if err != nil || sent {
			return err // at most one a day: later notices and lines wait for tomorrow's
		}
		notices, err := q.ClaimNotices(ctx, ws.ID, now)
		if err != nil {
			return err
		}
		day, err := time.Parse(time.DateOnly, today)
		if err != nil {
			return err
		}
		roundup := roundupDue(settings, day, lastRoundup)
		if !roundup {
			sections = newLines(sections, mailed)
		}
		if len(notices) == 0 && len(sections) == 0 {
			return nil
		}
		var keys []string
		for _, sec := range sections {
			for _, line := range sec.lines {
				keys = append(keys, line.Key)
			}
		}
		if claimed, err := q.ClaimDigestDay(ctx, ws.ID, today, keys, roundup); err != nil {
			return err
		} else if !claimed {
			return errDigestSent
		}
		if err := q.Admit(ctx, ws.ID, store.AutomationActions, int64(len(users))); err != nil {
			return err
		}
		m := digestMessage(digestLanguage, "", ws.Name, roundup, notices, s.publicURL, sections...)
		return q.QueueDigest(ctx, ws.ID, today+":day", users, store.DigestBody{Subject: m.Subject, Text: m.Text, HTML: m.HTML})
	})
	if errors.Is(err, errDigestSent) {
		err = nil
	}
	if err != nil && !errors.Is(err, store.ErrAdmissionDenied) {
		return err
	}
	pending, err := s.db.PendingDigestDeliveries(ctx, ws.ID)
	if err != nil {
		return err
	}
	for _, d := range pending {
		if err := s.sendDigestDelivery(ctx, ws.ID, d, now); err != nil {
			s.log.ErrorContext(ctx, "engagement digest mail", "workspace", ws.ID, "error", err)
		}
	}
	return nil
}

func (s *Service) sendDigestDelivery(ctx context.Context, workspaceID string, d store.DigestDelivery, now time.Time) error {
	action := "engagements.digest:" + d.Occurrence + ":" + d.UserID
	var m mail.Message
	err := s.db.Tx(ctx, func(q store.Q) error {
		if err := q.RequireFeature(ctx, workspaceID, store.FeatureEngagementAutomation); err != nil {
			return err
		}
		email, body, err := q.ClaimDigestDelivery(ctx, workspaceID, d)
		if err != nil {
			return err
		}
		m = mail.Message{Workspace: workspaceID, Members: true, To: []string{email}, Subject: body.Subject, Text: body.Text, HTML: body.HTML}
		return q.ReserveAutomation(ctx, workspaceID, action, now)
	})
	if errors.Is(err, store.ErrNotFound) || errors.Is(err, store.ErrAdmissionDenied) || errors.Is(err, store.ErrFeatureDenied) {
		return nil
	}
	if err != nil {
		return err
	}

	sendErr := s.mailer.Send(ctx, m)
	done := context.WithoutCancel(ctx)
	err = s.db.Tx(done, func(q store.Q) error {
		state := "accepted"
		if sendErr != nil && !errors.Is(sendErr, mail.ErrUncertain) {
			if err := q.ReleaseAutomation(done, workspaceID, action); err != nil {
				return err
			}
			state = "pending"
		} else {
			if err := q.SettleAutomation(done, workspaceID, action, now); err != nil {
				return err
			}
			if sendErr != nil {
				state = "uncertain"
			}
		}
		return q.FinishDigestDelivery(done, workspaceID, d, state)
	})
	return errors.Join(sendErr, err)
}
