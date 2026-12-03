package heidi

import (
	"strings"
	"testing"
)

func TestGuideParses(t *testing.T) {
	if len(guide) < 15 {
		t.Fatalf("only %d guide sections", len(guide))
	}
	for _, s := range guide {
		if !strings.HasPrefix(s.text, "**") || strings.Contains(s.text, "Keywords:") || len(s.heading) == 0 {
			t.Fatalf("section %q", s.text[:min(len(s.text), 60)])
		}
		// The model picks sections by title alone (read_help), and the screen it is asked from by Pages:.
		if len(strings.Fields(s.title)) < 2 || len(s.pages) == 0 {
			t.Errorf("section %q needs a descriptive title and a Pages: line", s.title)
		}
	}
}
