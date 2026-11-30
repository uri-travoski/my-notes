package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/mynotes/backend/internal/crypto"
)

func (s *Server) requireAuthForFn(w http.ResponseWriter, r *http.Request) (AuthInfo, bool) {
	hdr := r.Header.Get("Authorization")
	if !strings.HasPrefix(hdr, "Bearer ") || strings.TrimSpace(strings.TrimPrefix(hdr, "Bearer ")) == "" {
		writeFnError(w, http.StatusUnauthorized, "missing_bearer")
		return AuthInfo{}, false
	}
	auth := authFrom(r)
	if !auth.Authenticated() {
		writeFnError(w, http.StatusUnauthorized, "invalid_session")
		return AuthInfo{}, false
	}
	return auth, true
}

func (s *Server) handleFnLinkPubkey(w http.ResponseWriter, r *http.Request) {
	rawBody, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		writeFnError(w, http.StatusBadRequest, "invalid_body")
		return
	}
	var probe struct {
		Op           string  `json:"op"`
		Pubkey       string  `json:"pubkey"`
		Nonce        string  `json:"nonce"`
		NonceID      string  `json:"nonceId"`
		Signature    string  `json:"signature"`
		Stamp        string  `json:"stamp"`
		AuthPassword *string `json:"authPassword"`
		SkipBound    bool    `json:"skipBound"`
	}
	if err := json.Unmarshal(rawBody, &probe); err != nil {
		writeFnError(w, http.StatusBadRequest, "invalid_json")
		return
	}
	ctx := r.Context()
	now := time.Now().UTC()

	// Unauthenticated ops (called with anon key): resolve-nonce, resolve
	switch probe.Op {
	case "resolve-nonce":
		if !crypto.Hex32Re.MatchString(probe.Pubkey) {
			writeFnError(w, http.StatusBadRequest, "invalid_pubkey")
			return
		}
		nonce := crypto.MakeStamp(s.cfg.StampSecret, "resolve", probe.Pubkey, now)
		writeJSON(w, http.StatusOK, map[string]any{"nonce": nonce})
		return

	case "resolve":
		if !crypto.Hex32Re.MatchString(probe.Pubkey) {
			writeFnError(w, http.StatusBadRequest, "invalid_pubkey")
			return
		}
		if !crypto.VerifyStamp(s.cfg.StampSecret, "resolve", probe.Pubkey, probe.Nonce, now) {
			writeFnError(w, http.StatusBadRequest, "nonce_invalid")
			return
		}
		msg := fmt.Sprintf("resolve:%s:%s", probe.Pubkey, probe.Nonce)
		if !crypto.VerifyEd25519(probe.Pubkey, probe.Signature, msg) {
			writeFnError(w, http.StatusForbidden, "signature_invalid")
			return
		}
		// Check if active signing key of any account.
		var acctPubkey string
		var keyEpoch int
		var deletedAt *time.Time
		err := s.db.QueryRow(ctx, `
			SELECT pubkey, key_epoch, deleted_at FROM accounts WHERE signing_pubkey = $1
		`, probe.Pubkey).Scan(&acctPubkey, &keyEpoch, &deletedAt)
		if err == nil {
			if deletedAt != nil {
				writeJSON(w, http.StatusOK, map[string]any{"status": "deleted"})
				return
			}
			if acctPubkey == probe.Pubkey && keyEpoch == 1 {
				writeJSON(w, http.StatusOK, map[string]any{"status": "unknown"})
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"status": "current", "account": acctPubkey, "epoch": keyEpoch})
			return
		}
		// Check retired signing keys.
		var retiredFor string
		err = s.db.QueryRow(ctx, `
			SELECT r.account_pubkey, a.deleted_at
			FROM retired_signing_keys r
			JOIN accounts a ON a.pubkey = r.account_pubkey
			WHERE r.signing_pubkey = $1
		`, probe.Pubkey).Scan(&retiredFor, &deletedAt)
		if err == nil {
			if deletedAt != nil {
				writeJSON(w, http.StatusOK, map[string]any{"status": "deleted"})
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"status": "retired"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"status": "unknown"})
		return
	}

	// Authenticated ops
	auth, ok := s.requireAuthForFn(w, r)
	if !ok {
		return
	}

	switch probe.Op {
	case "link-stamp":
		stamp := crypto.MakeStamp(s.cfg.StampSecret, "link", auth.UserID, now)
		writeJSON(w, http.StatusOK, map[string]any{"stamp": stamp})
		return

	case "bind-nonce":
		if auth.Pubkey == "" {
			writeFnError(w, http.StatusBadRequest, "bind_refused")
			return
		}
		var acctEpoch int
		var deletedAt *time.Time
		err := s.db.QueryRow(ctx, `SELECT key_epoch, deleted_at FROM accounts WHERE pubkey = $1`, auth.Pubkey).Scan(&acctEpoch, &deletedAt)
		if err != nil || deletedAt != nil {
			writeFnError(w, http.StatusForbidden, "bind_refused")
			return
		}
		if acctEpoch == 1 {
			writeJSON(w, http.StatusOK, map[string]any{"epoch": 1, "bound": true})
			return
		}
		var sessEpoch int
		var boundAcct *string
		_ = s.db.QueryRow(ctx, `SELECT key_epoch, bound_account FROM sessions WHERE id = $1`, auth.SessionID).Scan(&sessEpoch, &boundAcct)
		if probe.SkipBound && sessEpoch == acctEpoch && boundAcct != nil && *boundAcct == auth.Pubkey {
			writeJSON(w, http.StatusOK, map[string]any{"epoch": acctEpoch, "bound": true})
			return
		}
		nonceID := uuid.NewString()
		_, err = s.db.Exec(ctx, `
			INSERT INTO action_nonces (id, auth_uid, session_id, account, purpose, body_digest, expires_at)
			VALUES ($1, $2, $3, $4, 'bind-session', '', $5)
		`, nonceID, auth.UserID, auth.SessionID, auth.Pubkey, now.Add(2*time.Minute))
		if err != nil {
			writeFnError(w, http.StatusInternalServerError, "nonce_failed")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"epoch": acctEpoch, "nonceId": nonceID})
		return

	case "bind-session":
		if auth.Pubkey == "" || probe.NonceID == "" {
			writeFnError(w, http.StatusBadRequest, "bind_refused")
			return
		}
		var signingKey string
		var acctEpoch int
		var deletedAt *time.Time
		err := s.db.QueryRow(ctx, `SELECT signing_pubkey, key_epoch, deleted_at FROM accounts WHERE pubkey = $1`, auth.Pubkey).Scan(&signingKey, &acctEpoch, &deletedAt)
		if err != nil || deletedAt != nil {
			writeFnError(w, http.StatusForbidden, "bind_refused")
			return
		}
		var consumedAt *time.Time
		var exp time.Time
		err = s.db.QueryRow(ctx, `
			SELECT consumed_at, expires_at FROM action_nonces
			WHERE id = $1 AND auth_uid = $2 AND session_id = $3 AND account = $4 AND purpose = 'bind-session'
		`, probe.NonceID, auth.UserID, auth.SessionID, auth.Pubkey).Scan(&consumedAt, &exp)
		if err != nil || consumedAt != nil || exp.Before(now) {
			writeFnError(w, http.StatusBadRequest, "bind_refused")
			return
		}
		msg := fmt.Sprintf("bind-session:%s:%s:%s:%s", probe.NonceID, auth.UserID, auth.SessionID, auth.Pubkey)
		if !crypto.VerifyEd25519(signingKey, probe.Signature, msg) {
			writeFnError(w, http.StatusForbidden, "signature_invalid")
			return
		}
		_, _ = s.db.Exec(ctx, `UPDATE action_nonces SET consumed_at = now() WHERE id = $1`, probe.NonceID)
		_, _ = s.db.Exec(ctx, `UPDATE sessions SET key_epoch = $1, bound_account = $2, updated_at = now() WHERE id = $3`, acctEpoch, auth.Pubkey, auth.SessionID)
		writeJSON(w, http.StatusOK, map[string]any{"epoch": acctEpoch})
		return

	case "":
		// Default link op
	default:
		writeFnError(w, http.StatusBadRequest, "invalid_op")
		return
	}

	if !crypto.Hex32Re.MatchString(probe.Pubkey) {
		writeFnError(w, http.StatusBadRequest, "invalid_pubkey")
		return
	}

	// Verify stamp if provided (or require valid stamp)
	var pwVal any
	if probe.AuthPassword != nil {
		if !crypto.Hex32Re.MatchString(*probe.AuthPassword) {
			writeFnError(w, http.StatusBadRequest, "invalid_auth_password")
			return
		}
		pwVal = *probe.AuthPassword
	}
	var expectedMsg string
	if probe.Stamp != "" {
		if !crypto.VerifyStamp(s.cfg.StampSecret, "link", auth.UserID, probe.Stamp, now) {
			writeFnError(w, http.StatusBadRequest, "stamp_invalid")
			return
		}
		digest, err := crypto.ChallengeDigest("link", pwVal)
		if err != nil {
			writeFnError(w, http.StatusInternalServerError, "digest_error")
			return
		}
		expectedMsg = fmt.Sprintf("link:%s:%s:%s", auth.UserID, digest, probe.Stamp)
	} else {
		expectedMsg = fmt.Sprintf("link:%s", auth.UserID)
	}

	// Check existing account or create new one.
	tx, err := s.db.Begin(ctx)
	if err != nil {
		writeFnError(w, http.StatusInternalServerError, "db_error")
		return
	}
	defer tx.Rollback(ctx)

	var signingPubkey string
	var keyEpoch int
	var deletedAt *time.Time
	err = tx.QueryRow(ctx, `SELECT signing_pubkey, key_epoch, deleted_at FROM accounts WHERE pubkey = $1 FOR UPDATE`, probe.Pubkey).Scan(&signingPubkey, &keyEpoch, &deletedAt)
	if err != nil {
		// Check if pubkey was retired
		var retired bool
		_ = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM retired_signing_keys WHERE signing_pubkey = $1)`, probe.Pubkey).Scan(&retired)
		if retired {
			writeFnError(w, http.StatusForbidden, "phrase_replaced")
			return
		}
		// New account: signing key = account pubkey at epoch 1
		signingPubkey = probe.Pubkey
		keyEpoch = 1
		if !crypto.VerifyEd25519(signingPubkey, probe.Signature, expectedMsg) {
			writeFnError(w, http.StatusForbidden, "signature_invalid")
			return
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO accounts (pubkey, signing_pubkey, key_epoch, auth_uid)
			VALUES ($1, $2, 1, $3)
		`, probe.Pubkey, signingPubkey, auth.UserID); err != nil {
			writeFnError(w, http.StatusInternalServerError, "account_create_failed")
			return
		}
	} else {
		if deletedAt != nil {
			writeFnError(w, http.StatusForbidden, "phrase_replaced")
			return
		}
		if !crypto.VerifyEd25519(signingPubkey, probe.Signature, expectedMsg) {
			writeFnError(w, http.StatusForbidden, "signature_invalid")
			return
		}
	}

	// Update users.app_metadata.pubkey
	var appMetaRaw []byte
	var curEmail *string
	var isAnon bool
	if err := tx.QueryRow(ctx, `SELECT app_metadata, email, is_anonymous FROM users WHERE id = $1 FOR UPDATE`, auth.UserID).Scan(&appMetaRaw, &curEmail, &isAnon); err != nil {
		writeFnError(w, http.StatusUnauthorized, "invalid_session")
		return
	}
	appMeta := map[string]any{}
	if len(appMetaRaw) > 0 {
		_ = json.Unmarshal(appMetaRaw, &appMeta)
	}
	appMeta["pubkey"] = probe.Pubkey
	appMeta["signing_pubkey"] = signingPubkey
	appMeta["key_epoch"] = keyEpoch

	// Attach deterministic auth credential for returning-user password sign-in if user is anonymous & email-less.
	if isAnon && curEmail == nil && probe.AuthPassword != nil {
		derivedEmail := strings.ToLower(probe.Pubkey) + "@phrase.privacynotes.app"
		var emailTaken bool
		_ = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE email = $1 AND id <> $2)`, derivedEmail, auth.UserID).Scan(&emailTaken)
		if !emailTaken {
			pwHash, err := crypto.HashPassword(*probe.AuthPassword)
			if err == nil {
				appMeta["provider"] = "email"
				appMeta["providers"] = []string{"email"}
				newMetaBytes, _ := json.Marshal(appMeta)
				_, _ = tx.Exec(ctx, `
					UPDATE users SET email = $1, password_hash = $2, is_anonymous = FALSE, app_metadata = $3::jsonb, updated_at = now()
					WHERE id = $4
				`, derivedEmail, pwHash, string(newMetaBytes), auth.UserID)
			}
		} else {
			newMetaBytes, _ := json.Marshal(appMeta)
			_, _ = tx.Exec(ctx, `UPDATE users SET app_metadata = $1::jsonb, updated_at = now() WHERE id = $2`, string(newMetaBytes), auth.UserID)
		}
	} else {
		newMetaBytes, _ := json.Marshal(appMeta)
		_, _ = tx.Exec(ctx, `UPDATE users SET app_metadata = $1::jsonb, updated_at = now() WHERE id = $2`, string(newMetaBytes), auth.UserID)
	}

	if err := tx.Commit(ctx); err != nil {
		writeFnError(w, http.StatusInternalServerError, "commit_failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "pubkey": probe.Pubkey})
}

func (s *Server) handleFnRegisterDevice(w http.ResponseWriter, r *http.Request) {
	auth, ok := s.requireAuthForFn(w, r)
	if !ok {
		return
	}
	var body struct {
		Action            string `json:"action"`
		DeviceID          string `json:"device_id"`
		DeviceName        string `json:"device_name"`
		Platform          string `json:"platform"`
		AppVersion        string `json:"app_version"`
		Signature         string `json:"signature"`
		Stamp             string `json:"stamp"`
		Reactivate        *bool  `json:"reactivate"`
		FingerprintHashes struct {
			PlatformHash string  `json:"platform_hash"`
			GpuHash      *string `json:"gpu_hash"`
			CoresHash    string  `json:"cores_hash"`
			LanguageHash string  `json:"language_hash"`
		} `json:"fingerprint_hashes"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeFnError(w, http.StatusBadRequest, "invalid_json")
		return
	}
	now := time.Now().UTC()
	if body.Action == "stamp" {
		stamp := crypto.MakeStamp(s.cfg.StampSecret, "register-device", auth.UserID, now)
		writeJSON(w, http.StatusOK, map[string]any{"stamp": stamp})
		return
	}
	if auth.Pubkey == "" {
		writeFnError(w, http.StatusForbidden, "pubkey_not_linked")
		return
	}
	if !crypto.Hex16Re.MatchString(body.DeviceID) {
		writeFnError(w, http.StatusBadRequest, "invalid_device_id")
		return
	}
	if s.checkAccountGates(r.Context(), w, auth, false) != nil {
		return
	}

	var reactVal any
	if body.Reactivate != nil {
		reactVal = *body.Reactivate
	}
	var expectedMsg string
	if body.Stamp != "" {
		if !crypto.VerifyStamp(s.cfg.StampSecret, "register-device", auth.UserID, body.Stamp, now) {
			writeFnError(w, http.StatusBadRequest, "stamp_invalid")
			return
		}
		digest, err := crypto.ChallengeDigest("register-device", reactVal)
		if err != nil {
			writeFnError(w, http.StatusInternalServerError, "digest_error")
			return
		}
		expectedMsg = fmt.Sprintf("register-device:%s:%s:%s:%s", auth.UserID, body.DeviceID, digest, body.Stamp)
	} else {
		expectedMsg = fmt.Sprintf("register-device:%s:%s", auth.UserID, body.DeviceID)
	}

	if !crypto.VerifyEd25519(auth.SigningKey, body.Signature, expectedMsg) {
		writeFnError(w, http.StatusForbidden, "signature_invalid")
		return
	}

	ctx := r.Context()
	// Check if device row exists and whether it was revoked.
	var revokedAt *time.Time
	err := s.db.QueryRow(ctx, `SELECT revoked_at FROM devices WHERE pubkey = $1 AND device_id = $2`, auth.Pubkey, body.DeviceID).Scan(&revokedAt)
	isExistingLive := err == nil && revokedAt == nil
	if body.Reactivate != nil && !*body.Reactivate {
		if err == nil && revokedAt != nil {
			writeFnError(w, http.StatusForbidden, "device_revoked")
			return
		}
	}

	isPro := s.isProAccount(ctx, auth.Pubkey)
	// Enforce device slot limit for non-Pro accounts when registering a new/revoked device.
	if !isPro && !isExistingLive {
		devices, err := s.listLiveDevices(ctx, auth.Pubkey)
		if err == nil && len(devices) >= s.cfg.FreeDeviceLimit {
			writeFnError(w, http.StatusForbidden, "device_limit_reached", map[string]any{
				"limit":   s.cfg.FreeDeviceLimit,
				"devices": devices,
			})
			return
		}
	}

	deviceGroup := ""
	if body.Platform == "web" && body.FingerprintHashes.PlatformHash != "" {
		gpu := ""
		if body.FingerprintHashes.GpuHash != nil {
			gpu = *body.FingerprintHashes.GpuHash
		}
		sum := sha256.Sum256([]byte(body.FingerprintHashes.PlatformHash + ":" + gpu + ":" + body.FingerprintHashes.CoresHash + ":" + body.FingerprintHashes.LanguageHash))
		deviceGroup = hex.EncodeToString(sum[:16])
	}
	var dgPtr *string
	if deviceGroup != "" {
		dgPtr = &deviceGroup
	}

	if body.DeviceName == "" {
		body.DeviceName = "Device"
	}
	if body.Platform == "" {
		body.Platform = "web"
	}

	_, err = s.db.Exec(ctx, `
		INSERT INTO devices (pubkey, device_id, device_name, platform, app_version, device_group,
		                     platform_hash, gpu_hash, cores_hash, language_hash, last_seen_at, revoked_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now(), NULL)
		ON CONFLICT (pubkey, device_id) DO UPDATE SET
			device_name = EXCLUDED.device_name,
			platform = EXCLUDED.platform,
			app_version = EXCLUDED.app_version,
			device_group = COALESCE(EXCLUDED.device_group, devices.device_group),
			platform_hash = EXCLUDED.platform_hash,
			gpu_hash = EXCLUDED.gpu_hash,
			cores_hash = EXCLUDED.cores_hash,
			language_hash = EXCLUDED.language_hash,
			last_seen_at = now(),
			revoked_at = NULL
	`, auth.Pubkey, body.DeviceID, body.DeviceName, body.Platform, body.AppVersion, dgPtr,
		body.FingerprintHashes.PlatformHash, body.FingerprintHashes.GpuHash, body.FingerprintHashes.CoresHash, body.FingerprintHashes.LanguageHash)
	if err != nil {
		writeFnError(w, http.StatusInternalServerError, "insert_failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "is_pro": isPro})
}

func (s *Server) listLiveDevices(ctx context.Context, pubkey string) ([]map[string]any, error) {
	rows, err := s.db.Query(ctx, `
		SELECT device_id, device_name, platform, created_at, last_seen_at, revoked_at, device_group, app_version
		FROM devices WHERE pubkey = $1 AND revoked_at IS NULL
		ORDER BY last_seen_at DESC
	`, pubkey)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, name, plat string
		var createdAt, lastSeen time.Time
		var revokedAt *time.Time
		var dg, ver *string
		if err := rows.Scan(&id, &name, &plat, &createdAt, &lastSeen, &revokedAt, &dg, &ver); err != nil {
			continue
		}
		out = append(out, map[string]any{
			"device_id":    id,
			"device_name":  name,
			"platform":     plat,
			"created_at":   createdAt.Format(time.RFC3339Nano),
			"last_seen_at": lastSeen.Format(time.RFC3339Nano),
			"revoked_at":   revokedAt,
			"device_group": dg,
			"app_version":  ver,
		})
	}
	return out, nil
}

func (s *Server) consumeActionNonce(ctx context.Context, auth AuthInfo, nonceID, purpose, expectedDigest string) bool {
	var consumedAt *time.Time
	var exp time.Time
	var storedDigest string
	err := s.db.QueryRow(ctx, `
		SELECT body_digest, consumed_at, expires_at FROM action_nonces
		WHERE id = $1 AND auth_uid = $2 AND session_id = $3 AND account = $4 AND purpose = $5
	`, nonceID, auth.UserID, auth.SessionID, auth.Pubkey, purpose).Scan(&storedDigest, &consumedAt, &exp)
	if err != nil || consumedAt != nil || exp.Before(time.Now().UTC()) || storedDigest != expectedDigest {
		return false
	}
	tag, err := s.db.Exec(ctx, `UPDATE action_nonces SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL`, nonceID)
	return err == nil && tag.RowsAffected() == 1
}

func (s *Server) handleFnRevokeDevice(w http.ResponseWriter, r *http.Request) {
	auth, ok := s.requireAuthForFn(w, r)
	if !ok {
		return
	}
	if auth.Pubkey == "" {
		writeFnError(w, http.StatusForbidden, "pubkey_not_linked")
		return
	}
	var body struct {
		Action         string `json:"action"`
		BodyDigest     string `json:"bodyDigest"`
		NonceID        string `json:"nonceId"`
		Signature      string `json:"signature"`
		TargetDeviceID string `json:"target_device_id"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeFnError(w, http.StatusBadRequest, "invalid_json")
		return
	}
	ctx := r.Context()
	if body.Action == "nonce" {
		if !crypto.Hex32Re.MatchString(body.BodyDigest) {
			writeFnError(w, http.StatusBadRequest, "invalid_digest")
			return
		}
		nonceID := uuid.NewString()
		_, err := s.db.Exec(ctx, `
			INSERT INTO action_nonces (id, auth_uid, session_id, account, purpose, body_digest, expires_at)
			VALUES ($1, $2, $3, $4, 'device-revoke', $5, $6)
		`, nonceID, auth.UserID, auth.SessionID, auth.Pubkey, body.BodyDigest, time.Now().UTC().Add(2*time.Minute))
		if err != nil {
			writeFnError(w, http.StatusInternalServerError, "service_unavailable")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"nonceId": nonceID})
		return
	}

	if !crypto.Hex16Re.MatchString(body.TargetDeviceID) {
		writeFnError(w, http.StatusBadRequest, "invalid_device_id")
		return
	}
	digest, _ := crypto.AccountActionDigest("device-revoke", &body.TargetDeviceID)
	if !s.consumeActionNonce(ctx, auth, body.NonceID, "device-revoke", digest) {
		writeFnError(w, http.StatusForbidden, "nonce_invalid")
		return
	}
	msg := fmt.Sprintf("device-revoke:%s:%s:%s:%s:%s", body.NonceID, auth.UserID, auth.SessionID, auth.Pubkey, digest)
	if !crypto.VerifyEd25519(auth.SigningKey, body.Signature, msg) {
		writeFnError(w, http.StatusForbidden, "signature_invalid")
		return
	}
	_, err := s.db.Exec(ctx, `
		UPDATE devices SET revoked_at = now() WHERE pubkey = $1 AND device_id = $2 AND revoked_at IS NULL
	`, auth.Pubkey, body.TargetDeviceID)
	if err != nil {
		writeFnError(w, http.StatusInternalServerError, "revoke_failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleFnDeleteAccount(w http.ResponseWriter, r *http.Request) {
	auth, ok := s.requireAuthForFn(w, r)
	if !ok {
		return
	}
	if auth.Pubkey == "" {
		writeFnError(w, http.StatusForbidden, "pubkey_not_linked")
		return
	}
	var body struct {
		Action     string `json:"action"`
		BodyDigest string `json:"bodyDigest"`
		NonceID    string `json:"nonceId"`
		Signature  string `json:"signature"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeFnError(w, http.StatusBadRequest, "invalid_json")
		return
	}
	ctx := r.Context()
	if body.Action == "nonce" {
		if !crypto.Hex32Re.MatchString(body.BodyDigest) {
			writeFnError(w, http.StatusBadRequest, "invalid_digest")
			return
		}
		nonceID := uuid.NewString()
		_, err := s.db.Exec(ctx, `
			INSERT INTO action_nonces (id, auth_uid, session_id, account, purpose, body_digest, expires_at)
			VALUES ($1, $2, $3, $4, 'account-delete', $5, $6)
		`, nonceID, auth.UserID, auth.SessionID, auth.Pubkey, body.BodyDigest, time.Now().UTC().Add(2*time.Minute))
		if err != nil {
			writeFnError(w, http.StatusInternalServerError, "service_unavailable")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"nonceId": nonceID})
		return
	}

	digest, _ := crypto.AccountActionDigest("account-delete", nil)
	if !s.consumeActionNonce(ctx, auth, body.NonceID, "account-delete", digest) {
		writeFnError(w, http.StatusForbidden, "nonce_invalid")
		return
	}
	msg := fmt.Sprintf("account-delete:%s:%s:%s:%s:%s", body.NonceID, auth.UserID, auth.SessionID, auth.Pubkey, digest)
	if !crypto.VerifyEd25519(auth.SigningKey, body.Signature, msg) {
		writeFnError(w, http.StatusForbidden, "signature_invalid")
		return
	}

	// Collect storage objects to remove from disk/S3 after DB transaction commits.
	rows, _ := s.db.Query(ctx, `SELECT storage_key FROM storage_objects WHERE user_pubkey = $1`, auth.Pubkey)
	var keys []string
	if rows != nil {
		for rows.Next() {
			var k string
			if rows.Scan(&k) == nil {
				keys = append(keys, k)
			}
		}
		rows.Close()
	}

	tx, err := s.db.Begin(ctx)
	if err != nil {
		writeFnError(w, http.StatusInternalServerError, "delete_failed")
		return
	}
	defer tx.Rollback(ctx)
	pk := auth.Pubkey
	_, _ = tx.Exec(ctx, `DELETE FROM note_versions WHERE user_pubkey = $1`, pk)
	_, _ = tx.Exec(ctx, `DELETE FROM notes WHERE user_pubkey = $1`, pk)
	_, _ = tx.Exec(ctx, `DELETE FROM user_settings WHERE user_pubkey = $1`, pk)
	_, _ = tx.Exec(ctx, `DELETE FROM devices WHERE pubkey = $1`, pk)
	_, _ = tx.Exec(ctx, `DELETE FROM pubkey_quotas WHERE user_pubkey = $1`, pk)
	_, _ = tx.Exec(ctx, `DELETE FROM pending_blob_gc WHERE user_pubkey = $1`, pk)
	_, _ = tx.Exec(ctx, `DELETE FROM storage_objects WHERE user_pubkey = $1`, pk)
	_, _ = tx.Exec(ctx, `DELETE FROM extension_inbox WHERE user_pubkey = $1`, pk)
	_, _ = tx.Exec(ctx, `DELETE FROM extension_logins WHERE user_pubkey = $1`, pk)
	_, _ = tx.Exec(ctx, `DELETE FROM extension_tokens WHERE user_pubkey = $1`, pk)
	_, _ = tx.Exec(ctx, `DELETE FROM extension_accounts WHERE user_pubkey = $1`, pk)
	_, _ = tx.Exec(ctx, `DELETE FROM passkey_slots WHERE user_pubkey = $1`, pk)
	_, _ = tx.Exec(ctx, `UPDATE accounts SET deleted_at = now(), custodial = FALSE, custodial_phrase_enc = NULL WHERE pubkey = $1`, pk)
	_, _ = tx.Exec(ctx, `DELETE FROM users WHERE id = $1`, auth.UserID)
	if err := tx.Commit(ctx); err != nil {
		writeFnError(w, http.StatusInternalServerError, "delete_failed")
		return
	}
	for _, k := range keys {
		_ = s.blobs.Delete(ctx, k)
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleFnRotatePhrase(w http.ResponseWriter, r *http.Request) {
	auth, ok := s.requireAuthForFn(w, r)
	if !ok {
		return
	}
	var body struct {
		Action                string   `json:"action"`
		BodyDigest            string   `json:"bodyDigest"`
		NonceID               string   `json:"nonceId"`
		Epoch                 int      `json:"epoch"`
		NewSigningPubkey      string   `json:"newSigningPubkey"`
		KeyRing               string   `json:"keyRing"`
		AuthPassword          string   `json:"authPassword"`
		SettingsCiphertext    string   `json:"settingsCiphertext"`
		SettingsNonce         string   `json:"settingsNonce"`
		ObservedSettingsNonce *string  `json:"observedSettingsNonce"`
		KeepConnections       []string `json:"keepConnections"`
		KeepFactors           []string `json:"keepFactors"`
		Phrase                *string  `json:"phrase"`
		ReplaceSettings       bool     `json:"replaceSettings"`
		CurrentSignature      string   `json:"currentSignature"`
		NewSignature          string   `json:"newSignature"`
		Signature             string   `json:"signature"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeFnError(w, http.StatusBadRequest, "invalid_json")
		return
	}
	if body.Action == "allowed" {
		writeJSON(w, http.StatusOK, map[string]any{"allowed": true})
		return
	}
	if auth.Pubkey == "" {
		writeFnError(w, http.StatusForbidden, "pubkey_not_linked")
		return
	}
	if s.checkAccountGates(r.Context(), w, auth, true) != nil {
		return
	}
	ctx := r.Context()
	if body.Action == "nonce" {
		if !crypto.Hex32Re.MatchString(body.BodyDigest) {
			writeFnError(w, http.StatusBadRequest, "invalid_digest")
			return
		}
		nonceID := uuid.NewString()
		_, err := s.db.Exec(ctx, `
			INSERT INTO action_nonces (id, auth_uid, session_id, account, purpose, body_digest, expires_at)
			VALUES ($1, $2, $3, $4, 'rotate-phrase', $5, $6)
		`, nonceID, auth.UserID, auth.SessionID, auth.Pubkey, body.BodyDigest, time.Now().UTC().Add(2*time.Minute))
		if err != nil {
			writeFnError(w, http.StatusInternalServerError, "service_unavailable")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"nonceId": nonceID})
		return
	}

	if body.Action != "rotate" {
		writeFnError(w, http.StatusBadRequest, "invalid_action")
		return
	}
	if !crypto.Hex32Re.MatchString(body.NewSigningPubkey) || !crypto.Hex32Re.MatchString(body.AuthPassword) {
		writeFnError(w, http.StatusBadRequest, "invalid_payload")
		return
	}

	sort.Strings(body.KeepConnections)
	sort.Strings(body.KeepFactors)
	digestArr := []any{
		"rotate-phrase-v2",
		body.Epoch,
		body.NewSigningPubkey,
		body.KeyRing,
		body.AuthPassword,
		body.SettingsCiphertext,
		body.SettingsNonce,
		body.ObservedSettingsNonce,
		body.KeepConnections,
		body.KeepFactors,
		body.Phrase,
		body.ReplaceSettings,
	}
	digestBytes, _ := json.Marshal(digestArr)
	sum := sha256.Sum256(digestBytes)
	digestHex := hex.EncodeToString(sum[:])

	if !s.consumeActionNonce(ctx, auth, body.NonceID, "rotate-phrase", digestHex) {
		writeFnError(w, http.StatusForbidden, "nonce_invalid")
		return
	}

	msg := fmt.Sprintf("rotate-phrase:%s:%s:%s:%s:%d:%s:%s",
		body.NonceID, auth.UserID, auth.SessionID, auth.Pubkey, body.Epoch, body.NewSigningPubkey, digestHex)
	curSig := body.CurrentSignature
	if curSig == "" {
		curSig = body.Signature
	}
	if !crypto.VerifyEd25519(auth.SigningKey, curSig, msg) || !crypto.VerifyEd25519(body.NewSigningPubkey, body.NewSignature, msg) {
		writeFnError(w, http.StatusForbidden, "signature_invalid")
		return
	}

	tx, err := s.db.Begin(ctx)
	if err != nil {
		writeFnError(w, http.StatusInternalServerError, "rotate_failed")
		return
	}
	defer tx.Rollback(ctx)

	var curEpoch int
	var curSigning string
	if err := tx.QueryRow(ctx, `SELECT key_epoch, signing_pubkey FROM accounts WHERE pubkey = $1 FOR UPDATE`, auth.Pubkey).Scan(&curEpoch, &curSigning); err != nil || curEpoch != body.Epoch {
		writeFnError(w, http.StatusConflict, "phrase_change_conflict")
		return
	}
	nextEpoch := curEpoch + 1

	// Conditional settings update unless replaceSettings
	if !body.ReplaceSettings && body.ObservedSettingsNonce != nil {
		var curNonce string
		err := tx.QueryRow(ctx, `SELECT nonce FROM user_settings WHERE user_pubkey = $1`, auth.Pubkey).Scan(&curNonce)
		if err == nil && curNonce != *body.ObservedSettingsNonce {
			writeFnError(w, http.StatusConflict, "phrase_change_settings_moved")
			return
		}
	}

	_, _ = tx.Exec(ctx, `INSERT INTO retired_signing_keys (signing_pubkey, account_pubkey) VALUES ($1, $2) ON CONFLICT DO NOTHING`, curSigning, auth.Pubkey)
	_, err = tx.Exec(ctx, `
		UPDATE accounts SET signing_pubkey = $1, key_epoch = $2, key_ring = $3, rotated_at = now()
		WHERE pubkey = $4
	`, body.NewSigningPubkey, nextEpoch, body.KeyRing, auth.Pubkey)
	if err != nil {
		writeFnError(w, http.StatusConflict, "signing_pubkey_taken")
		return
	}

	_, _ = tx.Exec(ctx, `
		INSERT INTO user_settings (user_pubkey, ciphertext, nonce, key_epoch, updated_at)
		VALUES ($1, $2, $3, $4, now())
		ON CONFLICT (user_pubkey) DO UPDATE SET
			ciphertext = EXCLUDED.ciphertext,
			nonce = EXCLUDED.nonce,
			key_epoch = EXCLUDED.key_epoch,
			updated_at = now()
	`, auth.Pubkey, body.SettingsCiphertext, body.SettingsNonce, nextEpoch)

	pwHash, err := crypto.HashPassword(body.AuthPassword)
	if err != nil {
		writeFnError(w, http.StatusInternalServerError, "hash_failed")
		return
	}
	var appMetaRaw []byte
	_ = tx.QueryRow(ctx, `SELECT app_metadata FROM users WHERE id = $1`, auth.UserID).Scan(&appMetaRaw)
	appMeta := map[string]any{}
	_ = json.Unmarshal(appMetaRaw, &appMeta)
	appMeta["signing_pubkey"] = body.NewSigningPubkey
	appMeta["key_epoch"] = nextEpoch
	metaBytes, _ := json.Marshal(appMeta)
	_, _ = tx.Exec(ctx, `UPDATE users SET password_hash = $1, app_metadata = $2::jsonb, updated_at = now() WHERE id = $3`, pwHash, string(metaBytes), auth.UserID)

	// Disconnect extensions/CLI & retire passkeys on rotation.
	_, _ = tx.Exec(ctx, `DELETE FROM extension_tokens WHERE user_pubkey = $1`, auth.Pubkey)
	_, _ = tx.Exec(ctx, `DELETE FROM passkey_slots WHERE user_pubkey = $1`, auth.Pubkey)
	// Revoke all other sessions for this user.
	_, _ = tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1 AND id <> $2`, auth.UserID, auth.SessionID)
	_, _ = tx.Exec(ctx, `UPDATE sessions SET key_epoch = $1, bound_account = $2 WHERE id = $3`, nextEpoch, auth.Pubkey, auth.SessionID)

	if err := tx.Commit(ctx); err != nil {
		writeFnError(w, http.StatusInternalServerError, "commit_failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "epoch": nextEpoch})
}

func (s *Server) handleFnBurnCreate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID            string `json:"id"`
		Ciphertext    string `json:"ciphertext"`
		LifetimeHours int    `json:"lifetime_hours"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeFnError(w, http.StatusBadRequest, "invalid_json")
		return
	}
	if _, err := uuid.Parse(body.ID); err != nil || body.Ciphertext == "" || len(body.Ciphertext) > 128*1024 {
		writeFnError(w, http.StatusBadRequest, "invalid_payload")
		return
	}
	hours := body.LifetimeHours
	if hours <= 0 || hours > 168 {
		hours = 24
	}
	_, err := s.db.Exec(r.Context(), `
		INSERT INTO burn_notes (id, ciphertext, expires_at)
		VALUES ($1, $2, $3)
	`, body.ID, body.Ciphertext, time.Now().UTC().Add(time.Duration(hours)*time.Hour))
	if err != nil {
		writeFnError(w, http.StatusConflict, "id_taken")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleFnStoreCustodialPhrase(w http.ResponseWriter, r *http.Request) {
	auth, ok := s.requireAuthForFn(w, r)
	if !ok {
		return
	}
	if s.checkAccountGates(r.Context(), w, auth, true) != nil {
		return
	}
	var body struct {
		Action     string `json:"action"`
		BodyDigest string `json:"bodyDigest"`
		NonceID    string `json:"nonceId"`
		Phrase     string `json:"phrase"`
		Signature  string `json:"signature"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeFnError(w, http.StatusBadRequest, "invalid_json")
		return
	}
	ctx := r.Context()
	if body.Action == "nonce" {
		nonceID := uuid.NewString()
		_, _ = s.db.Exec(ctx, `
			INSERT INTO action_nonces (id, auth_uid, session_id, account, purpose, body_digest, expires_at)
			VALUES ($1, $2, $3, $4, 'custody-store', $5, $6)
		`, nonceID, auth.UserID, auth.SessionID, auth.Pubkey, body.BodyDigest, time.Now().UTC().Add(2*time.Minute))
		writeJSON(w, http.StatusOK, map[string]any{"nonceId": nonceID})
		return
	}
	if s.cfg.CustodialKeyHex == "" {
		writeFnError(w, http.StatusNotImplemented, "custodial_disabled")
		return
	}
	digest, _ := crypto.CustodyBodyDigest("custody-store", &body.Phrase)
	if !s.consumeActionNonce(ctx, auth, body.NonceID, "custody-store", digest) {
		writeFnError(w, http.StatusForbidden, "nonce_invalid")
		return
	}
	msg := fmt.Sprintf("custody-store:%s:%s:%s:%s:%s", body.NonceID, auth.UserID, auth.SessionID, auth.Pubkey, digest)
	if !crypto.VerifyEd25519(auth.SigningKey, body.Signature, msg) {
		writeFnError(w, http.StatusForbidden, "signature_invalid")
		return
	}
	var already bool
	_ = s.db.QueryRow(ctx, `SELECT custodial FROM accounts WHERE pubkey = $1`, auth.Pubkey).Scan(&already)
	if already {
		writeFnError(w, http.StatusConflict, "already_stored")
		return
	}
	sealed, err := crypto.SealCustodialPhrase(s.cfg.CustodialKeyHex, auth.Pubkey, body.Phrase)
	if err != nil {
		writeFnError(w, http.StatusInternalServerError, "seal_failed")
		return
	}
	_, _ = s.db.Exec(ctx, `UPDATE accounts SET custodial = TRUE, custodial_phrase_enc = $1 WHERE pubkey = $2`, sealed, auth.Pubkey)
	_, _ = s.db.Exec(ctx, `UPDATE users SET app_metadata = jsonb_set(app_metadata, '{custodial}', 'true'::jsonb) WHERE id = $1`, auth.UserID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleFnDeleteCustodialPhrase(w http.ResponseWriter, r *http.Request) {
	auth, ok := s.requireAuthForFn(w, r)
	if !ok {
		return
	}
	if s.checkAccountGates(r.Context(), w, auth, true) != nil {
		return
	}
	var body struct {
		Action     string `json:"action"`
		BodyDigest string `json:"bodyDigest"`
		NonceID    string `json:"nonceId"`
		Signature  string `json:"signature"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeFnError(w, http.StatusBadRequest, "invalid_json")
		return
	}
	ctx := r.Context()
	if body.Action == "nonce" {
		nonceID := uuid.NewString()
		_, _ = s.db.Exec(ctx, `
			INSERT INTO action_nonces (id, auth_uid, session_id, account, purpose, body_digest, expires_at)
			VALUES ($1, $2, $3, $4, 'custody-delete', $5, $6)
		`, nonceID, auth.UserID, auth.SessionID, auth.Pubkey, body.BodyDigest, time.Now().UTC().Add(2*time.Minute))
		writeJSON(w, http.StatusOK, map[string]any{"nonceId": nonceID})
		return
	}
	digest, _ := crypto.CustodyBodyDigest("custody-delete", nil)
	if !s.consumeActionNonce(ctx, auth, body.NonceID, "custody-delete", digest) {
		writeFnError(w, http.StatusForbidden, "nonce_invalid")
		return
	}
	msg := fmt.Sprintf("custody-delete:%s:%s:%s:%s:%s", body.NonceID, auth.UserID, auth.SessionID, auth.Pubkey, digest)
	if !crypto.VerifyEd25519(auth.SigningKey, body.Signature, msg) {
		writeFnError(w, http.StatusForbidden, "signature_invalid")
		return
	}
	var wasCustodial bool
	_ = s.db.QueryRow(ctx, `SELECT custodial FROM accounts WHERE pubkey = $1`, auth.Pubkey).Scan(&wasCustodial)
	_, _ = s.db.Exec(ctx, `UPDATE accounts SET custodial = FALSE, custodial_phrase_enc = NULL WHERE pubkey = $1`, auth.Pubkey)
	_, _ = s.db.Exec(ctx, `UPDATE users SET app_metadata = jsonb_set(app_metadata, '{custodial}', 'false'::jsonb) WHERE id = $1`, auth.UserID)
	writeJSON(w, http.StatusOK, map[string]any{"wasCustodial": wasCustodial, "flagCleared": true})
}

func (s *Server) handleFnGetCustodialPhrase(w http.ResponseWriter, r *http.Request) {
	auth, ok := s.requireAuthForFn(w, r)
	if !ok {
		return
	}
	if auth.Pubkey == "" {
		writeJSON(w, http.StatusOK, map[string]any{"custodial": false})
		return
	}
	var custodial bool
	var enc *string
	_ = s.db.QueryRow(r.Context(), `SELECT custodial, custodial_phrase_enc FROM accounts WHERE pubkey = $1`, auth.Pubkey).Scan(&custodial, &enc)
	if !custodial || enc == nil || s.cfg.CustodialKeyHex == "" {
		writeJSON(w, http.StatusOK, map[string]any{"custodial": false})
		return
	}
	phrase, err := crypto.OpenCustodialPhrase(s.cfg.CustodialKeyHex, auth.Pubkey, *enc)
	if err != nil {
		writeFnError(w, http.StatusInternalServerError, "decrypt_failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"custodial": true, "phrase": phrase})
}

func (s *Server) handleFnCustodialReleaseDecide(w http.ResponseWriter, r *http.Request) {
	_, ok := s.requireAuthForFn(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleFnAccountLogins(w http.ResponseWriter, r *http.Request) {
	auth := authFrom(r)
	var body struct {
		Action    string         `json:"action"`
		Operation string         `json:"operation"`
		Payload   map[string]any `json:"payload"`
		NonceID   string         `json:"nonceId"`
		Signature string         `json:"signature"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeFnError(w, http.StatusBadRequest, "invalid_json")
		return
	}
	if body.Action == "oauth" {
		writeJSON(w, http.StatusOK, map[string]any{"managed": false})
		return
	}
	if !auth.Authenticated() {
		writeFnError(w, http.StatusUnauthorized, "invalid_session")
		return
	}
	ctx := r.Context()
	switch body.Action {
	case "nonce":
		rawPayload, _ := json.Marshal(body.Payload)
		sum := sha256.Sum256(rawPayload)
		digest := hex.EncodeToString(sum[:])
		nonceID := uuid.NewString()
		exp := time.Now().UTC().Add(5 * time.Minute)
		_, _ = s.db.Exec(ctx, `
			INSERT INTO action_nonces (id, auth_uid, session_id, account, purpose, body_digest, expires_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7)
		`, nonceID, auth.UserID, auth.SessionID, auth.Pubkey, "account-logins:"+body.Operation, digest, exp)
		challenge := fmt.Sprintf("account-logins:%s:%s:%s:%s:%s:%s", nonceID, auth.UserID, auth.SessionID, auth.Pubkey, body.Operation, digest)
		writeJSON(w, http.StatusOK, map[string]any{
			"id":        nonceID,
			"challenge": challenge,
			"expiresAt": exp.Format(time.RFC3339Nano),
		})
	case "enroll-mfa", "unenroll-mfa", "activate":
		rawPayload, _ := json.Marshal(body.Payload)
		sum := sha256.Sum256(rawPayload)
		digest := hex.EncodeToString(sum[:])
		if !s.consumeActionNonce(ctx, auth, body.NonceID, "account-logins:"+body.Action, digest) {
			writeFnError(w, http.StatusForbidden, "nonce_invalid")
			return
		}
		msg := fmt.Sprintf("account-logins:%s:%s:%s:%s:%s:%s", body.NonceID, auth.UserID, auth.SessionID, auth.Pubkey, body.Action, digest)
		if !crypto.VerifyEd25519(auth.SigningKey, body.Signature, msg) {
			writeFnError(w, http.StatusForbidden, "signature_invalid")
			return
		}
		if body.Action == "activate" {
			status, _ := s.getAccountLoginStatus(ctx, auth)
			writeJSON(w, http.StatusOK, status)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"authorized": true,
			"expires_at": time.Now().UTC().Add(10 * time.Minute).Format(time.RFC3339Nano),
		})
	default:
		writeFnError(w, http.StatusBadRequest, "unsupported_action")
	}
}

func (s *Server) handleFnExtensionPair(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Action     string            `json:"action"`
		SecretHash string            `json:"secretHash"`
		TokenID    string            `json:"tokenId"`
		Clips      bool              `json:"clips"`
		Logins     bool              `json:"logins"`
		Ksrv       string            `json:"ksrv"`
		KsrvMap    map[string]string `json:"-"`
		KeyTag     *string           `json:"keyTag"`
		Client     string            `json:"client"`
		Kem        any               `json:"kem"`
		Secret     string            `json:"secret"`
		TokenHash  string            `json:"tokenHash"`
		Label      string            `json:"label"`
		Version    string            `json:"version"`
		OldTag     string            `json:"oldTag"`
		NewTag     *string           `json:"newTag"`
		Tag        string            `json:"tag"`
		HalfID     string            `json:"halfId"`
		Token      string            `json:"token"`
	}
	raw, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	_ = json.Unmarshal(raw, &body)
	ctx := r.Context()

	switch body.Action {
	case "create":
		auth, ok := s.requireAuthForFn(w, r)
		if !ok {
			return
		}
		client := body.Client
		if client == "" {
			client = "browser"
		}
		var kemStr *string
		if ks, ok := body.Kem.(string); ok && ks != "" {
			kemStr = &ks
		}
		_, err := s.db.Exec(ctx, `
			INSERT INTO extension_pairing_codes (secret_hash, token_id, user_pubkey, clips, logins, ksrv, key_tag, client, kem_public, expires_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		`, body.SecretHash, body.TokenID, auth.Pubkey, body.Clips, body.Logins, body.Ksrv, body.KeyTag, client, kemStr, time.Now().UTC().Add(10*time.Minute))
		if err != nil {
			writeFnError(w, http.StatusInternalServerError, "create_failed")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})

	case "redeem":
		if !crypto.Hex32Re.MatchString(body.Secret) || !crypto.Hex32Re.MatchString(body.TokenHash) {
			writeFnError(w, http.StatusBadRequest, "invalid_code")
			return
		}
		secretHash := crypto.HashToken(body.Secret)
		var tokenID, pubkey, client string
		var clips, logins bool
		var ksrv, keyTag, kemPublic *string
		var redeemedAt *time.Time
		var exp time.Time
		err := s.db.QueryRow(ctx, `
			SELECT token_id, user_pubkey, clips, logins, ksrv, key_tag, client, kem_public, redeemed_at, expires_at
			FROM extension_pairing_codes WHERE secret_hash = $1
		`, secretHash).Scan(&tokenID, &pubkey, &clips, &logins, &ksrv, &keyTag, &client, &kemPublic, &redeemedAt, &exp)
		if err != nil || exp.Before(time.Now().UTC()) {
			writeFnError(w, http.StatusBadRequest, "invalid_code")
			return
		}
		if body.Client != "" && body.Client != client {
			writeFnError(w, http.StatusBadRequest, "wrong_client")
			return
		}
		if redeemedAt == nil {
			var count int
			_ = s.db.QueryRow(ctx, `SELECT count(*) FROM extension_tokens WHERE user_pubkey = $1`, pubkey).Scan(&count)
			if count >= 5 {
				writeFnError(w, http.StatusForbidden, "too_many_extensions")
				return
			}
			_, _ = s.db.Exec(ctx, `UPDATE extension_pairing_codes SET redeemed_at = now() WHERE secret_hash = $1`, secretHash)
			_, _ = s.db.Exec(ctx, `
				INSERT INTO extension_tokens (id, user_pubkey, token_hash, client, label, version, clips, logins, key_tag, kem_public)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
			`, tokenID, pubkey, body.TokenHash, client, body.Label, body.Version, clips, logins, keyTag, kemPublic)
			if keyTag != nil && ksrv != nil {
				_, _ = s.db.Exec(ctx, `
					INSERT INTO extension_accounts (user_pubkey, key_tag, ksrv_map)
					VALUES ($1, $2, jsonb_build_object($3::text, $4::text))
					ON CONFLICT (user_pubkey) DO UPDATE SET
						key_tag = EXCLUDED.key_tag,
						ksrv_map = extension_accounts.ksrv_map || EXCLUDED.ksrv_map,
						updated_at = now()
				`, pubkey, *keyTag, tokenID, *ksrv)
			}
		}
		resp := map[string]any{"account": pubkey, "id": tokenID}
		if kemPublic != nil {
			resp["kem"] = *kemPublic
		}
		writeJSON(w, http.StatusOK, resp)

	case "rekey":
		auth, ok := s.requireAuthForFn(w, r)
		if !ok {
			return
		}
		var parsed struct {
			Ksrv map[string]string `json:"ksrv"`
		}
		_ = json.Unmarshal(raw, &parsed)
		ksrvJSON, _ := json.Marshal(parsed.Ksrv)
		_, _ = s.db.Exec(ctx, `
			INSERT INTO extension_accounts (user_pubkey, key_tag, ksrv_map, updated_at)
			VALUES ($1, $2, $3::jsonb, now())
			ON CONFLICT (user_pubkey) DO UPDATE SET key_tag = EXCLUDED.key_tag, ksrv_map = EXCLUDED.ksrv_map, updated_at = now()
		`, auth.Pubkey, body.NewTag, string(ksrvJSON))
		_, _ = s.db.Exec(ctx, `UPDATE extension_tokens SET key_tag = $1 WHERE user_pubkey = $2`, body.NewTag, auth.Pubkey)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})

	case "rehalf":
		auth, ok := s.requireAuthForFn(w, r)
		if !ok {
			return
		}
		_, _ = s.db.Exec(ctx, `
			UPDATE extension_accounts SET ksrv_map = jsonb_set(ksrv_map, ARRAY[$1::text], to_jsonb($2::text)), updated_at = now()
			WHERE user_pubkey = $3
		`, body.TokenID, body.Ksrv, auth.Pubkey)
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})

	case "forget":
		if body.Token == "" {
			writeFnError(w, http.StatusBadRequest, "not_connected")
			return
		}
		th := crypto.HashToken(body.Token)
		tag, _ := s.db.Exec(ctx, `DELETE FROM extension_tokens WHERE token_hash = $1`, th)
		writeJSON(w, http.StatusOK, map[string]any{"ok": tag.RowsAffected() > 0})

	default:
		writeFnError(w, http.StatusBadRequest, "invalid_action")
	}
}

func (s *Server) handleFnClipInbox(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Token   string `json:"token"`
		ID      string `json:"id"`
		Kind    string `json:"kind"`
		Payload string `json:"payload"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeFnError(w, http.StatusBadRequest, "invalid_json")
		return
	}
	if !crypto.Hex32Re.MatchString(body.Token) || body.Payload == "" {
		writeFnError(w, http.StatusUnauthorized, "not_connected")
		return
	}
	th := crypto.HashToken(body.Token)
	var tokenID, pubkey, client string
	err := s.db.QueryRow(r.Context(), `
		SELECT id, user_pubkey, client FROM extension_tokens WHERE token_hash = $1
	`, th).Scan(&tokenID, &pubkey, &client)
	if err != nil {
		writeFnError(w, http.StatusUnauthorized, "not_connected")
		return
	}
	if body.ID == "" {
		body.ID = uuid.NewString()
	}
	if body.Kind == "" {
		body.Kind = "note"
	}
	var count int
	_ = s.db.QueryRow(r.Context(), `SELECT count(*) FROM extension_inbox WHERE user_pubkey = $1`, pubkey).Scan(&count)
	if count >= 500 {
		writeFnError(w, http.StatusTooManyRequests, "inbox_full")
		return
	}
	_, err = s.db.Exec(r.Context(), `
		INSERT INTO extension_inbox (id, user_pubkey, kind, payload, client, token_id)
		VALUES ($1, $2, $3, $4, $5, $6)
	`, body.ID, pubkey, body.Kind, body.Payload, client, tokenID)
	if err != nil {
		writeFnError(w, http.StatusInternalServerError, "insert_failed")
		return
	}
	_, _ = s.db.Exec(r.Context(), `UPDATE extension_tokens SET last_used_at = now(), last_clip_at = now() WHERE id = $1`, tokenID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleFnExtensionLogins(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Token string `json:"token"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeFnError(w, http.StatusBadRequest, "invalid_json")
		return
	}
	th := crypto.HashToken(body.Token)
	var tokenID, pubkey string
	var logins bool
	var keyTag *string
	err := s.db.QueryRow(r.Context(), `
		SELECT id, user_pubkey, logins, key_tag FROM extension_tokens WHERE token_hash = $1
	`, th).Scan(&tokenID, &pubkey, &logins, &keyTag)
	if err != nil {
		writeFnError(w, http.StatusUnauthorized, "not_connected")
		return
	}
	if !logins {
		writeFnError(w, http.StatusForbidden, "logins_disabled")
		return
	}
	var ksrvMapRaw []byte
	var acctTag *string
	_ = s.db.QueryRow(r.Context(), `SELECT key_tag, ksrv_map FROM extension_accounts WHERE user_pubkey = $1`, pubkey).Scan(&acctTag, &ksrvMapRaw)
	ksrvMap := map[string]string{}
	_ = json.Unmarshal(ksrvMapRaw, &ksrvMap)
	rows, _ := s.db.Query(r.Context(), `SELECT id, key_tag, ciphertext, nonce, deleted FROM extension_logins WHERE user_pubkey = $1`, pubkey)
	items := []map[string]any{}
	if rows != nil {
		for rows.Next() {
			var id, tag, ct, nonce string
			var deleted bool
			if rows.Scan(&id, &tag, &ct, &nonce, &deleted) == nil {
				items = append(items, map[string]any{"id": id, "key_tag": tag, "ciphertext": ct, "nonce": nonce, "deleted": deleted})
			}
		}
		rows.Close()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"key_tag": acctTag,
		"ksrv":    ksrvMap[tokenID],
		"pro":     s.isProAccount(r.Context(), pubkey),
		"rows":    items,
	})
}

func (s *Server) handleFnPasskeySlot(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Action          string `json:"action"`
		CredentialID    string `json:"credentialId"`
		PublicKey       string `json:"publicKey"`
		Alg             int    `json:"alg"`
		Ciphertext      string `json:"ciphertext"`
		Nonce           string `json:"nonce"`
		LabelCiphertext string `json:"labelCiphertext"`
		LabelNonce      string `json:"labelNonce"`
		WrapKind        string `json:"wrapKind"`
		KdfSalt         string `json:"kdfSalt"`
		NonceID         string `json:"nonceId"`
		BodyDigest      string `json:"bodyDigest"`
		Signature       string `json:"signature"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeFnError(w, http.StatusBadRequest, "invalid_json")
		return
	}
	ctx := r.Context()
	switch body.Action {
	case "challenge":
		ch := crypto.RandomTokenHex(24)
		_, _ = s.db.Exec(ctx, `INSERT INTO passkey_challenges (challenge, expires_at) VALUES ($1, $2)`, ch, time.Now().UTC().Add(2*time.Minute))
		writeJSON(w, http.StatusOK, map[string]any{"challenge": ch})
		return
	case "release":
		var ct, nonce, wrapKind string
		var kdfSalt *string
		err := s.db.QueryRow(ctx, `
			SELECT ciphertext, nonce, wrap_kind, kdf_salt FROM passkey_slots WHERE credential_id = $1
		`, body.CredentialID).Scan(&ct, &nonce, &wrapKind, &kdfSalt)
		if err != nil {
			writeFnError(w, http.StatusNotFound, "not_found")
			return
		}
		_, _ = s.db.Exec(ctx, `UPDATE passkey_slots SET last_used_at = now() WHERE credential_id = $1`, body.CredentialID)
		writeJSON(w, http.StatusOK, map[string]any{
			"ciphertext": ct,
			"nonce":      nonce,
			"wrapKind":   wrapKind,
			"kdfSalt":    kdfSalt,
		})
		return
	}

	auth, ok := s.requireAuthForFn(w, r)
	if !ok {
		return
	}
	if s.checkAccountGates(ctx, w, auth, true) != nil {
		return
	}
	switch body.Action {
	case "list":
		rows, _ := s.db.Query(ctx, `
			SELECT credential_id, label_ciphertext, label_nonce, created_at, last_used_at, key_epoch, wrap_kind
			FROM passkey_slots WHERE user_pubkey = $1 ORDER BY created_at ASC
		`, auth.Pubkey)
		slots := []map[string]any{}
		if rows != nil {
			for rows.Next() {
				var cid, lct, ln, wk string
				var created time.Time
				var lastUsed *time.Time
				var ke int
				if rows.Scan(&cid, &lct, &ln, &created, &lastUsed, &ke, &wk) == nil {
					slots = append(slots, map[string]any{
						"credentialId":    cid,
						"labelCiphertext": lct,
						"labelNonce":      ln,
						"createdAt":       created.Format(time.RFC3339Nano),
						"lastUsedAt":      lastUsed,
						"current":         ke == auth.KeyEpoch,
						"wrapKind":        wk,
					})
				}
			}
			rows.Close()
		}
		writeJSON(w, http.StatusOK, map[string]any{"slots": slots})
	case "nonce":
		nonceID := uuid.NewString()
		_, _ = s.db.Exec(ctx, `
			INSERT INTO action_nonces (id, auth_uid, session_id, account, purpose, body_digest, expires_at)
			VALUES ($1, $2, $3, $4, 'passkey-slot', $5, $6)
		`, nonceID, auth.UserID, auth.SessionID, auth.Pubkey, body.BodyDigest, time.Now().UTC().Add(2*time.Minute))
		writeJSON(w, http.StatusOK, map[string]any{"nonceId": nonceID})
	case "add":
		if body.WrapKind == "" {
			body.WrapKind = "prf"
		}
		var kdfPtr *string
		if body.KdfSalt != "" {
			kdfPtr = &body.KdfSalt
		}
		_, err := s.db.Exec(ctx, `
			INSERT INTO passkey_slots (credential_id, user_pubkey, public_key, alg, ciphertext, nonce, label_ciphertext, label_nonce, wrap_kind, kdf_salt, key_epoch)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
		`, body.CredentialID, auth.Pubkey, body.PublicKey, body.Alg, body.Ciphertext, body.Nonce, body.LabelCiphertext, body.LabelNonce, body.WrapKind, kdfPtr, auth.KeyEpoch)
		if err != nil {
			writeFnError(w, http.StatusConflict, "id_taken")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	case "remove":
		tag, _ := s.db.Exec(ctx, `DELETE FROM passkey_slots WHERE credential_id = $1 AND user_pubkey = $2`, body.CredentialID, auth.Pubkey)
		if tag.RowsAffected() == 0 {
			writeFnError(w, http.StatusNotFound, "not_found")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		writeFnError(w, http.StatusBadRequest, "invalid_action")
	}
}

func (s *Server) handleFnManageStorageSub(w http.ResponseWriter, r *http.Request) {
	writeFnError(w, http.StatusBadRequest, "self_hosted_no_billing")
}

func (s *Server) handleFnCryptoCheckout(w http.ResponseWriter, r *http.Request) {
	writeFnError(w, http.StatusBadRequest, "self_hosted_no_billing")
}

func (s *Server) handleFnCampaignSources(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
