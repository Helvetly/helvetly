package storage

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/minio/minio-go/v7"

	"helvetly.com/api/internal/store"
)

// PurgeWorkspace erases all objects and versions in an expired workspace's namespaces, including
// delete markers and orphaned uploads. Legacy keys recorded outside those namespaces are matched exactly.
func (s *S3) PurgeWorkspace(ctx context.Context, workspaceID string, keys []string) error {
	if !strings.HasPrefix(workspaceID, "wsp_") || strings.ContainsAny(workspaceID, "/\\") {
		return errors.New("invalid workspace id for storage purge")
	}
	versioning, err := s.client.GetBucketVersioning(ctx, s.bucket)
	if err != nil {
		return fmt.Errorf("read workspace bucket versioning: %w", classify(err))
	}
	versioned := versioning.Enabled() || versioning.Suspended()
	var result error
	for _, prefix := range store.WorkspaceObjectPrefixes(workspaceID) {
		if err := s.purgeObjects(ctx, prefix, false, versioned, true); err != nil {
			result = errors.Join(result, err)
		}
	}
	for _, key := range keys {
		if key == "" {
			return errors.Join(result, errors.New("empty workspace object key"))
		}
		if err := s.purgeObjects(ctx, key, true, versioned, true); err != nil {
			result = errors.Join(result, err)
		}
	}
	return result
}

// PurgePrivateOriginal removes every version of one migrated object, subject to storage retention.
func (s *S3) PurgePrivateOriginal(ctx context.Context, key string) error {
	blocked, err := s.reg.DeleteBlocked(ctx, key, s.now())
	if err != nil {
		return err
	}
	if blocked {
		return ErrRetained
	}
	versioning, err := s.client.GetBucketVersioning(ctx, s.bucket)
	if err != nil {
		return classify(err)
	}
	version, err := s.reg.ObjectVersion(ctx, key)
	if err != nil {
		return err
	}
	if err := s.purgeObjects(ctx, key, true, versioning.Enabled() || versioning.Suspended(), false); err != nil {
		return err
	}
	if version != "" {
		if err := s.reg.ForgetObjectVersion(ctx, key, version); err != nil {
			return err
		}
	}
	return s.reg.ObjectDeleted(ctx, key)
}

func (s *S3) purgeObjects(ctx context.Context, prefix string, exact, versioned, bypassGovernance bool) error {
	matches := func(key string) bool {
		if exact {
			return key == prefix
		}
		return strings.HasPrefix(key, prefix)
	}
	uploadsErr := s.purgeMultipartUploads(ctx, prefix, matches)
	list := minio.ListObjectsOptions{Prefix: prefix, Recursive: true, WithVersions: versioned}
	var failed int
	var firstError error
	for obj := range s.client.ListObjectsIter(ctx, s.bucket, list) {
		if obj.Err != nil {
			return errors.Join(uploadsErr, fmt.Errorf("list workspace objects: %w", classify(obj.Err)))
		}
		if !matches(obj.Key) {
			continue
		}
		opts := minio.RemoveObjectOptions{VersionID: obj.VersionID}
		err := s.client.RemoveObject(ctx, s.bucket, obj.Key, opts)
		if bypassGovernance && errors.Is(classify(err), ErrAccessDenied) {
			// A Governance lock can be removed with the S3 permission. Compliance locks and legal holds still apply.
			opts.GovernanceBypass = true
			err = s.client.RemoveObject(ctx, s.bucket, obj.Key, opts)
		}
		if err != nil && !errors.Is(classify(err), store.ErrNotFound) {
			failed++
			if firstError == nil {
				firstError = classify(err)
			}
		}
	}
	if failed > 0 {
		return errors.Join(uploadsErr, fmt.Errorf("remove %d workspace object versions: %w", failed, firstError))
	}
	// Re-list from the beginning: a provider may invalidate a page marker as its last version is removed.
	for obj := range s.client.ListObjectsIter(ctx, s.bucket, list) {
		if obj.Err != nil {
			return errors.Join(uploadsErr, fmt.Errorf("verify workspace objects removed: %w", classify(obj.Err)))
		}
		if matches(obj.Key) {
			return errors.Join(uploadsErr, errors.New("workspace objects remain after deletion"))
		}
	}
	return errors.Join(uploadsErr, ctx.Err())
}

func (s *S3) purgeMultipartUploads(ctx context.Context, prefix string, matches func(string) bool) error {
	core := minio.Core{Client: s.client}
	keyMarker, uploadMarker := "", ""
	for {
		page, err := core.ListMultipartUploads(ctx, s.bucket, prefix, keyMarker, uploadMarker, "", 1000)
		if err != nil {
			return fmt.Errorf("list workspace multipart uploads: %w", classify(err))
		}
		for _, upload := range page.Uploads {
			if !matches(upload.Key) {
				continue
			}
			err := core.AbortMultipartUpload(ctx, s.bucket, upload.Key, upload.UploadID)
			if err != nil && minio.ToErrorResponse(err).Code != "NoSuchUpload" {
				return fmt.Errorf("abort workspace multipart upload: %w", classify(err))
			}
		}
		if !page.IsTruncated {
			return nil
		}
		keyMarker, uploadMarker = page.NextKeyMarker, page.NextUploadIDMarker
	}
}
