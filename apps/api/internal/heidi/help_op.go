package heidi

import (
	"encoding/json"
	"net/http"
	"strings"

	"helvetly.com/api/internal/openapi"
)

// read_help gives the planner the guide's rules, so a why answer can say how Helvetly works (an issued invoice is
// corrected, not edited) next to the workspace's own data. Anyone signed in may read the guide.
const helpOp = "read_help"

var helpOperation = func() openapi.Operation {
	titles := make([]string, 0, len(guide))
	for _, s := range guide {
		titles = append(titles, s.title)
	}
	return openapi.Operation{ID: helpOp, Method: http.MethodGet, Tag: "Help", JSONOnly: true,
		Summary:     "Read how Helvetly works: the guide's sections on a feature, its rules and where its settings are",
		Description: "topics is up to four section titles, separated by |. Sections: " + strings.Join(titles, " | "),
		Params:      []openapi.Param{{Name: "topics", In: "query", Required: true, Schema: json.RawMessage(`{"type":"string"}`)}}}
}()

func readHelp(topics string) (json.RawMessage, error) {
	var texts []string
	for _, topic := range strings.Split(topics, "|") {
		topic = strings.TrimSpace(topic)
		if topic == "" || len(texts) >= 4 {
			continue
		}
		best, score := -1, 0
		want := words(topic)
		for i, s := range guide {
			n := 0
			if strings.EqualFold(s.title, topic) {
				n = 100
			}
			for w := range want {
				if s.heading[w] {
					n += 2
				}
			}
			if n > score {
				best, score = i, n
			}
		}
		if best >= 0 {
			texts = append(texts, guide[best].text)
		}
	}
	return json.Marshal(map[string]any{"data": map[string]any{"sections": texts}, "partial": false})
}
