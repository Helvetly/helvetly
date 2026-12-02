// Package apimessages translates the API's error messages into the language the asker reads the app in. The
// messages are written in English in the code; messages/<lang>.json maps each one to its translation, keyed by the
// English text. A message built at runtime (with numbers or names in it) has no entry and stays English.
package apimessages

import (
	"embed"
	"encoding/json"
	"strings"
)

//go:embed messages/*.json
var files embed.FS

// Languages the app is translated into besides English.
var Languages = []string{"de", "fr", "it", "nl", "sv", "cs"}

var catalogs = load()

func load() map[string]map[string]string {
	out := map[string]map[string]string{}
	for _, lang := range Languages {
		data, err := files.ReadFile("messages/" + lang + ".json")
		if err != nil {
			panic(err)
		}
		catalog := map[string]string{}
		if err := json.Unmarshal(data, &catalog); err != nil {
			panic("apimessages: messages/" + lang + ".json: " + err.Error())
		}
		out[lang] = catalog
	}
	return out
}

// Language is the first of the Accept-Language header's languages that has a catalog, "" for English or none.
func Language(header string) string {
	for _, part := range strings.Split(header, ",") {
		tag, _, _ := strings.Cut(strings.TrimSpace(part), ";")
		base, _, _ := strings.Cut(strings.ToLower(tag), "-")
		if base == "en" {
			return ""
		}
		if _, ok := catalogs[base]; ok {
			return base
		}
	}
	return ""
}

// Translate returns the message in lang, or the message itself when lang is English or it has no translation.
func Translate(lang, message string) string {
	if t := catalogs[lang][message]; t != "" {
		return t
	}
	return message
}

// Details translates the per-field messages of a validation error (details.fields); the rest is kept as is.
func Details(lang string, details map[string]any) map[string]any {
	if lang == "" || details == nil {
		return details
	}
	var fields map[string]any
	switch f := details["fields"].(type) {
	case map[string]string:
		fields = make(map[string]any, len(f))
		for k, v := range f {
			fields[k] = Translate(lang, v)
		}
	case map[string]any:
		fields = make(map[string]any, len(f))
		for k, v := range f {
			if s, ok := v.(string); ok {
				v = Translate(lang, s)
			}
			fields[k] = v
		}
	default:
		return details
	}
	out := make(map[string]any, len(details))
	for k, v := range details {
		out[k] = v
	}
	out["fields"] = fields
	return out
}
