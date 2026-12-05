package expenses

import (
	_ "embed"
	"encoding/json"
	"strings"
)

// A private deduction's category: data, never rules; nothing here says what any country lets a person deduct.
// Countries only order the platform's list (the seller's country first); any category is accepted anywhere.
type deductionCategory struct {
	ID        string   `json:"id"`
	Label     string   `json:"label"` // English; the platform translates by id (lib/deduction-categories.ts)
	Countries []string `json:"countries,omitempty"`
}

//go:embed deductions.json
var deductionsJSON []byte

// deductionCategories, in the order the app lists them.
var deductionCategories = func() []deductionCategory {
	var list []deductionCategory
	if err := json.Unmarshal(deductionsJSON, &list); err != nil {
		panic("deductions.json: " + err.Error())
	}
	return list
}()

// DeductionIDs are the deduction categories' keys, in the app's order.
func DeductionIDs() []string {
	ids := make([]string, len(deductionCategories))
	for i, c := range deductionCategories {
		ids[i] = c.ID
	}
	return ids
}

func deductionLabel(id string) string {
	for _, c := range deductionCategories {
		if c.ID == id {
			return c.Label
		}
	}
	return id
}

// DeductionPrompt lists the deduction categories for a model's instructions on one line ("key = name; …").
func DeductionPrompt() string {
	items := make([]string, len(deductionCategories))
	for i, c := range deductionCategories {
		items[i] = c.ID + " = " + c.Label
	}
	return "The deduction categories (key = name): " + strings.Join(items, "; ") + "."
}
