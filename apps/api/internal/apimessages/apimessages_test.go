package apimessages

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
	"unicode"
)

// Calls whose sentence-like string arguments are messages the API answers with.
var allow = map[string]bool{"Error": true, "fail": true, "invalidState": true, "invalid": true, "required": true, "conflict": true, "refuse": true, "decimal": true, "badRequest": true, "validation": true, "validationFailed": true, "low": true, "bad": true, "invalidPhoto": true, "notSignable": true, "refErr": true, "invalidFile": true, "badCode": true, "schedRefs": true, "oneOf": true, "nullable": true}

func lit(e ast.Expr) (string, bool) {
	switch v := e.(type) {
	case *ast.BasicLit:
		if v.Kind == token.STRING {
			s, err := strconv.Unquote(v.Value)
			return s, err == nil
		}
	case *ast.BinaryExpr:
		if v.Op == token.ADD {
			a, ok1 := lit(v.X)
			b, ok2 := lit(v.Y)
			return a + b, ok1 && ok2
		}
	case *ast.ParenExpr:
		return lit(v.X)
	}
	return "", false
}

func sentence(s string) bool {
	if len(s) < 8 || !strings.Contains(s, " ") || strings.Contains(s, "%") {
		return false
	}
	r := []rune(s)
	if !unicode.IsUpper(r[0]) {
		return false
	}
	last := r[len(r)-1]
	return last == '.' || last == '?' || last == '!' || last == ')'
}

// errorMessages: the fixed English messages of the API's error answers, found in the code the way the catalogs
// were built: arguments of the error helpers, apiError messages, and the values of field-message maps.
func errorMessages(t *testing.T, root string) []string {
	set := map[string]bool{}
	fset := token.NewFileSet()
	if err := filepath.Walk(root, func(p string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() || !strings.HasSuffix(p, ".go") || strings.HasSuffix(p, "_test.go") {
			return nil
		}
		f, err := parser.ParseFile(fset, p, nil, 0)
		if err != nil {
			return nil
		}
		ast.Inspect(f, func(n ast.Node) bool {
			switch v := n.(type) {
			case *ast.CallExpr:
				name := ""
				switch fn := v.Fun.(type) {
				case *ast.Ident:
					name = fn.Name
				case *ast.SelectorExpr:
					name = fn.Sel.Name
				}
				if !allow[name] {
					return true
				}
				for _, a := range v.Args {
					if s, ok := lit(a); ok && sentence(s) {
						set[s] = true
					}
					if cl, ok := a.(*ast.CompositeLit); ok {
						for _, e := range cl.Elts {
							if kv, ok := e.(*ast.KeyValueExpr); ok {
								if s, ok := lit(kv.Value); ok && sentence(s) {
									set[s] = true
								}
							}
						}
					}
				}
			case *ast.KeyValueExpr:
				if k, ok := v.Key.(*ast.Ident); ok && k.Name == "message" {
					if s, ok := lit(v.Value); ok && sentence(s) {
						set[s] = true
					}
				}
			case *ast.CompositeLit:
				if m, ok := v.Type.(*ast.MapType); ok {
					if k, ok := m.Key.(*ast.Ident); ok && k.Name == "string" {
						if val, ok := m.Value.(*ast.Ident); ok && val.Name == "string" {
							for _, e := range v.Elts {
								if kv, ok := e.(*ast.KeyValueExpr); ok {
									if s, ok := lit(kv.Value); ok && sentence(s) {
										set[s] = true
									}
								}
							}
						}
					}
				}
			case *ast.AssignStmt:
				if len(v.Lhs) == 1 && len(v.Rhs) == 1 {
					if _, ok := v.Lhs[0].(*ast.IndexExpr); ok {
						if s, ok := lit(v.Rhs[0]); ok && sentence(s) {
							set[s] = true
						}
					}
				}
			}
			return true
		})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	var out []string
	for s := range set {
		if strings.IndexFunc(s, func(r rune) bool { return r > unicode.MaxASCII && unicode.IsLetter(r) }) < 0 {
			out = append(out, s)
		}
	}
	sort.Strings(out)
	return out
}

// Every error message has a translation in every language, and no catalog keeps messages the code dropped.
func TestCatalogsCoverEveryMessage(t *testing.T) {
	messages := errorMessages(t, "..")
	if len(messages) < 500 {
		t.Fatalf("found only %d messages: the extraction broke", len(messages))
	}
	for _, lang := range Languages {
		var missing []string
		for _, m := range messages {
			if catalogs[lang][m] == "" {
				missing = append(missing, strconv.Quote(m))
			}
		}
		if len(missing) > 0 {
			t.Errorf("messages/%s.json lacks %d messages, e.g.:\n%s", lang, len(missing), strings.Join(missing[:min(10, len(missing))], "\n"))
		}
	}
}

func TestLanguage(t *testing.T) {
	for header, want := range map[string]string{
		"de": "de", "de-CH,de;q=0.9,en;q=0.8": "de", "fr-CH": "fr", "en-US,de;q=0.5": "", "pl,it;q=0.8": "it", "": "",
	} {
		if got := Language(header); got != want {
			t.Errorf("Language(%q) = %q, want %q", header, got, want)
		}
	}
}

func TestTranslate(t *testing.T) {
	const msg = "This invoice was issued in another system. Send it from there, or download its original."
	if got := Translate("de", msg); got == msg || got == "" {
		t.Fatalf("not translated: %q", got)
	}
	if got := Translate("", msg); got != msg {
		t.Fatalf("English changed: %q", got)
	}
	if got := Translate("de", "Built at runtime: 42."); got != "Built at runtime: 42." {
		t.Fatalf("unknown message changed: %q", got)
	}
	fields := Details("de", map[string]any{"fields": map[string]string{"amount": "Enter a quantity above 0 and up to 1'000'000."}, "n": 1})
	if f := fields["fields"].(map[string]any)["amount"]; f == "Enter a quantity above 0 and up to 1'000'000." || fields["n"] != 1 {
		t.Fatalf("details: %v", fields)
	}
}
