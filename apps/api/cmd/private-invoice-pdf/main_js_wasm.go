// Command private-invoice-pdf renders a decrypted draft inside the browser worker.
package main

import (
	"encoding/json"
	"syscall/js"
	"time"

	"helvetly.com/api/internal/invoicepdf"
)

func render(_ js.Value, args []js.Value) any {
	if len(args) != 1 || args[0].Type() != js.TypeString {
		return nil
	}
	doc := invoicepdf.Document{Draft: true, Created: time.Now().UTC()}
	if err := json.Unmarshal([]byte(args[0].String()), &doc.Invoice); err != nil ||
		doc.Invoice.Status != "draft" || len(doc.Invoice.Lines) == 0 || len(doc.Invoice.Lines) > 200 {
		return nil
	}
	if doc.Invoice.Language == "" {
		doc.Invoice.Language = "en"
	}
	// A locally created draft can have a buyer without a numbered client record.
	if doc.Invoice.Client.ID == "" && doc.Invoice.Client.Number == 0 && doc.Invoice.ClientNumberDisplay == nil {
		empty := ""
		doc.Invoice.ClientNumberDisplay = &empty
	}
	if doc.Invoice.Seller != nil {
		doc.Seller = *doc.Invoice.Seller
	}
	if doc.Invoice.Buyer != nil {
		doc.Buyer = *doc.Invoice.Buyer
	}
	pdf, err := invoicepdf.Render(doc)
	if err != nil {
		return nil
	}
	out := js.Global().Get("Uint8Array").New(len(pdf))
	js.CopyBytesToJS(out, pdf)
	return out
}

func main() {
	js.Global().Set("helvetlyDraftPDF", js.FuncOf(render))
	select {}
}
