package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/mynotes/backend/internal/crypto"
)

func (s *Server) handleRPC(w http.ResponseWriter, r *http.Request) {
	fn := chi.URLParam(r, "fn")
	raw, _ := io.ReadAll(io.LimitReader(r.Body, 4<<20))
	ctx := r.Context()
	auth := authFrom(r)

	// Public / anon-capable RPCs
	switch fn {
	case "burn_note_exists":
		var p struct {
			ID string `json:"p_id"`
		}
		_ = json.Unmarshal(raw, &p)
		if p.ID == "" {
			p.ID = r.URL.Query().Get("p_id")
		}
		var exists bool
		_ = s.db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM burn_notes WHERE id = $1::uuid AND expires_at > now())`, p.ID).Scan(&exists)
		writeJSON(w, http.StatusOK, exists)
		return

	case "consume_burn_note":
		var p struct {
			NoteID string `json:"note_id"`
		}
		_ = json.Unmarshal(raw, &p)
		if p.NoteID == "" {
			p.NoteID = r.URL.Query().Get("note_id")
		}
		var ct string
		err := s.db.QueryRow(ctx, `
			DELETE FROM burn_notes WHERE id = $1::uuid AND expires_at > now() RETURNING ciphertext
		`, p.NoteID).Scan(&ct)
		if err != nil {
			writeJSON(w, http.StatusOK, nil)
			return
		}
		writeJSON(w, http.StatusOK, ct)
		return
	}

	if !auth.Authenticated() {
		writePgrstError(w, http.StatusUnauthorized, "PGRST301", "JWT required")
		return
	}

	switch fn {
	case "account_status":
		status, err := s.getAccountLoginStatus(ctx, auth)
		if err != nil {
			writePgrstError(w, http.StatusInternalServerError, "XX000", "status_failed")
			return
		}
		writeJSON(w, http.StatusOK, status)

	case "mfa_status":
		var factorCount int
		_ = s.db.QueryRow(ctx, `SELECT count(*) FROM mfa_factors WHERE user_id = $1 AND status = 'verified'`, auth.UserID).Scan(&factorCount)
		enrolled := factorCount > 0
		satisfied := !enrolled || auth.AAL == "aal2"
		mfaProvider := any(nil)
		switch auth.Provider {
		case "google", "apple", "github":
			mfaProvider = auth.Provider
		case "", "email", "anonymous", "phrase":
			mfaProvider = "phrase"
		}
		canEnroll := mfaProvider == "phrase"
		writeJSON(w, http.StatusOK, map[string]any{
			"available":     true,
			"setup_enabled": true,
			"enrolled":      enrolled,
			"satisfied":     satisfied,
			"provider":      mfaProvider,
			"wrong_login":   false,
			"can_enroll":    canEnroll,
			"reason":        nil,
		})

	case "mfa_enroll_preflight":
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})

	case "mfa_cancel_setup":
		var p struct {
			FactorID string `json:"p_factor_id"`
		}
		_ = json.Unmarshal(raw, &p)
		_, _ = s.db.Exec(ctx, `DELETE FROM mfa_factors WHERE id = $1::uuid AND user_id = $2 AND status = 'unverified'`, p.FactorID, auth.UserID)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})

	case "device_registered":
		if auth.Pubkey == "" {
			writeJSON(w, http.StatusOK, false)
			return
		}
		var p struct {
			DeviceID string `json:"p_device_id"`
		}
		_ = json.Unmarshal(raw, &p)
		var exists bool
		_ = s.db.QueryRow(ctx, `
			SELECT EXISTS(SELECT 1 FROM devices WHERE pubkey = $1 AND device_id = $2 AND revoked_at IS NULL)
		`, auth.Pubkey, p.DeviceID).Scan(&exists)
		writeJSON(w, http.StatusOK, exists)

	case "device_heartbeat":
		if auth.Pubkey == "" {
			writeJSON(w, http.StatusOK, false)
			return
		}
		var acctEpoch int
		var deletedAt *time.Time
		if err := s.db.QueryRow(ctx, `SELECT key_epoch, deleted_at FROM accounts WHERE pubkey = $1`, auth.Pubkey).Scan(&acctEpoch, &deletedAt); err == nil {
			if deletedAt != nil {
				writeJSON(w, http.StatusOK, "phrase_replaced")
				return
			}
			if acctEpoch > 1 {
				var sessEpoch int
				var bound *string
				_ = s.db.QueryRow(ctx, `SELECT key_epoch, bound_account FROM sessions WHERE id = $1`, auth.SessionID).Scan(&sessEpoch, &bound)
				if sessEpoch != acctEpoch || bound == nil || *bound != auth.Pubkey {
					writeJSON(w, http.StatusOK, "phrase_replaced")
					return
				}
			}
		}
		var p struct {
			DeviceID   string  `json:"p_device_id"`
			AppVersion *string `json:"p_app_version"`
		}
		_ = json.Unmarshal(raw, &p)
		tag, _ := s.db.Exec(ctx, `
			UPDATE devices
			SET last_seen_at = now(), app_version = COALESCE($3, app_version)
			WHERE pubkey = $1 AND device_id = $2 AND revoked_at IS NULL
		`, auth.Pubkey, p.DeviceID, p.AppVersion)
		writeJSON(w, http.StatusOK, tag.RowsAffected() > 0)

	case "tombstone_notes":
		if auth.Pubkey == "" {
			writePgrstError(w, http.StatusForbidden, "42501", "pubkey_not_linked")
			return
		}
		if err := s.checkAccountGates(ctx, w, auth, true); err != nil {
			return
		}
		var p struct {
			IDs   []string `json:"p_ids"`
			Seals []string `json:"p_seals"`
		}
		_ = json.Unmarshal(raw, &p)
		tombstoned := []string{}
		for i, id := range p.IDs {
			var seal *string
			if i < len(p.Seals) && p.Seals[i] != "" {
				sVal := p.Seals[i]
				seal = &sVal
			}
			tag, err := s.db.Exec(ctx, `
				UPDATE notes
				SET deleted_at = COALESCE(deleted_at, now()),
				    ciphertext = '',
				    nonce = '',
				    tombstone_seal = COALESCE($3, tombstone_seal)
				WHERE id = $1::uuid AND user_pubkey = $2 AND deleted_at IS NULL
			`, id, auth.Pubkey, seal)
			if err == nil && tag.RowsAffected() > 0 {
				tombstoned = append(tombstoned, id)
				_, _ = s.db.Exec(ctx, `DELETE FROM note_versions WHERE note_id = $1::uuid AND user_pubkey = $2`, id, auth.Pubkey)
			}
		}
		_ = s.recalculateQuota(ctx, auth.Pubkey, nil)
		if len(tombstoned) > 0 {
			s.events.Publish(auth.Pubkey, `{"table":"notes","op":"tombstone"}`)
		}
		writeJSON(w, http.StatusOK, tombstoned)

	case "adjust_blob_bytes":
		if auth.Pubkey == "" {
			writePgrstError(w, http.StatusForbidden, "42501", "pubkey_not_linked")
			return
		}
		var p struct {
			Delta int64 `json:"delta"`
		}
		_ = json.Unmarshal(raw, &p)
		_, _ = s.db.Exec(ctx, `
			INSERT INTO pubkey_quotas (user_pubkey, note_count, total_bytes, image_bytes)
			VALUES ($1, 0, GREATEST(0, $2), GREATEST(0, $2))
			ON CONFLICT (user_pubkey) DO UPDATE SET
				image_bytes = GREATEST(0, pubkey_quotas.image_bytes + $2),
				total_bytes = GREATEST(0, pubkey_quotas.total_bytes + $2),
				updated_at = now()
		`, auth.Pubkey, p.Delta)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})

	case "recalculate_my_quota":
		if auth.Pubkey == "" {
			writePgrstError(w, http.StatusForbidden, "42501", "pubkey_not_linked")
			return
		}
		var p struct {
			PendingGC []string `json:"p_pending_gc"`
		}
		_ = json.Unmarshal(raw, &p)
		_ = s.recalculateQuota(ctx, auth.Pubkey, p.PendingGC)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})

	case "get_my_quota_status":
		if auth.Pubkey == "" {
			writePgrstError(w, http.StatusForbidden, "42501", "pubkey_not_linked")
			return
		}
		maxNotes := int64(s.cfg.MaxNotesPerAccount)
		maxTotal := s.cfg.FreeMaxTotalBytes
		maxImages := s.cfg.FreeMaxTotalBytes
		if s.isProAccount(ctx, auth.Pubkey) {
			maxTotal = s.cfg.ProMaxTotalBytes
			maxImages = s.cfg.ProMaxTotalBytes
		}
		var exceededSince *time.Time
		_ = s.db.QueryRow(ctx, `SELECT quota_exceeded_since FROM pubkey_quotas WHERE user_pubkey = $1`, auth.Pubkey).Scan(&exceededSince)
		writeJSON(w, http.StatusOK, map[string]any{
			"max_notes":            maxNotes,
			"max_total_bytes":      maxTotal,
			"max_image_bytes":      maxImages,
			"quota_exceeded_since": exceededSince,
		})

	case "get_my_quota_limits":
		maxNotes := int64(s.cfg.MaxNotesPerAccount)
		maxTotal := s.cfg.FreeMaxTotalBytes
		maxImages := s.cfg.FreeMaxTotalBytes
		if auth.Pubkey != "" && s.isProAccount(ctx, auth.Pubkey) {
			maxTotal = s.cfg.ProMaxTotalBytes
			maxImages = s.cfg.ProMaxTotalBytes
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"max_notes":       maxNotes,
			"max_total_bytes": maxTotal,
			"max_image_bytes": maxImages,
		})

	case "get_my_storage_subs":
		writeJSON(w, http.StatusOK, []any{})

	case "get_storage_sub_status":
		writeJSON(w, http.StatusOK, map[string]any{"active": false})

	case "has_active_storage_sub":
		writeJSON(w, http.StatusOK, false)

	case "is_pro":
		writeJSON(w, http.StatusOK, auth.Pubkey != "" && s.isProAccount(ctx, auth.Pubkey))

	case "blob_exists":
		if auth.Pubkey == "" {
			writeJSON(w, http.StatusOK, map[string]any{"in_r2": false, "in_supabase": false})
			return
		}
		var p struct {
			UUID string `json:"p_uuid"`
		}
		_ = json.Unmarshal(raw, &p)
		var exists bool
		_ = s.db.QueryRow(ctx, `
			SELECT EXISTS(SELECT 1 FROM storage_objects WHERE user_pubkey = $1 AND object_uuid = $2::uuid)
		`, auth.Pubkey, p.UUID).Scan(&exists)
		writeJSON(w, http.StatusOK, map[string]any{
			"in_r2":       false,
			"in_supabase": exists,
		})

	case "blob_list":
		if auth.Pubkey == "" {
			writeJSON(w, http.StatusOK, []any{})
			return
		}
		var p struct {
			After *string `json:"p_after"`
			Limit int     `json:"p_limit"`
		}
		_ = json.Unmarshal(raw, &p)
		if p.Limit <= 0 || p.Limit > 1000 {
			p.Limit = 200
		}
		after := "00000000-0000-0000-0000-000000000000"
		if p.After != nil && *p.After != "" {
			after = *p.After
		}
		rows, err := s.db.Query(ctx, `
			SELECT object_uuid::text, size, created_at, updated_at
			FROM storage_objects
			WHERE user_pubkey = $1 AND object_uuid > $2::uuid
			ORDER BY object_uuid ASC
			LIMIT $3
		`, auth.Pubkey, after, p.Limit)
		if err != nil {
			writeJSON(w, http.StatusOK, []any{})
			return
		}
		defer rows.Close()
		out := []map[string]any{}
		for rows.Next() {
			var uid string
			var sz int64
			var ca, ua time.Time
			if rows.Scan(&uid, &sz, &ca, &ua) == nil {
				out = append(out, map[string]any{
					"uuid":       uid,
					"size":       sz,
					"created_at": ca.UTC().Format(time.RFC3339Nano),
					"updated_at": ua.UTC().Format(time.RFC3339Nano),
				})
			}
		}
		writeJSON(w, http.StatusOK, out)

	case "dms_check":
		if auth.Pubkey == "" {
			writePgrstError(w, http.StatusForbidden, "42501", "pubkey_not_linked")
			return
		}
		var months *int
		var wipeGen int
		var wipedAt, deletesOn *time.Time
		_ = s.db.QueryRow(ctx, `
			SELECT dms_months, dms_wipe_gen, dms_wiped_at, dms_deletes_on FROM accounts WHERE pubkey = $1
		`, auth.Pubkey).Scan(&months, &wipeGen, &wipedAt, &deletesOn)
		writeJSON(w, http.StatusOK, map[string]any{
			"months":     months,
			"wipe_gen":   wipeGen,
			"wiped_at":   wipedAt,
			"deletes_on": deletesOn,
		})

	case "dms_set":
		if auth.Pubkey == "" {
			writePgrstError(w, http.StatusForbidden, "42501", "pubkey_not_linked")
			return
		}
		var p struct {
			Months *int `json:"p_months"`
		}
		_ = json.Unmarshal(raw, &p)
		_, _ = s.db.Exec(ctx, `UPDATE accounts SET dms_months = $2 WHERE pubkey = $1`, auth.Pubkey, p.Months)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})

	case "account_key_ring":
		if auth.Pubkey == "" {
			writePgrstError(w, http.StatusForbidden, "42501", "pubkey_not_linked")
			return
		}
		var epoch int
		var keyRing *string
		var rotatedAt *time.Time
		_ = s.db.QueryRow(ctx, `
			SELECT key_epoch, key_ring, rotated_at FROM accounts WHERE pubkey = $1
		`, auth.Pubkey).Scan(&epoch, &keyRing, &rotatedAt)
		writeJSON(w, http.StatusOK, map[string]any{
			"epoch":      epoch,
			"key_ring":   keyRing,
			"rotated_at": rotatedAt,
		})

	case "reencrypt_note_version":
		if auth.Pubkey == "" {
			writePgrstError(w, http.StatusForbidden, "42501", "pubkey_not_linked")
			return
		}
		var p struct {
			ID            string `json:"p_id"`
			ExpectedNonce string `json:"p_expected_nonce"`
			ExpectedEpoch int    `json:"p_expected_epoch"`
			Ciphertext    string `json:"p_ciphertext"`
			Nonce         string `json:"p_nonce"`
			KeyEpoch      int    `json:"p_key_epoch"`
		}
		_ = json.Unmarshal(raw, &p)
		tag, err := s.db.Exec(ctx, `
			UPDATE note_versions
			SET ciphertext = $4, nonce = $5, key_epoch = $6
			WHERE id = $1::uuid AND user_pubkey = $2 AND nonce = $3 AND key_epoch = $7
		`, p.ID, auth.Pubkey, p.ExpectedNonce, p.Ciphertext, p.Nonce, p.KeyEpoch, p.ExpectedEpoch)
		writeJSON(w, http.StatusOK, err == nil && tag.RowsAffected() > 0)

	case "custodial_release_notices":
		writeJSON(w, http.StatusOK, map[string]any{
			"now":   time.Now().UTC().Format(time.RFC3339Nano),
			"times": []any{},
		})

	case "custodial_release_pending":
		writeJSON(w, http.StatusOK, []any{})

	case "extension_inbox_claim":
		if auth.Pubkey == "" {
			writePgrstError(w, http.StatusForbidden, "42501", "pubkey_not_linked")
			return
		}
		var p struct {
			IDs    []string `json:"p_ids"`
			Device string   `json:"p_device"`
		}
		_ = json.Unmarshal(raw, &p)
		claimed := []string{}
		for _, id := range p.IDs {
			tag, err := s.db.Exec(ctx, `
				UPDATE extension_inbox SET claimed_by = $3, claimed_at = now()
				WHERE id = $1::uuid AND user_pubkey = $2 AND claimed_at IS NULL
			`, id, auth.Pubkey, p.Device)
			if err == nil && tag.RowsAffected() > 0 {
				claimed = append(claimed, id)
			}
		}
		writeJSON(w, http.StatusOK, claimed)

	case "extension_inbox_now":
		writeJSON(w, http.StatusOK, time.Now().UTC().Format(time.RFC3339Nano))

	case "extension_remove_anyway":
		if auth.Pubkey == "" {
			writePgrstError(w, http.StatusForbidden, "42501", "pubkey_not_linked")
			return
		}
		var p struct {
			ID string `json:"p_id"`
		}
		_ = json.Unmarshal(raw, &p)
		_, _ = s.db.Exec(ctx, `DELETE FROM extension_tokens WHERE id = $1::uuid AND user_pubkey = $2`, p.ID, auth.Pubkey)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})

	default:
		writePgrstError(w, http.StatusNotFound, "PGRST202", "Could not find the function public."+fn)
	}
}

func (s *Server) getAccountLoginStatus(ctx context.Context, auth AuthInfo) (map[string]any, error) {
	var email *string
	var appMetaRaw []byte
	var passwordHash *string
	err := s.db.QueryRow(ctx, `SELECT email, app_metadata, password_hash FROM users WHERE id = $1`, auth.UserID).Scan(&email, &appMetaRaw, &passwordHash)
	if err != nil {
		return nil, err
	}
	appMeta := map[string]any{}
	_ = json.Unmarshal(appMetaRaw, &appMeta)
	provider, _ := appMeta["provider"].(string)
	phraseEmail := ""
	if auth.Pubkey != "" {
		phraseEmail = auth.Pubkey + "@" + crypto.AuthEmailDomain
	}
	isPhrase := email != nil && strings.HasSuffix(*email, "@"+crypto.AuthEmailDomain)
	emailActive := email != nil && !isPhrase && passwordHash != nil
	oauthProvider := any(nil)
	if provider != "" && provider != "email" && provider != "anonymous" && provider != "phrase" {
		oauthProvider = provider
	}
	mfaEnabled := false
	_ = s.db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM mfa_factors WHERE user_id = $1 AND status = 'verified')`, auth.UserID).Scan(&mfaEnabled)

	return map[string]any{
		"phrase": map[string]any{
			"active": auth.Pubkey != "" && (isPhrase || passwordHash != nil),
			"email":  phraseEmail,
		},
		"oauth": map[string]any{
			"active":   oauthProvider != nil,
			"provider": oauthProvider,
			"email":    email,
			"staged":   false,
		},
		"email": map[string]any{
			"active": emailActive,
			"email":  email,
			"staged": false,
		},
		"custodial":   auth.Custodial,
		"custodialAt": nil,
		"mfaEnabled":  mfaEnabled,
		"hasMfa":      mfaEnabled,
		"provider":    provider,
	}, nil
}

func (s *Server) recalculateQuota(ctx context.Context, pubkey string, pendingGC []string) error {
	var noteCount int
	var noteBytes int64
	_ = s.db.QueryRow(ctx, `
		SELECT count(*), COALESCE(sum(octet_length(ciphertext) + octet_length(nonce)), 0)
		FROM notes
		WHERE user_pubkey = $1 AND deleted_at IS NULL
	`, pubkey).Scan(&noteCount, &noteBytes)

	var versionBytes int64
	_ = s.db.QueryRow(ctx, `
		SELECT COALESCE(sum(octet_length(ciphertext) + octet_length(nonce)), 0)
		FROM note_versions WHERE user_pubkey = $1
	`, pubkey).Scan(&versionBytes)

	var settingsBytes int64
	_ = s.db.QueryRow(ctx, `
		SELECT COALESCE(sum(octet_length(ciphertext) + octet_length(nonce)), 0)
		FROM user_settings WHERE user_pubkey = $1
	`, pubkey).Scan(&settingsBytes)

	// Exclude any pendingGC uuids from image byte tally cleanly
	gcClause := ""
	args := []any{pubkey}
	if len(pendingGC) > 0 {
		gcClause = fmt.Sprintf(" AND object_uuid::text <> ALL($2::text[])")
		args = append(args, pendingGC)
	}
	var imageBytes int64
	_ = s.db.QueryRow(ctx, fmt.Sprintf(`
		SELECT COALESCE(sum(size), 0) FROM storage_objects WHERE user_pubkey = $1%s
	`, gcClause), args...).Scan(&imageBytes)

	totalBytes := noteBytes + versionBytes + settingsBytes + imageBytes
	_, err := s.db.Exec(ctx, `
		INSERT INTO pubkey_quotas (user_pubkey, note_count, total_bytes, image_bytes, updated_at)
		VALUES ($1, $2, $3, $4, now())
		ON CONFLICT (user_pubkey) DO UPDATE SET
			note_count = EXCLUDED.note_count,
			total_bytes = EXCLUDED.total_bytes,
			image_bytes = EXCLUDED.image_bytes,
			updated_at = now()
	`, pubkey, noteCount, totalBytes, imageBytes)
	return err
}
