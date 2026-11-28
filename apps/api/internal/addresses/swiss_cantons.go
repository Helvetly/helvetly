package addresses

import (
	_ "embed"
	"strings"
)

//go:embed swiss_cantons.tsv
var swissCantonData string

var swissCantons = func() map[string]string {
	regions := make(map[string]string)
	for line := range strings.SplitSeq(swissCantonData, "\n") {
		key, canton, ok := strings.Cut(line, "\t")
		if ok {
			if canton == "-" {
				canton = ""
			}
			regions[key] = canton
		}
	}
	return regions
}()

// SwissCanton returns the canton of a Swiss postal locality when unambiguous.
func SwissCanton(country, postcode, city string) string {
	if !strings.EqualFold(strings.TrimSpace(country), "CH") {
		return ""
	}
	postcode = strings.TrimSpace(postcode)
	city = strings.ToLower(strings.Join(strings.Fields(city), " "))
	if canton, ok := swissCantons[postcode+" "+city]; ok {
		return canton
	}
	if canton, ok := swissCantons[postcode]; ok {
		return canton
	}
	return swissCantons[city]
}
