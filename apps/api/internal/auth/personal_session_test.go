package auth

import (
	"context"
	"net/http/httptest"
	"testing"

	"helvetly.com/api/internal/store"
)

func TestPersonalSession(t *testing.T) {
	cookie := httptest.NewRequest("GET", "/api/v1/scheduling/busy", nil)
	for _, c := range []struct {
		name string
		ctx  context.Context
		want bool
	}{
		{"cookie session", cookie.Context(), true},
		{"API token or MCP", context.WithValue(cookie.Context(), bearerKey{}, store.TokenSession{}), false},
		{"for Heidi's model", ForModel(cookie.Context()), false},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := PersonalSession(cookie.WithContext(c.ctx)); got != c.want {
				t.Fatalf("PersonalSession = %v, want %v", got, c.want)
			}
		})
	}
}
