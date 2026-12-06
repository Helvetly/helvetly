package uploads

import (
	"context"
	"encoding/base64"
	"helvetly.com/api/internal/auth"
	"io"
	"mime/multipart"
	"net/http"
	"path"
	"regexp"
)

const PrivateFileObjectNamePattern = `^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})[.]([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})[.]json$`

var privateFileObjectName = regexp.MustCompile(PrivateFileObjectNamePattern)

func PrivateFilePrefix(name string) string {
	address := privateFileObjectName.FindStringSubmatch(name)
	if address == nil {
		return ""
	}
	return `{"record":"` + address[1] + `","revision":"` + address[2] + `","envelope":"`
}

// Validate the worker framing before the upload can create a document or storage object.
func CheckPrivateUpload(h *multipart.FileHeader) error {
	invalid := auth.Error(http.StatusBadRequest, "invalid_private_upload", http.StatusText(http.StatusBadRequest), nil)
	prefix := PrivateFilePrefix(h.Filename)
	encodedSize := h.Size - int64(len(prefix)) - 2
	if prefix == "" || encodedSize < int64(base64.StdEncoding.EncodedLen(4426)) || encodedSize > int64(base64.StdEncoding.EncodedLen(32<<20)) || encodedSize%4 != 0 {
		return invalid
	}
	f, err := h.Open()
	if err != nil {
		return err
	}
	defer f.Close()
	header := make([]byte, len(prefix))
	if _, err := io.ReadFull(f, header); err != nil || string(header) != prefix {
		return invalid
	}
	payload := base64.NewDecoder(base64.StdEncoding.Strict(), io.LimitReader(f, encodedSize))
	var version [1]byte
	if _, err := io.ReadFull(payload, version[:]); err != nil || version[0] != 2 {
		return invalid
	}
	n, err := io.Copy(io.Discard, payload)
	if err != nil || n+1 < 4426 || n+1 > 32<<20 || int64(base64.StdEncoding.EncodedLen(int(n+1))) != encodedSize {
		return invalid
	}
	var suffix [2]byte
	if _, err := io.ReadFull(f, suffix[:]); err != nil || string(suffix[:]) != `"}` {
		return invalid
	}
	return nil
}

// The original storage key survives an earlier plaintext rename. Confirm the
// worker envelope before applying private-file rules to an ordinary JSON upload.
func HasPrivateFileEnvelope(ctx context.Context, open func(context.Context, string) (io.ReadSeekCloser, error), key string) (bool, error) {
	prefix := PrivateFilePrefix(path.Base(key))
	if prefix == "" {
		return false, nil
	}
	obj, err := open(ctx, key)
	if err != nil {
		return false, err
	}
	defer obj.Close()
	data, err := io.ReadAll(io.LimitReader(obj, int64(len(prefix))))
	return string(data) == prefix, err
}
