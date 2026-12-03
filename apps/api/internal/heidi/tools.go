package heidi

import (
	"slices"
	"strings"

	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
)

// tool is one entry of the catalogue the model chooses from, as an MCP client chooses a tool: the API operations
// under the same names and titles as the MCP server's tools (openapi.Operations, internal/mcp), Heidi's own reads, and
// the client actions. The chosen tool's full description and input schema come in the next call (planOperation).
type tool struct{ name, title string }

// clientTools are what Heidi does outside the API: in the browser (allowlisted, never destructive) or on the screen.
var clientTools = []tool{
	{"client_action", "In the browser, for the user to click: switch the interface language or theme, show or hide the sidebar, or open a page, a record by its number, a filtered list, a new record's form or an import"},
	{"interact_with_screen", "Activate a control offered on the current screen (fill or click a form field, choose a file) when no business operation fits"},
}

// catalogue lists every operation by name and title. One the member's role does not allow stays listed, marked with
// the permission it needs, so the model can say why instead of "I can't"; the server never prepares it (canOperate).
func catalogue(sess store.Session, attached bool) []tool {
	var out []tool
	for id, op := range workspaceOps {
		title := op.Summary
		if op.Write {
			title = "[write] " + title
		}
		if !canOperate(sess, op) {
			title += " [not allowed for this member's role: needs " + strings.Join(permissions.Required(op.Method, op.Path), " and ") + "]"
		}
		out = append(out, tool{id, title})
	}
	slices.SortFunc(out, func(a, b tool) int { return strings.Compare(a.name, b.name) })
	out = append(out, clientTools...)
	if attached {
		out = append(out, tool{"review_attached_import", "Import the attached files as workspace records: opens import review, nothing is created before the user chooses Import"})
	}
	return append(out, tool{"none", "No tool: answer from the user guide and general knowledge (how-to and general questions, greetings), or the scope refusal"})
}
