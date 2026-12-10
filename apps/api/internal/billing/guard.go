package billing

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"
	"time"

	"helvetly.com/api/internal/aimodel"
	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

// guarded lists writes that receive an early quota check. Canonical writes enforce
// the same quota in their transaction; uploads admit exact new stored bytes after hashing.
var guarded = map[string]Limit{
	"POST /api/v1/members/invitations":     Members,
	"POST /api/v1/clients":                 Clients,
	"POST /api/v1/clients/{id}/files":      Storage,
	"POST /api/v1/invoices":                Invoices,
	"POST /api/v1/invoices/{id}/duplicate": Invoices,
	"POST /api/v1/expenses":                Expenses,
	"POST /api/v1/expenses/{id}/duplicate": Expenses,
	"POST /api/v1/products":                Products,
	"POST /api/v1/products/{id}/duplicate": Products,
	"POST /api/v1/engagements":             Engagements,
	"POST /api/v1/engagements/{id}/renew":  Engagements,
	"POST /api/v1/engagements/{id}/resume": Engagements,
	"POST /api/v1/signatures":              Signatures,
	"POST /api/v1/documents":               Storage,
	"POST /api/v1/documents/{id}/copy":     Storage,
	"POST /api/v1/expenses/{id}/receipts":  Storage,
}

// gated lists the routes that need a plan feature (features.go): what adds to, configures or generates from a
// module. Reading what a workspace has, and removing it, stays in every plan, so a downgrade never locks data away.
// The canonical writes, imports, Heidi and the jobs check the same features themselves (store.RequireFeature).
var gated = map[string]Feature{
	"POST /api/v1/account/tokens": APIAccess,

	"POST /api/v1/heidi/chat":         store.FeatureHeidi,
	"POST /api/v1/heidi/chat/confirm": store.FeatureHeidi,
	"GET /api/v1/heidi/suggestions":   store.FeatureHeidi,
	"POST /api/v1/ai/write":           store.FeatureHeidi,

	"POST /api/v1/templates":                    store.FeatureDocumentTemplates,
	"PUT /api/v1/templates/{id}":                store.FeatureDocumentTemplates,
	"POST /api/v1/templates/{id}/documents":     store.FeatureDocumentTemplates,
	"POST /api/v1/quotes/{id}/contract-draft":   store.FeatureDocumentTemplates,
	"POST /api/v1/quotes/{id}/contract-drafts":  store.FeatureDocumentTemplates,
	"POST /api/v1/quotes/{id}/contract-preview": store.FeatureDocumentTemplates,
	"POST /api/v1/quotes/{id}/contracts":        store.FeatureDocumentTemplates,
	"POST /api/v1/documents/ai/drafts":          store.FeatureDocumentTemplates,
	"POST /api/v1/documents/ai/preview":         store.FeatureDocumentTemplates,
	"POST /api/v1/documents/ai/documents":       store.FeatureDocumentTemplates,

	"POST /api/v1/signatures": store.FeatureSimpleSignatures,

	"GET /api/v1/vat-return":          store.FeatureVATReturns,
	"PUT /api/v1/vat-return/settings": store.FeatureVATReturns,

	"POST /api/v1/invoices/{id}/correct":     store.FeatureInvoiceCorrections,
	"POST /api/v1/invoices/{id}/credit-note": store.FeatureInvoiceCorrections,
	"POST /api/v1/invoices/{id}/debit-note":  store.FeatureInvoiceCorrections,
	"POST /api/v1/invoices/{id}/void":        store.FeatureInvoiceCorrections,

	"POST /api/v1/expenses":                 store.FeatureExpenses,
	"PATCH /api/v1/expenses/{id}":           store.FeatureExpenses,
	"POST /api/v1/expenses/{id}/duplicate":  store.FeatureExpenses,
	"POST /api/v1/expenses/{id}/receipts":   store.FeatureExpenses,
	"POST /api/v1/expenses/{id}/book":       store.FeatureExpenses,
	"POST /api/v1/expenses/preview":         store.FeatureExpenses,
	"POST /api/v1/expense-categories":       store.FeatureExpenses,
	"PATCH /api/v1/expense-categories/{id}": store.FeatureExpenses,

	"GET /api/v1/ledger":                 store.FeatureLedgerExports,
	"GET /api/v1/ledger/journal":         store.FeatureLedgerExports,
	"GET /api/v1/ledger/accounts/{code}": store.FeatureLedgerExports,
	"GET /api/v1/ledger/export":          store.FeatureLedgerExports,
	"GET /api/v1/ledger/quickbooks":      store.FeatureLedgerExports,
	"GET /api/v1/ledger/1099":            store.FeatureLedgerExports,
	"PUT /api/v1/ledger/settings":        store.FeatureLedgerExports,

	"GET /api/v1/workspace/export":                store.FeatureDataExport,
	"GET /api/v1/clients/export":                  store.FeatureDataExport,
	"GET /api/v1/products/export":                 store.FeatureDataExport,
	"GET /api/v1/invoices/export":                 store.FeatureDataExport,
	"GET /api/v1/quotes/export":                   store.FeatureDataExport,
	"GET /api/v1/expenses/export":                 store.FeatureDataExport,
	"GET /api/v1/engagements/export":              store.FeatureDataExport,
	"GET /api/v1/engagements/{id}/entries/export": store.FeatureDataExport,
	"GET /api/v1/audit-log/export":                store.FeatureDataExport,

	"POST /api/v1/invoices/{id}/dunning/send":   store.FeatureInvoiceReminders,
	"POST /api/v1/invoices/{id}/dunning/resume": store.FeatureInvoiceReminders,
	"POST /api/v1/invoices/{id}/plan":           store.FeatureInvoiceInstalments,
	"POST /api/v1/instalment-plans/{id}/resume": store.FeatureInvoiceInstalments,

	"GET /api/v1/invoices/{id}/einvoice":                   store.FeatureEInvoiceXML,
	"POST /api/v1/invoices/{id}/transmissions":             store.FeatureEInvoiceXML,
	"POST /api/v1/invoices/{id}/transmissions/{tid}/retry": store.FeatureEInvoiceXML,
	"PUT /api/v1/transmission-channels/{name}/credentials": store.FeatureEInvoiceXML,

	"POST /api/v1/clients/{id}/portal-invitation":                       store.FeatureClientPortal,
	"POST /api/v1/clients/{id}/contacts/{contact_id}/portal-invitation": store.FeatureClientPortal,
	"POST /api/v1/documents/{id}/shares":                                store.FeatureClientPortal, // a share shows the document in the portal
	"PUT /api/v1/workspace/portal/domain":                               store.FeatureCustomPortalDomain,
}

// Guard gives an early answer for writes that exceed a plan (Free's without a paid one) or need a feature it lacks. Transactional canonical-write admission also covers jobs and races.
func (s *Service) Guard(next http.Handler) http.Handler {
	routes := http.NewServeMux()
	patterns := slices.Collect(maps.Keys(guarded))
	for p := range gated {
		if _, ok := guarded[p]; !ok {
			patterns = append(patterns, p)
		}
	}
	for _, pattern := range patterns {
		limited := s.limit(next, pattern)
		feature, ok := gated[pattern]
		if !ok {
			routes.Handle(pattern, limited)
			continue
		}
		routes.Handle(pattern, s.auth.SignedIn(func(w http.ResponseWriter, r *http.Request, sess store.Session) {
			if err := s.Require(r.Context(), s.db.Q, sess.Workspace.ID, feature); err != nil {
				s.writeError(w, r, err)
				return
			}
			limited.ServeHTTP(w, r)
		}))
	}
	limited := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, pattern := routes.Handler(r); pattern != "" {
			routes.ServeHTTP(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !s.enabled {
			next.ServeHTTP(w, r)
			return
		}
		limited.ServeHTTP(w, r)
	})
}

// StorageCapacity reports the effective byte limit, or Unlimited for uncapped storage.
func (s *Service) StorageCapacity(ctx context.Context, workspaceID string) (int64, error) {
	rights, err := s.Entitlements(ctx, s.db.Q, workspaceID)
	if err != nil {
		return 0, err
	}
	return rights.Cap(Storage)
}

// AllowStorage checks exact new bytes inside the upload transaction. Existing hashes add zero bytes.
func (s *Service) AllowStorage(ctx context.Context, q store.Q, sess store.Session, add int64) error {
	return s.AllowResource(ctx, q, sess.Workspace.ID, string(Storage), add)
}

// AITokens is Heidi's monthly model token allowance (an aimodel.Allowance of aimodel.PoolHeidi): its plan's
// ai_tokens_per_month, pooled by paid seats (the trial's), plus what Heidi's AI token packs give this month; none
// without a plan, unlimited (-1) when billing is off.
func (s *Service) AITokens(ctx context.Context, q store.Q, workspaceID string) (int64, error) {
	return s.poolAllowance(ctx, q, workspaceID, AITokens, aimodel.PoolHeidi)
}

// AICost is Heidi's monthly model cost guard in micro-USD (an aimodel.Allowance of aimodel.PoolHeidi): its offer's
// ai_cost_usd_micros, pooled by paid seats (the trial's, within the day's trial budget), plus the cost guard its packs'
// tokens carry; none without a plan or while a payment is overdue, unlimited (-1) when billing is off.
func (s *Service) AICost(ctx context.Context, q store.Q, workspaceID string) (int64, error) {
	return s.poolAllowance(ctx, q, workspaceID, AICost, aimodel.PoolHeidi)
}

// AIAutomationTokens is the automation pool's monthly token allowance (an aimodel.Allowance of
// aimodel.PoolAutomation, for AI import and automatic filing), as AITokens is Heidi's: its own plan value and packs,
// never Heidi's.
func (s *Service) AIAutomationTokens(ctx context.Context, q store.Q, workspaceID string) (int64, error) {
	return s.poolAllowance(ctx, q, workspaceID, AIAutomationTokens, aimodel.PoolAutomation)
}

// AIAutomationCost is the automation pool's monthly cost guard in micro-USD (an aimodel.Allowance of
// aimodel.PoolAutomation), as AICost is Heidi's.
func (s *Service) AIAutomationCost(ctx context.Context, q store.Q, workspaceID string) (int64, error) {
	return s.poolAllowance(ctx, q, workspaceID, AIAutomationCost, aimodel.PoolAutomation)
}

// poolAllowance is limit's monthly value for pool: the trial's within what the trial used; on a plan, its value plus
// the pool's packs (packCredit) when they count (packsCount).
func (s *Service) poolAllowance(ctx context.Context, q store.Q, workspaceID string, limit Limit, pool string) (int64, error) {
	r, err := s.Entitlements(ctx, q, workspaceID)
	if err != nil || r.SelfHosted {
		return Unlimited, err
	}
	if r.Plan == "" {
		return 0, nil
	}
	n, err := r.Cap(limit)
	if err != nil || n == Unlimited {
		return n, err
	}
	if r.Trial {
		return s.trialAI(ctx, q, workspaceID, pool, n, limit == AICost || limit == AIAutomationCost)
	}
	if !packsCount(r, limit, pool) {
		return n, nil
	}
	credit, err := s.packCredit(ctx, q, workspaceID, pool, limit, n)
	return n + credit, err
}

// packCredit is what the pool's AI token packs add to its allowance this month: what they gave the month already and
// what they still hold, in tokens for a token limit or the cost guard they carry for a cost one. A token limit also
// records plan, the plan's allowance, beyond which the month's usage is drawn from the packs (store.SaveHeidiUsage).
func (s *Service) packCredit(ctx context.Context, q store.Q, workspaceID, pool string, limit Limit, plan int64) (int64, error) {
	now := s.now()
	period := store.UsagePeriod(now)
	cost := limit == AICost || limit == AIAutomationCost
	if !cost {
		if err := q.SetAIPlanTokens(ctx, workspaceID, pool, period, plan, now); err != nil {
			return 0, err
		}
	}
	u, err := q.HeidiUsage(ctx, workspaceID, pool, period)
	if err != nil {
		return 0, err
	}
	b, err := q.AIPackBalance(ctx, workspaceID, pool, now)
	if cost {
		return u.PackMicros + b.Micros, err
	}
	return u.PackTokens + b.Tokens, err
}

// AllowResource is injected into Store's canonical writes before requests and jobs start.
func (s *Service) AllowResource(ctx context.Context, q store.Q, workspaceID, resource string, add int64) error {
	if !s.enabled {
		return nil
	}
	limit := Limit(resource)
	if !slices.Contains([]Limit{Members, Clients, Invoices, Quotes, Expenses, Products, Engagements, Signatures, Storage, InvoiceDrafts, QuotesRetained,
		AutomationActions, Emails, ScheduledEvents, WorkspaceAudits}, limit) {
		return fmt.Errorf("unknown quota resource %q", resource)
	}
	if add < 0 {
		return fmt.Errorf("quota addition cannot be negative")
	}
	if err := q.LockAdmission(ctx, workspaceID, resource); err != nil {
		return err
	}
	ws, err := q.AdmissionWorkspace(ctx, workspaceID)
	if err != nil {
		return err
	}
	b, err := q.WorkspaceBilling(ctx, workspaceID)
	if err != nil {
		return err
	}
	r, err := s.entitlementsOf(ctx, q, workspaceID, b)
	if err != nil {
		return err
	}
	if r.Plan == "" {
		return fmt.Errorf("%w: %w", store.ErrAdmissionDenied, errPlanRequired)
	}
	if err := s.requiredFeatures(ctx, q, r, limit); err != nil {
		return fmt.Errorf("%w: %w", store.ErrAdmissionDenied, err)
	}
	plan := r.Plan
	max, err := r.capFor(limit)
	if err != nil {
		return fmt.Errorf("%w: %w", store.ErrAdmissionDenied, err)
	}
	if max == Unlimited {
		return nil
	}
	now := q.AdmissionTime(s.now())
	n, err := usedAt(ctx, q, ws, b, limit, now)
	if err != nil {
		return err
	}
	if fits(n, add, max) {
		if limit == WorkspaceAudits {
			return nil
		}
		return notifyNear(ctx, q, workspaceID, plan, limit, now, store.UsagePeriod(quotaStart(b, now)), n+add, max)
	}
	s.noteRefused(workspaceID, limit, add)
	return fmt.Errorf("%w: %w", store.ErrAdmissionDenied, auth.Error(http.StatusPaymentRequired, "limit_reached", limitMessage(plan, limit, max),
		map[string]any{"limit": limit, "used": n, "max": max, "plan": plan}))
}

// usedAt is the workspace's usage of limit: a monthly limit's recorded in usage_events from its first quota month
// (quotaStart) through the month of the operation; a state limit counts what exists now.
func usedAt(ctx context.Context, q store.Q, ws store.Workspace, b store.Billing, limit Limit, now time.Time) (int64, error) {
	if limit == WorkspaceAudits {
		month := store.UsagePeriod(now)
		u, err := q.UsageInPeriods(ctx, ws.ID, string(limit), month, month)
		return u.Total(), err
	}
	if monthlyLimits[limit] && limit != AITokens { // AI tokens are reserved by aimodel.Budget in heidi_usage
		u, err := q.UsageInPeriods(ctx, ws.ID, string(limit), store.UsagePeriod(quotaStart(b, now)), store.UsagePeriod(now))
		return u.Total(), err
	}
	u, err := q.WorkspaceUsage(ctx, ws, store.UsagePeriod(quotaStart(b, now)), now)
	return used(u, limit), err
}

// requiredFeatures refuses a limit whose feature the plan does not include with feature_not_in_plan, never as a
// spent allowance: Basic's zero expenses are a missing module, not a used-up month.
func (s *Service) requiredFeatures(ctx context.Context, q store.Q, r Rights, limit Limit) error {
	for _, f := range r.Items[string(limit)].RequiresFeatures {
		if err := s.requireIn(ctx, q, r, Feature(f)); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) check(r *http.Request, sess store.Session, limit Limit, add int64) error {
	plan, n, max, ok, err := s.room(r.Context(), sess.Workspace, limit, add)
	if err != nil || ok {
		return err
	}
	return auth.Error(http.StatusPaymentRequired, "limit_reached", limitMessage(plan, limit, max),
		map[string]any{"limit": limit, "used": n, "max": max, "plan": plan})
}

// InvoiceAllowed reports whether the workspace's plan lets it create one more invoice this month: never without a
// plan (the workspace is read-only), always without billing. For the jobs that create invoices outside the guarded
// routes.
func (s *Service) InvoiceAllowed(ctx context.Context, ws store.Workspace) (bool, error) {
	if !s.enabled {
		return true, nil
	}
	plan, _, _, ok, err := s.room(ctx, ws, Invoices, 1)
	return ok && plan != "", err
}

// room: whether adding add keeps ws within its plan's limit, with the plan, the usage and the cap.
func (s *Service) room(ctx context.Context, ws store.Workspace, limit Limit, add int64) (plan string, n, max int64, ok bool, err error) {
	b, err := s.db.WorkspaceBilling(ctx, ws.ID)
	if err != nil {
		return "", 0, 0, false, err
	}
	r, err := s.entitlementsOf(ctx, s.db.Q, ws.ID, b)
	if err != nil {
		return "", 0, 0, false, err
	}
	if r.Plan == "" { // read-only: the plan guard refuses the change, not a limit
		return "", 0, Unlimited, true, nil
	}
	if err := s.requiredFeatures(ctx, s.db.Q, r, limit); err != nil {
		return "", 0, 0, false, err
	}
	if max, err = r.capFor(limit); err != nil || max == Unlimited {
		return r.Plan, 0, max, err == nil, err
	}
	n, err = usedAt(ctx, s.db.Q, ws, b, limit, s.now())
	if err != nil {
		return "", 0, 0, false, err
	}
	return r.Plan, n, max, fits(n, add, max), nil
}

func limitMessage(plan string, limit Limit, max int64) string {
	name := planNames[plan]
	switch limit {
	case Members:
		return fmt.Sprintf("The %s plan includes %d %s besides the owner. Upgrade the workspace to invite more people.", name, max, plural(max, "member", "members"))
	case Clients:
		return fmt.Sprintf("The %s plan includes %d clients. Upgrade the workspace to add more.", name, max)
	case Invoices:
		return fmt.Sprintf("The %s plan includes %d issued invoices a month. The draft is kept: upgrade the workspace to issue it now, or issue it next month.", name, max)
	case Quotes:
		return fmt.Sprintf("The %s plan includes %d sent quotes a month. The draft is kept: upgrade the workspace to send it now, or send it next month.", name, max)
	case InvoiceDrafts:
		return fmt.Sprintf("The %s plan keeps %d invoice drafts at a time. Issue or delete drafts to start more.", name, max)
	case QuotesRetained:
		return fmt.Sprintf("The %s plan keeps %d quotes. Upgrade the workspace or delete draft quotes to add more.", name, max)
	case Expenses:
		return fmt.Sprintf("The %s plan includes %d expenses a month. Upgrade the workspace to add more.", name, max)
	case Products:
		return fmt.Sprintf("The %s plan includes %d products and services. Upgrade the workspace or delete some to add more.", name, max)
	case Engagements:
		return fmt.Sprintf("The %s plan includes %d running %s. Upgrade the workspace to add more.", name, max, plural(max, "engagement", "engagements"))
	case TrialEmailsPerDay:
		return fmt.Sprintf("The trial includes email to %d recipients a day. Send the rest tomorrow, or choose a paid plan to send more.", max)
	case Signatures:
		return fmt.Sprintf("The %s plan includes %d signature requests a month. Upgrade the workspace to send more.", name, max)
	case AITokens:
		return fmt.Sprintf("The %s plan includes %d AI tokens a month. Upgrade the workspace or add people to use more.", name, max)
	case ScheduledEvents:
		return fmt.Sprintf("The %s plan includes %d scheduled sessions a month. Upgrade the workspace to schedule more.", name, max)
	case AutomationActions:
		return fmt.Sprintf("The %s plan includes %d automatic actions a month. Upgrade the workspace or wait until the allowance resets.", name, max)
	case WorkspaceAudits:
		return fmt.Sprintf("The %s plan includes %d AI audits a month. Start a new audit next month.", name, max)
	case Emails:
		return fmt.Sprintf("The %s plan includes %d business email recipients a month. Download the PDF to send it yourself, or upgrade the workspace or add people to send more.", name, max)
	}
	return fmt.Sprintf("The %s plan includes %s of storage. Upgrade the workspace or remove files to upload more.", name, bytesText(max))
}

func plural(n int64, one, many string) string {
	if n == 1 {
		return one
	}
	return many
}

func bytesText(n int64) string {
	if n >= gb {
		return fmt.Sprintf("%g GB", float64(n)/gb)
	}
	return fmt.Sprintf("%d MB", n/1_000_000)
}

// limit is the early quota check of a guarded route, next itself for a route without a quota.
func (s *Service) limit(next http.Handler, pattern string) http.Handler {
	limit, ok := guarded[pattern]
	if !ok {
		return next
	}
	return s.auth.SignedIn(func(w http.ResponseWriter, r *http.Request, sess store.Session) {
		if limit == Invoices {
			// The canonical write knows the document kind: legal corrections stay available at the cap.
			next.ServeHTTP(w, r)
			return
		}
		add := int64(1)
		if limit == Storage {
			if strings.HasSuffix(r.URL.Path, "/copy") {
				doc, err := s.db.Document(r.Context(), sess.Workspace.ID, r.PathValue("id"))
				if err != nil {
					if errors.Is(err, store.ErrNotFound) {
						err = auth.ErrNotFound
					}
					s.writeError(w, r, err)
					return
				}
				add = doc.Size
			} else {
				if r.ContentLength < 0 {
					s.writeError(w, r, auth.Error(http.StatusLengthRequired, "length_required", "Uploads require a Content-Length header.", nil))
					return
				}
				// The handler hashes first and admits exact new stored bytes in its transaction.
				// Multipart framing and an idempotent reuse must not consume storage quota.
				next.ServeHTTP(w, r)
				return
			}
		}
		if err := s.check(r, sess, limit, add); err != nil {
			s.writeError(w, r, err)
			return
		}
		next.ServeHTTP(w, r)
	})
}
