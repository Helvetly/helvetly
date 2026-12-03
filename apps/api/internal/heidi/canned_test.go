package heidi

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Heidi's words are the model's: no turn or message text is written in the code. A system notice is a code (notice*)
// the platform words from its catalogs; a refusal is an error the API catalogs translate. This fails for a string
// literal (or a fmt call or concatenation with one) that reaches the Text of a turn or Message.
func TestNoCannedReplies(t *testing.T) {
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	fset := token.NewFileSet()
	literal := func(e ast.Expr) bool {
		found := false
		ast.Inspect(e, func(n ast.Node) bool {
			if b, ok := n.(*ast.BasicLit); ok && b.Kind == token.STRING && strings.Trim(b.Value, "\"`") != "" {
				found = true
			}
			return !found
		})
		return found
	}
	for _, name := range files {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		src, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		f, err := parser.ParseFile(fset, name, src, 0)
		if err != nil {
			t.Fatal(err)
		}
		ast.Inspect(f, func(n ast.Node) bool {
			switch v := n.(type) {
			case *ast.CompositeLit:
				if id, ok := v.Type.(*ast.Ident); ok && (id.Name == "turn" || id.Name == "Message") {
					for _, e := range v.Elts {
						if kv, ok := e.(*ast.KeyValueExpr); ok {
							if k, ok := kv.Key.(*ast.Ident); ok && k.Name == "Text" && literal(kv.Value) {
								t.Errorf("%s: a fixed reply text; let the model word it, or send a notice", fset.Position(kv.Pos()))
							}
						}
					}
				}
			case *ast.AssignStmt:
				for i, lhs := range v.Lhs {
					if sel, ok := lhs.(*ast.SelectorExpr); ok && sel.Sel.Name == "Text" && i < len(v.Rhs) && literal(v.Rhs[i]) {
						t.Errorf("%s: a fixed reply text; let the model word it, or send a notice", fset.Position(v.Pos()))
					}
				}
			}
			return true
		})
	}
}
