package portal

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"testing"
)

// TestSquareIcon: any logo becomes a 64 px square PNG, the logo centred with its proportions, the rest transparent.
func TestSquareIcon(t *testing.T) {
	for _, tc := range []struct {
		name                string
		format              string
		w, h                int
		opaque, transparent image.Point
	}{
		{"wide logo is letterboxed", "png", 400, 100, image.Pt(32, 32), image.Pt(32, 2)},
		{"tall jpeg is pillarboxed", "jpeg", 50, 200, image.Pt(32, 32), image.Pt(2, 32)},
		{"small logo is centred unscaled", "png", 16, 16, image.Pt(32, 32), image.Pt(10, 10)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			out, err := squareIcon(encode(t, tc.format, tc.w, tc.h, 200))
			if err != nil {
				t.Fatal(err)
			}
			img, err := png.Decode(bytes.NewReader(out))
			if err != nil {
				t.Fatal(err)
			}
			if b := img.Bounds(); b.Dx() != iconSize || b.Dy() != iconSize {
				t.Fatalf("size %v", b)
			}
			if _, _, _, a := img.At(tc.opaque.X, tc.opaque.Y).RGBA(); a == 0 {
				t.Fatalf("centre is transparent")
			}
			if c := color.NRGBAModel.Convert(img.At(tc.transparent.X, tc.transparent.Y)).(color.NRGBA); c.A != 0 {
				t.Fatalf("padding is %v", c)
			}
		})
	}
	if _, err := squareIcon([]byte("png")); err == nil {
		t.Fatal("decoded garbage")
	}
}
