package api

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

const storageBucket = "encrypted-images"

func writeStorageErr(w http.ResponseWriter, status int, errCode, msg string) {
	writeJSON(w, status, map[string]any{
		"statusCode": strconv.Itoa(status),
		"error":      errCode,
		"message":    msg,
	})
}

func validateStorageObjectPath(auth AuthInfo, bucket, objPath string) (string, string, bool) {
	if bucket != storageBucket {
		return "", "", false
	}
	objPath = strings.TrimPrefix(objPath, "/")
	parts := strings.Split(objPath, "/")
	if len(parts) != 2 {
		return "", "", false
	}
	pubkey, objUUID := parts[0], parts[1]
	if pubkey != auth.Pubkey {
		return "", "", false
	}
	if _, err := uuid.Parse(objUUID); err != nil {
		return "", "", false
	}
	return objPath, objUUID, true
}

func (s *Server) handleStorageUpload(w http.ResponseWriter, r *http.Request) {
	auth := authFrom(r)
	if !auth.Authenticated() || auth.Pubkey == "" {
		writeStorageErr(w, http.StatusUnauthorized, "unauthorized", "Authentication required")
		return
	}
	if err := s.checkAccountGates(r.Context(), w, auth, true); err != nil {
		return
	}
	bucket := chi.URLParam(r, "bucket")
	rawPath := chi.URLParam(r, "*")
	objPath, objUUID, ok := validateStorageObjectPath(auth, bucket, rawPath)
	if !ok {
		writeStorageErr(w, http.StatusForbidden, "forbidden", "Invalid storage path")
		return
	}

	maxUpload := s.cfg.MaxBlobBytes
	if maxUpload <= 0 {
		maxUpload = 50 << 20
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, maxUpload+1))
	if err != nil {
		writeStorageErr(w, http.StatusBadRequest, "bad_request", "Failed to read body")
		return
	}
	if int64(len(data)) > maxUpload {
		writeStorageErr(w, http.StatusRequestEntityTooLarge, "Payload too large", "Blob exceeds maximum upload size")
		return
	}

	sum := sha256.Sum256(data)
	sumHex := hex.EncodeToString(sum[:])
	if want := strings.TrimSpace(r.Header.Get("x-pn-sha256")); want != "" && !strings.EqualFold(want, sumHex) {
		writeStorageErr(w, http.StatusBadRequest, "digest_mismatch", "SHA-256 mismatch")
		return
	}

	upsert := r.Method == http.MethodPut || strings.EqualFold(r.Header.Get("x-upsert"), "true")
	var exists bool
	_ = s.db.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM storage_objects WHERE bucket_id = $1 AND name = $2)`, bucket, objPath).Scan(&exists)
	if exists && !upsert {
		writeStorageErr(w, http.StatusConflict, "Duplicate", "The resource already exists")
		return
	}

	// Check storage quota
	if !s.isProAccount(r.Context(), auth.Pubkey) {
		var curImg, curTotal int64
		_ = s.db.QueryRow(r.Context(), `SELECT image_bytes, total_bytes FROM pubkey_quotas WHERE user_pubkey = $1`, auth.Pubkey).Scan(&curImg, &curTotal)
		if curTotal+int64(len(data)) > s.cfg.FreeMaxTotalBytes {
			writeStorageErr(w, http.StatusForbidden, "Quota exceeded", "Quota exceeded")
			return
		}
	}

	storageKey := bucket + "/" + objPath
	ct := r.Header.Get("Content-Type")
	if ct == "" {
		ct = "application/octet-stream"
	}
	if err := s.blobs.Put(r.Context(), storageKey, data, upsert); err != nil {
		if err.Error() == "blob already exists" {
			writeStorageErr(w, http.StatusConflict, "Duplicate", "The resource already exists")
			return
		}
		writeStorageErr(w, http.StatusInternalServerError, "storage_error", "Failed to store object")
		return
	}

	var objID string
	err = s.db.QueryRow(r.Context(), `
		INSERT INTO storage_objects (bucket_id, name, object_uuid, user_pubkey, size, sha256, content_type, storage_key, metadata)
		VALUES ($1, $2, $3::uuid, $4, $5, $6, $7, $8, jsonb_build_object('size', $5::bigint, 'mimetype', $7::text))
		ON CONFLICT (bucket_id, name) DO UPDATE SET
			size = EXCLUDED.size,
			sha256 = EXCLUDED.sha256,
			content_type = EXCLUDED.content_type,
			metadata = EXCLUDED.metadata,
			updated_at = now()
		RETURNING id::text
	`, bucket, objPath, objUUID, auth.Pubkey, int64(len(data)), sumHex, ct, storageKey).Scan(&objID)
	if err != nil {
		writeStorageErr(w, http.StatusInternalServerError, "db_error", "Failed to record object")
		return
	}
	_ = s.recalculateQuota(r.Context(), auth.Pubkey, nil)

	writeJSON(w, http.StatusOK, map[string]any{
		"Key": storageKey,
		"Id":  objID,
	})
}

func (s *Server) handleStorageDownload(w http.ResponseWriter, r *http.Request) {
	auth := authFrom(r)
	if !auth.Authenticated() || auth.Pubkey == "" {
		writeStorageErr(w, http.StatusUnauthorized, "unauthorized", "Authentication required")
		return
	}
	bucket := chi.URLParam(r, "bucket")
	rawPath := chi.URLParam(r, "*")
	objPath, _, ok := validateStorageObjectPath(auth, bucket, rawPath)
	if !ok {
		writeStorageErr(w, http.StatusForbidden, "forbidden", "Invalid storage path")
		return
	}

	var storageKey, ct string
	err := s.db.QueryRow(r.Context(), `
		SELECT storage_key, content_type FROM storage_objects WHERE bucket_id = $1 AND name = $2 AND user_pubkey = $3
	`, bucket, objPath, auth.Pubkey).Scan(&storageKey, &ct)
	if err != nil {
		writeStorageErr(w, http.StatusNotFound, "not_found", "Object not found")
		return
	}
	data, err := s.blobs.Get(r.Context(), storageKey)
	if err != nil {
		writeStorageErr(w, http.StatusNotFound, "not_found", "Object not found")
		return
	}

	w.Header().Set("Content-Type", ct)
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.Header().Set("Cache-Control", "private, max-age=3600")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (s *Server) handleStorageHead(w http.ResponseWriter, r *http.Request) {
	auth := authFrom(r)
	if !auth.Authenticated() || auth.Pubkey == "" {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	bucket := chi.URLParam(r, "bucket")
	rawPath := chi.URLParam(r, "*")
	objPath, _, ok := validateStorageObjectPath(auth, bucket, rawPath)
	if !ok {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	var size int64
	var ct string
	err := s.db.QueryRow(r.Context(), `
		SELECT size, content_type FROM storage_objects WHERE bucket_id = $1 AND name = $2 AND user_pubkey = $3
	`, bucket, objPath, auth.Pubkey).Scan(&size, &ct)
	if err != nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
	w.WriteHeader(http.StatusOK)
}

func (s *Server) handleStorageRemoveBatch(w http.ResponseWriter, r *http.Request) {
	auth := authFrom(r)
	if !auth.Authenticated() || auth.Pubkey == "" {
		writeStorageErr(w, http.StatusUnauthorized, "unauthorized", "Authentication required")
		return
	}
	bucket := chi.URLParam(r, "bucket")
	if bucket != storageBucket {
		writeStorageErr(w, http.StatusNotFound, "not_found", "Bucket not found")
		return
	}
	var body struct {
		Prefixes []string `json:"prefixes"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeStorageErr(w, http.StatusBadRequest, "invalid_json", "Invalid body")
		return
	}

	removed := []map[string]any{}
	for _, p := range body.Prefixes {
		objPath, _, ok := validateStorageObjectPath(auth, bucket, p)
		if !ok {
			continue
		}
		var storageKey, id string
		err := s.db.QueryRow(r.Context(), `
			DELETE FROM storage_objects WHERE bucket_id = $1 AND name = $2 AND user_pubkey = $3 RETURNING id::text, storage_key
		`, bucket, objPath, auth.Pubkey).Scan(&id, &storageKey)
		if err == nil {
			_ = s.blobs.Delete(r.Context(), storageKey)
			removed = append(removed, map[string]any{"id": id, "name": objPath, "bucket_id": bucket})
		}
	}
	_ = s.recalculateQuota(r.Context(), auth.Pubkey, nil)
	writeJSON(w, http.StatusOK, removed)
}

func (s *Server) handleStorageList(w http.ResponseWriter, r *http.Request) {
	auth := authFrom(r)
	if !auth.Authenticated() || auth.Pubkey == "" {
		writeStorageErr(w, http.StatusUnauthorized, "unauthorized", "Authentication required")
		return
	}
	bucket := chi.URLParam(r, "bucket")
	if bucket != storageBucket {
		writeStorageErr(w, http.StatusNotFound, "not_found", "Bucket not found")
		return
	}
	var body struct {
		Prefix string `json:"prefix"`
		Limit  int    `json:"limit"`
		Offset int    `json:"offset"`
		Search string `json:"search"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	prefix := strings.Trim(body.Prefix, "/")
	if prefix != "" && prefix != auth.Pubkey && !strings.HasPrefix(prefix, auth.Pubkey+"/") {
		writeStorageErr(w, http.StatusForbidden, "forbidden", "Prefix not owned by caller")
		return
	}
	if body.Limit <= 0 || body.Limit > 1000 {
		body.Limit = 100
	}
	rows, err := s.db.Query(r.Context(), `
		SELECT id::text, object_uuid::text, size, content_type, created_at, updated_at
		FROM storage_objects
		WHERE bucket_id = $1 AND user_pubkey = $2
		ORDER BY name ASC
		LIMIT $3 OFFSET $4
	`, bucket, auth.Pubkey, body.Limit, body.Offset)
	if err != nil {
		writeJSON(w, http.StatusOK, []any{})
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, name, ct string
		var sz int64
		var ca, ua time.Time
		if rows.Scan(&id, &name, &sz, &ct, &ca, &ua) == nil {
			out = append(out, map[string]any{
				"id":         id,
				"name":       name,
				"created_at": ca.UTC().Format(time.RFC3339Nano),
				"updated_at": ua.UTC().Format(time.RFC3339Nano),
				"metadata": map[string]any{
					"size":     sz,
					"mimetype": ct,
				},
			})
		}
	}
	writeJSON(w, http.StatusOK, out)
}
