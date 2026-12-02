package instalments

import (
	"context"
	"fmt"
	"net/url"
	"slices"
	"time"

	"helvetly.com/api/internal/engagements"
	"helvetly.com/api/internal/store"
)

func swissDate(d string) string {
	t, err := time.Parse(time.DateOnly, d)
	if err != nil {
		return d
	}
	return t.Format("02.01.2006")
}

// DigestWorkspaces: the workspaces with lines for the "Instalments" section at now.
func (s *Service) DigestWorkspaces(ctx context.Context, now time.Time) ([]store.Workspace, error) {
	return s.db.InstalmentDigestWorkspaces(ctx, now)
}

// DigestSection is the "Instalments" section of the engagements digest: instalments overdue and due in the next 7
// days (schedules and plan partials), plan items not issued although their day came, and partials issued in the
// last 24 hours.
func (s *Service) DigestSection(ctx context.Context, ws store.Workspace, now time.Time) (string, []engagements.DigestLine, error) {
	rows, err := s.db.DigestRows(ctx, ws.ID, now)
	if err != nil {
		return "", nil, fmt.Errorf("digest rows: %w", err)
	}
	notIssued := "Not issued yet: "
	if slices.ContainsFunc(rows, func(r store.DigestRow) bool { return r.Kind == "not_issued" }) {
		if over, err := s.overLimit(ctx, ws); err != nil {
			return "", nil, err
		} else if over {
			notIssued = "Plan invoice not issued: plan limit reached: "
		}
	}
	lines := make([]engagements.DigestLine, len(rows))
	for i, r := range rows {
		text := fmt.Sprintf("%s, instalment %d/%d, %s: %s %s, due %s", r.Number, r.Seq, r.Count, r.ClientName, r.Currency,
			r.Open.Swiss("'"), swissDate(r.DueDate))
		switch r.Kind {
		case "overdue":
			text = "Overdue: " + text
		case "issued":
			text = fmt.Sprintf("Issued %s, instalment %d/%d, %s", r.Number, r.Seq, r.Count, r.ClientName)
		case "send_original":
			text = fmt.Sprintf("Send original invoice %s to %s. Automatic delivery retries have ended.", r.Number, r.ClientName)
		case "check_delivery":
			text = fmt.Sprintf("Check delivery of original invoice %s to %s before resending.", r.Number, r.ClientName)
		case "not_issued":
			text = fmt.Sprintf("%sinstalment %d/%d, %s, due %s", notIssued, r.Seq, r.Count, r.ClientName, swissDate(r.DueDate))
		}
		lines[i] = engagements.DigestLine{Key: fmt.Sprintf("%s:%s:%d", r.Kind, r.InvoiceID, r.Seq), Text: text, Path: invoicePath(r.InvoiceID)}
	}
	return "Instalments", lines, nil
}

func invoicePath(id string) string { return "/invoices?id=" + url.QueryEscape(id) }
