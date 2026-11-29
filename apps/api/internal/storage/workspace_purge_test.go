package storage

import (
	"context"
	"crypto/rand"
	"strings"
	"testing"
	"time"

	"github.com/minio/minio-go/v7"
)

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
