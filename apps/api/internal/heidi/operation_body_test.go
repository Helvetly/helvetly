package heidi

import (
	"encoding/json"
	"testing"
)

func TestOperationBodyEmptyIsNoBody(t *testing.T) {
	list, ok := workspaceOps["list_invoices"]
	if !ok || len(list.Body) != 0 {
		t.Fatal("list_invoices must be a read without a body")
	}
	for _, tc := range []struct {
		name, body string
		wantErr    bool
	}{
		{"absent", "", false},
		{"null", "null", false},
		{"empty string", `""`, false},
		{"empty object", "{}", false},
		{"spaced empty object", " { } ", false},
		{"real values", `{"status":"open"}`, true},
		{"array", "[]", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := workspaceCommand{Operation: "list_invoices", Body: json.RawMessage(tc.body)}
			if _, err := c.target(list); (err != nil) != tc.wantErr {
				t.Fatalf("target error = %v, want error %v", err, tc.wantErr)
			}
			if !tc.wantErr && c.body(list) != nil {
				t.Fatalf("body = %q, want none", c.body(list))
			}
		})
	}
}
