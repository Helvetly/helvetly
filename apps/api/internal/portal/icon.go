package portal

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	_ "image/jpeg" // logos are PNG or JPEG
	"image/png"
	"io"
	"net/http"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

const (
	iconSize      = 64
	maxLogoBytes  = 10 << 20
	maxLogoPixels = 40_000_000
)

// getScopeIcon serves the scope's workspace logo as the portal's favicon: a small square PNG, under the same rules as
// the logo itself.
func (s *Service) getScopeIcon(w http.ResponseWriter, r *http.Request) {
	if !s.publicLimit.Allow(r) {
		s.fail(w, r, errTooMany)
		return
	}
	scope, err := s.openScope(r)
	if err == nil && scope.LogoFileID == nil {
		err = auth.ErrNotFound
	}
	var icon []byte
	if err == nil {
		icon, err = s.readIcon(r, store.WorkspaceLogoKey(scope.WorkspaceID, *scope.LogoFileID))
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	// The URL changes with the logo (?v=); an hour bounds how long a closed portal's icon stays in a browser.
	w.Header().Set("Cache-Control", "private, max-age=3600")
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_, _ = w.Write(icon)
}

func (s *Service) readIcon(r *http.Request, key string) ([]byte, error) {
	obj, err := s.files.Open(r.Context(), key)
	if err != nil {
		return nil, err
	}
	defer obj.Close()
	b, err := io.ReadAll(io.LimitReader(obj, maxLogoBytes))
	if err != nil {
		return nil, fmt.Errorf("read logo: %w", err)
	}
	return squareIcon(b)
}

// squareIcon fits a logo into an iconSize square, centred on transparent, as a PNG: browsers show a favicon square,
// so a wide logo keeps its proportions instead of being squeezed. Box averaging in premultiplied colour keeps edges
// clean; a logo smaller than the square is centred unscaled.
func squareIcon(b []byte) ([]byte, error) {
	if cfg, _, err := image.DecodeConfig(bytes.NewReader(b)); err != nil {
		return nil, fmt.Errorf("decode logo: %w", err)
	} else if cfg.Width*cfg.Height > maxLogoPixels {
		return nil, fmt.Errorf("logo of %dx%d is too large", cfg.Width, cfg.Height)
	}
	src, _, err := image.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, fmt.Errorf("decode logo: %w", err)
	}
	sb := src.Bounds()
	sw, sh := sb.Dx(), sb.Dy()
	dw, dh := sw, sh
	if sw > iconSize || sh > iconSize {
		if sw >= sh {
			dw, dh = iconSize, max(1, sh*iconSize/sw)
		} else {
			dw, dh = max(1, sw*iconSize/sh), iconSize
		}
	}
	ox, oy := (iconSize-dw)/2, (iconSize-dh)/2
	dst := image.NewRGBA(image.Rect(0, 0, iconSize, iconSize))
	for y := range dh {
		y0, y1 := sb.Min.Y+y*sh/dh, sb.Min.Y+max(y+1, (y+1)*sh/dh)
		for x := range dw {
			x0, x1 := sb.Min.X+x*sw/dw, sb.Min.X+max(x+1, (x+1)*sw/dw)
			var cr, cg, cb, ca, n uint64
			for yy := y0; yy < min(y1, sb.Max.Y); yy++ {
				for xx := x0; xx < min(x1, sb.Max.X); xx++ {
					pr, pg, pb, pa := src.At(xx, yy).RGBA()
					cr, cg, cb, ca, n = cr+uint64(pr), cg+uint64(pg), cb+uint64(pb), ca+uint64(pa), n+1
				}
			}
			if n > 0 {
				dst.Set(ox+x, oy+y, color.RGBA64{uint16(cr / n), uint16(cg / n), uint16(cb / n), uint16(ca / n)})
			}
		}
	}
	var out bytes.Buffer
	if err := png.Encode(&out, dst); err != nil {
		return nil, fmt.Errorf("encode icon: %w", err)
	}
	return out.Bytes(), nil
}
