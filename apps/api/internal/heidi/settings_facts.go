package heidi

import (
	"encoding/json"
	"regexp"
	"strings"

	"helvetly.com/api/internal/auth"
)

// settingsReads are read whole, so Heidi can explain why something behaves as it does; only secrets and bank details
// are dropped. HR settings are never among them.
var settingsReads = map[string]bool{
	"get_invoice_settings": true, "get_vat_settings": true, "get_engagement_settings": true, "get_workspace_portal": true,
	"get_workspace_reply_to": true, "get_scheduling_settings": true, "get_workspace": true, "get_account": true,
	"get_my_notification_settings": true, "get_client_email_settings": true, "get_approval_settings": true,
	"get_next_numbers": true, "get_ledger_settings": true, "get_portal_domain": true, "get_sales_tax_settings": true,
	"list_member_invitations": true, "list_workspace_members": true, "list_event_types": true, "list_connected_calendars": true, "get_billing_details": true,
}

// secretKey matches what never leaves for the model, whatever a settings answer holds: credentials, bank details,
// tracking identifiers, images and network details.
var secretKey = regexp.MustCompile(`(?i)(iban|bank|revolut|account_number|routing|token|secret|password|passkey|hash|private|sealed|credential|cookie|csrf|^session_id$|analytics|user_agent|^ip$|webhook|image|avatar|logo|signature_data|key$|_key|payroll|salary|employee)`)

func settingsFacts(raw json.RawMessage) (json.RawMessage, error) {
	var value any
	if err := json.Unmarshal(raw, &value); err != nil {
		return nil, err
	}
	partial := false
	var clean func(any, int) any
	clean = func(v any, depth int) any {
		if depth > 8 {
			partial = true
			return nil
		}
		switch x := v.(type) {
		case map[string]any:
			for k, val := range x {
				if secretKey.MatchString(k) {
					delete(x, k)
					continue
				}
				x[k] = clean(val, depth+1)
			}
		case []any:
			if len(x) > 100 {
				x, partial = x[:100], true
			}
			for i := range x {
				x[i] = clean(x[i], depth+1)
			}
			return x
		case string:
			if strings.HasPrefix(x, "data:") || len(x) > 2000 {
				partial = true
				return nil
			}
		}
		return v
	}
	facts, err := json.Marshal(map[string]any{"data": clean(value, 0), "partial": partial})
	if err != nil {
		return nil, err
	}
	if len(facts) > 48<<10 {
		return nil, auth.Error(413, "result_too_large", "This setting is too large to read at once.", nil)
	}
	return facts, nil
}
