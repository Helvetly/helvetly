package invoicenumber

import "testing"

func TestFormatDigestUsesEffectiveInvoiceCodes(t *testing.T) {
	const format = "{TYPE}-{YYYY}-{NNN}"
	defaults := FormatDigest(format, nil)
	if FormatDigest(format, DefaultTypeCodes()) != defaults || FormatDigest(format, map[string]string{"quote": "Q1"}) != defaults {
		t.Fatal("equivalent invoice numbering settings have different digests")
	}
	if FormatDigest(format, map[string]string{"prepayment": "ADV"}) == defaults || FormatDigest("CH-"+format, nil) == defaults {
		t.Fatal("changed invoice numbering settings have the same digest")
	}
	if FormatDigest(DefaultFormat, nil) != FormatDigest(DefaultFormat, map[string]string{"invoice": "ALT"}) {
		t.Fatal("unused type code changed digest")
	}
}
