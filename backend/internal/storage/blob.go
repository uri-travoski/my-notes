package storage

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/mynotes/backend/internal/config"
)

var (
	ErrNotFound = errors.New("blob not found")
	ErrExists   = errors.New("blob already exists")
)

type BlobStore interface {
	Put(ctx context.Context, key string, data []byte, overwrite bool) error
	Get(ctx context.Context, key string) ([]byte, error)
	Delete(ctx context.Context, key string) error
	Exists(ctx context.Context, key string) (bool, error)
}

func NewBlobStore(cfg config.Config) (BlobStore, error) {
	if cfg.StorageBackend == "s3" {
		if cfg.S3Endpoint == "" || cfg.S3Bucket == "" || cfg.S3AccessKey == "" || cfg.S3SecretKey == "" {
			return nil, fmt.Errorf("s3 storage enabled but S3_ENDPOINT/S3_BUCKET/S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY missing")
		}
		return &S3BlobStore{
			endpoint:  cfg.S3Endpoint,
			region:    cfg.S3Region,
			bucket:    cfg.S3Bucket,
			accessKey: cfg.S3AccessKey,
			secretKey: cfg.S3SecretKey,
			pathStyle: cfg.S3PathStyle,
			client:    &http.Client{Timeout: 120 * time.Second},
		}, nil
	}
	if err := os.MkdirAll(cfg.BlobDir, 0o750); err != nil {
		return nil, fmt.Errorf("create blob dir %s: %w", cfg.BlobDir, err)
	}
	return &LocalBlobStore{root: cfg.BlobDir}, nil
}

// LocalBlobStore stores encrypted blobs on local disk under <root>/<pubkey>/<uuid>.
type LocalBlobStore struct {
	root string
}

func (l *LocalBlobStore) resolve(key string) (string, error) {
	clean := filepath.Clean(strings.TrimPrefix(key, "/"))
	if clean == "." || strings.Contains(clean, "..") || filepath.IsAbs(clean) {
		return "", fmt.Errorf("invalid storage key")
	}
	full := filepath.Join(l.root, clean)
	rel, err := filepath.Rel(l.root, full)
	if err != nil || strings.HasPrefix(rel, "..") {
		return "", fmt.Errorf("invalid storage path")
	}
	return full, nil
}

func (l *LocalBlobStore) Put(_ context.Context, key string, data []byte, overwrite bool) error {
	full, err := l.resolve(key)
	if err != nil {
		return err
	}
	if !overwrite {
		if _, err := os.Stat(full); err == nil {
			return ErrExists
		}
	}
	if err := os.MkdirAll(filepath.Dir(full), 0o750); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(full), ".tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if !overwrite {
		// Atomic create-only check via hard link + unlink temp, fallback to rename if unsupported.
		if err := os.Link(tmpName, full); err != nil {
			_ = os.Remove(tmpName)
			if errors.Is(err, os.ErrExist) {
				return ErrExists
			}
			return err
		}
		_ = os.Remove(tmpName)
		return nil
	}
	if err := os.Rename(tmpName, full); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return nil
}

func (l *LocalBlobStore) Get(_ context.Context, key string) ([]byte, error) {
	full, err := l.resolve(key)
	if err != nil {
		return nil, err
	}
	b, err := os.ReadFile(full)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return b, nil
}

func (l *LocalBlobStore) Delete(_ context.Context, key string) error {
	full, err := l.resolve(key)
	if err != nil {
		return err
	}
	err = os.Remove(full)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

func (l *LocalBlobStore) Exists(_ context.Context, key string) (bool, error) {
	full, err := l.resolve(key)
	if err != nil {
		return false, err
	}
	_, err = os.Stat(full)
	if err == nil {
		return true, nil
	}
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	return false, err
}

// S3BlobStore implements minimal AWS Signature V4 S3-compatible object storage (R2 / B2 / S3).
type S3BlobStore struct {
	endpoint  string
	region    string
	bucket    string
	accessKey string
	secretKey string
	pathStyle bool
	client    *http.Client
}

func (s *S3BlobStore) objectURL(key string) (string, error) {
	u, err := url.Parse(s.endpoint)
	if err != nil {
		return "", err
	}
	escapedKey := escapeS3Path(strings.TrimLeft(key, "/"))
	if s.pathStyle {
		u.Path = strings.TrimRight(u.Path, "/") + "/" + url.PathEscape(s.bucket) + "/" + escapedKey
	} else {
		u.Host = s.bucket + "." + u.Host
		u.Path = "/" + escapedKey
	}
	return u.String(), nil
}

func escapeS3Path(p string) string {
	parts := strings.Split(p, "/")
	for i, part := range parts {
		parts[i] = url.PathEscape(part)
	}
	return strings.Join(parts, "/")
}

func (s *S3BlobStore) doSigned(ctx context.Context, method, key string, body []byte, extraHeaders map[string]string) (*http.Response, error) {
	targetURL, err := s.objectURL(key)
	if err != nil {
		return nil, err
	}
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, targetURL, reader)
	if err != nil {
		return nil, err
	}
	for k, v := range extraHeaders {
		req.Header.Set(k, v)
	}
	now := time.Now().UTC()
	amzDate := now.Format("20060102T150405Z")
	dateStamp := now.Format("20060102")
	payloadSum := sha256.Sum256(body)
	payloadHash := hex.EncodeToString(payloadSum[:])

	req.Header.Set("x-amz-date", amzDate)
	req.Header.Set("x-amz-content-sha256", payloadHash)
	req.Header.Set("Host", req.URL.Host)

	headerKeys := make([]string, 0, len(req.Header))
	canonHeaders := make(map[string]string, len(req.Header))
	for k, vals := range req.Header {
		lk := strings.ToLower(k)
		if lk == "host" || strings.HasPrefix(lk, "x-amz-") || lk == "content-type" || lk == "if-none-match" {
			headerKeys = append(headerKeys, lk)
			canonHeaders[lk] = strings.TrimSpace(strings.Join(vals, ","))
		}
	}
	sort.Strings(headerKeys)
	var canonHeaderStr strings.Builder
	for _, k := range headerKeys {
		canonHeaderStr.WriteString(k)
		canonHeaderStr.WriteByte(':')
		canonHeaderStr.WriteString(canonHeaders[k])
		canonHeaderStr.WriteByte('\n')
	}
	signedHeaders := strings.Join(headerKeys, ";")

	canonicalReq := strings.Join([]string{
		method,
		req.URL.EscapedPath(),
		req.URL.RawQuery,
		canonHeaderStr.String(),
		signedHeaders,
		payloadHash,
	}, "\n")
	canonHash := sha256.Sum256([]byte(canonicalReq))
	scope := dateStamp + "/" + s.region + "/s3/aws4_request"
	stringToSign := "AWS4-HMAC-SHA256\n" + amzDate + "\n" + scope + "\n" + hex.EncodeToString(canonHash[:])

	kDate := hmacSHA256([]byte("AWS4"+s.secretKey), dateStamp)
	kRegion := hmacSHA256(kDate, s.region)
	kService := hmacSHA256(kRegion, "s3")
	kSigning := hmacSHA256(kService, "aws4_request")
	sig := hex.EncodeToString(hmacSHA256(kSigning, stringToSign))

	req.Header.Set("Authorization", fmt.Sprintf("AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s", s.accessKey, scope, signedHeaders, sig))
	return s.client.Do(req)
}

func hmacSHA256(key []byte, data string) []byte {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(data))
	return m.Sum(nil)
}

func (s *S3BlobStore) Put(ctx context.Context, key string, data []byte, overwrite bool) error {
	headers := map[string]string{"Content-Type": "application/octet-stream"}
	if !overwrite {
		headers["If-None-Match"] = "*"
	}
	res, err := s.doSigned(ctx, http.MethodPut, key, data, headers)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusPreconditionFailed || res.StatusCode == http.StatusConflict {
		return ErrExists
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(res.Body, 512))
		return fmt.Errorf("s3 put %d: %s", res.StatusCode, string(b))
	}
	return nil
}

func (s *S3BlobStore) Get(ctx context.Context, key string) ([]byte, error) {
	res, err := s.doSigned(ctx, http.MethodGet, key, nil, nil)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		return nil, ErrNotFound
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, fmt.Errorf("s3 get %d", res.StatusCode)
	}
	return io.ReadAll(res.Body)
}

func (s *S3BlobStore) Delete(ctx context.Context, key string) error {
	res, err := s.doSigned(ctx, http.MethodDelete, key, nil, nil)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound || (res.StatusCode >= 200 && res.StatusCode < 300) {
		return nil
	}
	return fmt.Errorf("s3 delete %d", res.StatusCode)
}

func (s *S3BlobStore) Exists(ctx context.Context, key string) (bool, error) {
	res, err := s.doSigned(ctx, http.MethodHead, key, nil, nil)
	if err != nil {
		return false, err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		return false, nil
	}
	if res.StatusCode >= 200 && res.StatusCode < 300 {
		return true, nil
	}
	return false, fmt.Errorf("s3 head %d", res.StatusCode)
}
