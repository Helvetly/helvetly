package storage

import (
	"context"
	"crypto/rand"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/minio/minio-go/v7"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/store/storetest"
)

func TestS3PurgePrivateOriginal(t *testing.T) {
	cfg := testConfig(t)
	cfg.Bucket = newBucket(t, cfg, true)
	db, _ := storetest.New(t)
	s, err := New(cfg, db)
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	const key = "legacy/receipt.pdf"
	const neighbour = key + ".backup"
	for _, name := range []string{key, key, neighbour} {
		if err := s.Put(ctx, name, strings.NewReader("pdf"), 3, "application/pdf", "receipt.pdf"); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.client.RemoveObject(ctx, cfg.Bucket, key, minio.RemoveObjectOptions{}); err != nil {
		t.Fatal(err)
	}
	until := time.Now().Add(time.Hour)
	if err := db.RequestRetention(ctx, store.RetentionRequest{WorkspaceID: "ws_1", Key: key, Until: &until}, time.Now()); err != nil {
		t.Fatal(err)
	}
	if err := s.PurgePrivateOriginal(ctx, key); !errors.Is(err, ErrRetained) {
		t.Fatalf("purge before retention expires: %v", err)
	}
	if got := read(t, s, key); got != "pdf" {
		t.Fatalf("retained bytes: %q", got)
	}
	versions, markers := 0, 0
	for obj := range s.client.ListObjectsIter(ctx, cfg.Bucket, minio.ListObjectsOptions{Prefix: key, WithVersions: true}) {
		if obj.Err != nil {
			t.Fatal(obj.Err)
		}
		if obj.Key == key {
			versions++
			if obj.IsDeleteMarker {
				markers++
			}
		}
	}
	if versions != 3 || markers != 1 {
		t.Fatalf("retained key has %d entries and %d delete markers, want 3 and 1", versions, markers)
	}
	s.now = func() time.Time { return until.Add(time.Minute) }
	for range 2 {
		if err := s.PurgePrivateOriginal(ctx, key); err != nil {
			t.Fatal(err)
		}
	}
	for obj := range s.client.ListObjectsIter(ctx, cfg.Bucket, minio.ListObjectsOptions{Prefix: key, WithVersions: true}) {
		if obj.Err != nil || obj.Key != neighbour {
			t.Fatalf("remaining bucket entry: %+v", obj)
		}
	}
	if got := read(t, s, neighbour); got != "pdf" {
		t.Fatalf("neighbour bytes: %q", got)
	}
	if version, err := db.ObjectVersion(ctx, key); err != nil || version != "" {
		t.Fatalf("registry version after purge: %q, %v", version, err)
	}

	const locked = "legacy/locked.pdf"
	info, err := s.client.PutObject(ctx, cfg.Bucket, locked, strings.NewReader("pdf"), 3, minio.PutObjectOptions{
		Mode: minio.Governance, RetainUntilDate: time.Now().Add(time.Hour),
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.PurgePrivateOriginal(ctx, locked); !errors.Is(err, ErrAccessDenied) {
		t.Fatalf("purge with provider governance lock: %v", err)
	}
	if _, err := s.client.StatObject(ctx, cfg.Bucket, locked, minio.StatObjectOptions{VersionID: info.VersionID}); err != nil {
		t.Fatalf("locked version missing: %v", err)
	}
}

func TestS3PurgeWorkspaceKeepsOtherKeys(t *testing.T) {
	for _, mode := range []string{"unversioned", "versioned", "governance"} {
		t.Run(mode, func(t *testing.T) {
			cfg := testConfig(t)
			ctx := t.Context()
			s, err := New(cfg, nil)
			if err != nil {
				t.Fatal(err)
			}
			if mode == "unversioned" {
				s.bucket = "helvetly-test-" + strings.ToLower(rand.Text()[:10])
				if err := s.client.MakeBucket(ctx, s.bucket, minio.MakeBucketOptions{Region: cfg.Region}); err != nil {
					t.Fatalf("create unversioned bucket: %v", err)
				}
				t.Cleanup(func() {
					ctx := context.Background()
					for obj := range s.client.ListObjectsIter(ctx, s.bucket, minio.ListObjectsOptions{Recursive: true}) {
						_ = s.client.RemoveObject(ctx, s.bucket, obj.Key, minio.RemoveObjectOptions{})
					}
					_ = s.client.RemoveBucket(ctx, s.bucket)
				})
			} else {
				s.bucket = newBucket(t, cfg, mode == "governance")
			}
			const id = "wsp_purge"
			keys := []string{
				"workspaces/" + id + "/documents/example.pdf",
				"workspaces/" + id + "/backups/deletion.zip",
				"quotes/" + id + "/quote.pdf",
				id + "/documents/import.pdf",
				id + "/feedback/shot.png",
				"legacy/example.pdf",
			}
			keep := []string{"workspaces/" + id + "other/private.pdf", "legacy/example.pdf.bak", "users/usr_other/avatar.png"}
			for _, key := range append(append([]string{}, keys...), keep...) {
				opts := minio.PutObjectOptions{}
				if mode == "governance" && key == keys[0] {
					opts.Mode, opts.RetainUntilDate = minio.Governance, time.Now().Add(time.Hour)
				}
				for _, contents := range []string{"old bytes", "new bytes"} {
					if _, err := s.client.PutObject(ctx, s.bucket, key, strings.NewReader(contents), int64(len(contents)), opts); err != nil {
						t.Fatalf("put %s: %v", key, err)
					}
				}
			}
			core := minio.Core{Client: s.client}
			partial := "workspaces/" + id + "/unfinished.pdf"
			uploadID, err := core.NewMultipartUpload(ctx, s.bucket, partial, minio.PutObjectOptions{})
			if err != nil {
				t.Fatalf("begin multipart upload: %v", err)
			}
			t.Cleanup(func() { _ = core.AbortMultipartUpload(context.Background(), s.bucket, partial, uploadID) })
			if mode != "unversioned" {
				// Hide one object so its history is invisible to ordinary ListObjects.
				if err := s.client.RemoveObject(ctx, s.bucket, keys[1], minio.RemoveObjectOptions{}); err != nil {
					t.Fatalf("create delete marker: %v", err)
				}
			}

			for range 2 {
				if err := s.PurgeWorkspace(ctx, id, []string{keys[len(keys)-1]}); err != nil {
					t.Fatal(err)
				}
			}
			list, err := core.ListMultipartUploads(ctx, s.bucket, partial, "", "", "", 10)
			if err != nil || len(list.Uploads) != 0 {
				t.Fatalf("multipart upload survived: %v, %v", list.Uploads, err)
			}
			left := map[string]int{}
			for obj := range s.client.ListObjectsIter(ctx, s.bucket, minio.ListObjectsOptions{Recursive: true, WithVersions: mode != "unversioned"}) {
				if obj.Err != nil {
					t.Fatal(obj.Err)
				}
				left[obj.Key]++
			}
			wantVersions := 2
			if mode == "unversioned" {
				wantVersions = 1
			}
			if len(left) != len(keep) {
				t.Fatalf("remaining keys: %v", left)
			}
			for _, key := range keep {
				if left[key] != wantVersions {
					t.Fatalf("%s: want %d versions, got %d", key, wantVersions, left[key])
				}
			}
		})
	}
}
