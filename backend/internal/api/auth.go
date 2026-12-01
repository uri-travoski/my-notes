package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/mynotes/backend/internal/crypto"
)

const accessTokenTTL = 3600 // 1 hour
const refreshTokenTTL = 30 * 24 * time.Hour

func (s *Server) buildSessionResponse(ctx context.Context, userID, sessionID string) (map[string]any, error) {
	var email *string
	var isAnon bool
	var role string
	var appMetaRaw, userMetaRaw []byte
	var createdAt, updatedAt time.Time
	var aal string
	var amrRaw []byte

	err := s.db.QueryRow(ctx, `
		SELECT u.email, u.is_anonymous, u.role, u.app_metadata, u.user_metadata, u.created_at, u.updated_at,
		       s.aal, s.amr
		FROM users u
		JOIN sessions s ON s.user_id = u.id
		WHERE u.id = $1 AND s.id = $2
	`, userID, sessionID).Scan(&email, &isAnon, &role, &appMetaRaw, &userMetaRaw, &createdAt, &updatedAt, &aal, &amrRaw)
	if err != nil {
		return nil, err
	}

	appMeta := map[string]any{}
	if len(appMetaRaw) > 0 {
		_ = json.Unmarshal(appMetaRaw, &appMeta)
	}
	userMeta := map[string]any{}
	if len(userMetaRaw) > 0 {
		_ = json.Unmarshal(userMetaRaw, &userMeta)
	}
	var amr []crypto.AMRClaim
	if len(amrRaw) > 0 {
		_ = json.Unmarshal(amrRaw, &amr)
	}
	if len(amr) == 0 {
		method := "password"
		if isAnon {
			method = "anonymous"
		}
		amr = []crypto.AMRClaim{{Method: method, Timestamp: time.Now().Unix()}}
	}

	emailStr := ""
	if email != nil {
		emailStr = *email
	}
	now := time.Now().UTC()
	exp := now.Add(time.Duration(accessTokenTTL) * time.Second).Unix()
	claims := crypto.JWTClaims{
		Aud:          "authenticated",
		Exp:          exp,
		Iat:          now.Unix(),
		Iss:          "mynotes-auth",
		Sub:          userID,
		Email:        emailStr,
		Role:         role,
		AAL:          aal,
		AMR:          amr,
		SessionID:    sessionID,
		IsAnonymous:  isAnon,
		AppMetadata:  appMeta,
		UserMetadata: userMeta,
	}
	accessToken, err := crypto.SignJWT(s.cfg.JWTSecret, claims)
	if err != nil {
		return nil, err
	}

	refreshToken := crypto.RandomTokenHex(32)
	_, err = s.db.Exec(ctx, `
		INSERT INTO refresh_tokens (token, user_id, session_id, expires_at)
		VALUES ($1, $2, $3, $4)
	`, crypto.HashToken(refreshToken), userID, sessionID, now.Add(refreshTokenTTL))
	if err != nil {
		return nil, err
	}

	factors, _ := s.loadUserFactors(ctx, userID)
	userObj := map[string]any{
		"id":                 userID,
		"aud":                "authenticated",
		"role":               role,
		"email":              emailStr,
		"email_confirmed_at": createdAt.Format(time.RFC3339Nano),
		"is_anonymous":       isAnon,
		"app_metadata":       appMeta,
		"user_metadata":      userMeta,
		"factors":            factors,
		"created_at":         createdAt.Format(time.RFC3339Nano),
		"updated_at":         updatedAt.Format(time.RFC3339Nano),
	}
	return map[string]any{
		"access_token":  accessToken,
		"token_type":    "bearer",
		"expires_in":    accessTokenTTL,
		"expires_at":    exp,
		"refresh_token": refreshToken,
		"user":          userObj,
	}, nil
}

func (s *Server) loadUserFactors(ctx context.Context, userID string) ([]map[string]any, error) {
	rows, err := s.db.Query(ctx, `
		SELECT id, friendly_name, factor_type, status, created_at, updated_at
		FROM mfa_factors WHERE user_id = $1 ORDER BY created_at ASC
	`, userID)
	if err != nil {
		return []map[string]any{}, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, name, ftype, status string
		var createdAt, updatedAt time.Time
		if err := rows.Scan(&id, &name, &ftype, &status, &createdAt, &updatedAt); err != nil {
			continue
		}
		out = append(out, map[string]any{
			"id":            id,
			"friendly_name": name,
			"factor_type":   ftype,
			"status":        status,
			"created_at":    createdAt.Format(time.RFC3339Nano),
			"updated_at":    updatedAt.Format(time.RFC3339Nano),
		})
	}
	return out, nil
}

func (s *Server) handleAuthSignup(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email    string         `json:"email"`
		Password string         `json:"password"`
		Data     map[string]any `json:"data"`
	}
	_ = decodeJSON(r, &body)

	ctx := r.Context()
	userID := uuid.NewString()
	sessionID := uuid.NewString()

	isAnon := body.Email == ""
	var emailPtr *string
	var pwHashPtr *string
	provider := "anonymous"
	if !isAnon {
		lower := strings.ToLower(strings.TrimSpace(body.Email))
		if !strings.Contains(lower, "@") || strings.HasSuffix(lower, "@"+crypto.AuthEmailDomain) {
			writeJSON(w, http.StatusBadRequest, map[string]any{"code": "validation_failed", "message": "Please enter a valid email address"})
			return
		}
		if len(body.Password) < 8 {
			writeJSON(w, http.StatusUnprocessableEntity, map[string]any{"code": "weak_password", "message": "Password should be at least 8 characters"})
			return
		}
		emailPtr = &lower
		h, err := crypto.HashPassword(body.Password)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"code": "unexpected_failure", "message": "failed to hash password"})
			return
		}
		pwHashPtr = &h
		provider = "email"
	}

	appMeta, _ := json.Marshal(map[string]any{"provider": provider, "providers": []string{provider}})
	userMeta, _ := json.Marshal(body.Data)
	if body.Data == nil {
		userMeta = []byte("{}")
	}

	tx, err := s.db.Begin(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"code": "unexpected_failure", "message": "db error"})
		return
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `
		INSERT INTO users (id, email, password_hash, is_anonymous, app_metadata, user_metadata)
		VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)
	`, userID, emailPtr, pwHashPtr, isAnon, string(appMeta), string(userMeta)); err != nil {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{"code": "user_already_exists", "message": "User already registered"})
		return
	}

	amrMethod := "anonymous"
	if !isAnon {
		amrMethod = "password"
	}
	amr, _ := json.Marshal([]crypto.AMRClaim{{Method: amrMethod, Timestamp: time.Now().Unix()}})
	if _, err := tx.Exec(ctx, `
		INSERT INTO sessions (id, user_id, aal, amr) VALUES ($1, $2, 'aal1', $3::jsonb)
	`, sessionID, userID, string(amr)); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"code": "unexpected_failure", "message": "session error"})
		return
	}
	if err := tx.Commit(ctx); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"code": "unexpected_failure", "message": "commit error"})
		return
	}

	resp, err := s.buildSessionResponse(ctx, userID, sessionID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"code": "unexpected_failure", "message": "session build failed"})
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleAuthToken(w http.ResponseWriter, r *http.Request) {
	grantType := r.URL.Query().Get("grant_type")
	ctx := r.Context()

	switch grantType {
	case "password":
		var body struct {
			Email    string `json:"email"`
			Password string `json:"password"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"code": "invalid_request", "error": "invalid_request", "message": "Invalid JSON"})
			return
		}
		email := strings.ToLower(strings.TrimSpace(body.Email))
		var userID string
		var pwHash *string
		var bannedUntil *time.Time
		err := s.db.QueryRow(ctx, `
			SELECT id, password_hash, banned_until FROM users WHERE email = $1
		`, email).Scan(&userID, &pwHash, &bannedUntil)
		if err != nil || pwHash == nil || !crypto.CheckPassword(*pwHash, body.Password) {
			writeJSON(w, http.StatusBadRequest, map[string]any{
				"code":              "invalid_credentials",
				"error":             "invalid_grant",
				"error_description": "Invalid login credentials",
				"message":           "Invalid login credentials",
			})
			return
		}
		if bannedUntil != nil && bannedUntil.After(time.Now()) {
			writeJSON(w, http.StatusForbidden, map[string]any{"code": "user_banned", "message": "User is banned"})
			return
		}
		sessionID := uuid.NewString()
		amr, _ := json.Marshal([]crypto.AMRClaim{{Method: "password", Timestamp: time.Now().Unix()}})
		if _, err := s.db.Exec(ctx, `INSERT INTO sessions (id, user_id, aal, amr) VALUES ($1, $2, 'aal1', $3::jsonb)`, sessionID, userID, string(amr)); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"code": "unexpected_failure", "message": "session insert failed"})
			return
		}
		resp, err := s.buildSessionResponse(ctx, userID, sessionID)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"code": "unexpected_failure", "message": "token build failed"})
			return
		}
		writeJSON(w, http.StatusOK, resp)

	case "refresh_token":
		var body struct {
			RefreshToken string `json:"refresh_token"`
		}
		if err := decodeJSON(r, &body); err != nil || body.RefreshToken == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"code": "invalid_request", "message": "Missing refresh_token"})
			return
		}
		hash := crypto.HashToken(body.RefreshToken)
		var userID, sessionID string
		var revoked bool
		var expiresAt time.Time
		err := s.db.QueryRow(ctx, `
			SELECT rt.user_id, rt.session_id, rt.revoked, rt.expires_at
			FROM refresh_tokens rt
			JOIN sessions s ON s.id = rt.session_id
			JOIN users u ON u.id = rt.user_id
			WHERE rt.token = $1 AND u.banned_until IS NULL
		`, hash).Scan(&userID, &sessionID, &revoked, &expiresAt)
		if err != nil || revoked || expiresAt.Before(time.Now()) {
			writeJSON(w, http.StatusBadRequest, map[string]any{
				"code":    "refresh_token_not_found",
				"error":   "invalid_grant",
				"message": "Invalid Refresh Token: Refresh Token Not Found",
			})
			return
		}
		// Mark rotated token revoked.
		_, _ = s.db.Exec(ctx, `UPDATE refresh_tokens SET revoked = TRUE WHERE token = $1`, hash)
		resp, err := s.buildSessionResponse(ctx, userID, sessionID)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"code": "unexpected_failure", "message": "refresh failed"})
			return
		}
		writeJSON(w, http.StatusOK, resp)

	default:
		writeJSON(w, http.StatusBadRequest, map[string]any{"code": "unsupported_grant_type", "message": "Unsupported grant type"})
	}
}

func (s *Server) handleAuthGetUser(w http.ResponseWriter, r *http.Request) {
	auth := authFrom(r)
	if !auth.Authenticated() {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"code": "bad_jwt", "message": "invalid or expired JWT"})
		return
	}
	var email *string
	var isAnon bool
	var role string
	var appMetaRaw, userMetaRaw []byte
	var createdAt, updatedAt time.Time
	err := s.db.QueryRow(r.Context(), `
		SELECT email, is_anonymous, role, app_metadata, user_metadata, created_at, updated_at
		FROM users WHERE id = $1
	`, auth.UserID).Scan(&email, &isAnon, &role, &appMetaRaw, &userMetaRaw, &createdAt, &updatedAt)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"code": "user_not_found", "message": "User from sub claim in JWT does not exist"})
		return
	}
	appMeta := map[string]any{}
	_ = json.Unmarshal(appMetaRaw, &appMeta)
	userMeta := map[string]any{}
	_ = json.Unmarshal(userMetaRaw, &userMeta)
	emailStr := ""
	if email != nil {
		emailStr = *email
	}
	factors, _ := s.loadUserFactors(r.Context(), auth.UserID)
	writeJSON(w, http.StatusOK, map[string]any{
		"id":                 auth.UserID,
		"aud":                "authenticated",
		"role":               role,
		"email":              emailStr,
		"email_confirmed_at": createdAt.Format(time.RFC3339Nano),
		"is_anonymous":       isAnon,
		"app_metadata":       appMeta,
		"user_metadata":      userMeta,
		"factors":            factors,
		"created_at":         createdAt.Format(time.RFC3339Nano),
		"updated_at":         updatedAt.Format(time.RFC3339Nano),
	})
}

func (s *Server) handleAuthUpdateUser(w http.ResponseWriter, r *http.Request) {
	auth := authFrom(r)
	if !auth.Authenticated() {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"code": "bad_jwt", "message": "Unauthorized"})
		return
	}
	var body struct {
		Data map[string]any `json:"data"`
	}
	_ = decodeJSON(r, &body)
	if body.Data != nil {
		b, _ := json.Marshal(body.Data)
		_, _ = s.db.Exec(r.Context(), `UPDATE users SET user_metadata = $1::jsonb, updated_at = now() WHERE id = $2`, string(b), auth.UserID)
	}
	s.handleAuthGetUser(w, r)
}

func (s *Server) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	auth := authFrom(r)
	if !auth.Authenticated() {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	scope := r.URL.Query().Get("scope")
	switch scope {
	case "others":
		_, _ = s.db.Exec(r.Context(), `DELETE FROM sessions WHERE user_id = $1 AND id <> $2`, auth.UserID, auth.SessionID)
	case "global":
		_, _ = s.db.Exec(r.Context(), `DELETE FROM sessions WHERE user_id = $1`, auth.UserID)
	default:
		_, _ = s.db.Exec(r.Context(), `DELETE FROM sessions WHERE id = $1`, auth.SessionID)
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAuthAuthorize(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusBadRequest, map[string]any{
		"code":    "provider_disabled",
		"message": "OAuth providers are not configured on this self-hosted instance; use your 12-word recovery phrase.",
	})
}

func (s *Server) handleMFAEnroll(w http.ResponseWriter, r *http.Request) {
	auth := authFrom(r)
	if !auth.Authenticated() {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"code": "unauthorized", "message": "Unauthorized"})
		return
	}
	var body struct {
		FactorType   string `json:"factor_type"`
		FriendlyName string `json:"friendly_name"`
		Issuer       string `json:"issuer"`
	}
	_ = decodeJSON(r, &body)
	if body.FriendlyName == "" {
		body.FriendlyName = "Authenticator"
	}
	if body.Issuer == "" {
		body.Issuer = "My Notes"
	}
	acctLabel := auth.Pubkey
	if len(acctLabel) > 12 {
		acctLabel = acctLabel[:12]
	}
	if acctLabel == "" {
		acctLabel = auth.UserID[:8]
	}
	secret, uri := crypto.GenerateTOTPSecret(body.Issuer, acctLabel)
	factorID := uuid.NewString()
	_, err := s.db.Exec(r.Context(), `
		INSERT INTO mfa_factors (id, user_id, friendly_name, factor_type, status, secret)
		VALUES ($1, $2, $3, 'totp', 'unverified', $4)
	`, factorID, auth.UserID, body.FriendlyName, secret)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"code": "unexpected_failure", "message": "failed to enroll factor"})
		return
	}
	// Minimal SVG QR placeholder or URI; client renders QR via qrcode.react from totp.uri or totp.qr_code.
	writeJSON(w, http.StatusOK, map[string]any{
		"id":            factorID,
		"type":          "totp",
		"friendly_name": body.FriendlyName,
		"totp": map[string]any{
			"qr_code": uri,
			"secret":  secret,
			"uri":     uri,
		},
	})
}

func (s *Server) handleMFAListFactors(w http.ResponseWriter, r *http.Request) {
	auth := authFrom(r)
	if !auth.Authenticated() {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"code": "unauthorized", "message": "Unauthorized"})
		return
	}
	factors, err := s.loadUserFactors(r.Context(), auth.UserID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"code": "unexpected_failure", "message": "failed to list factors"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"all":  factors,
		"totp": factors,
	})
}

func (s *Server) handleMFAChallenge(w http.ResponseWriter, r *http.Request) {
	auth := authFrom(r)
	if !auth.Authenticated() {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"code": "unauthorized", "message": "Unauthorized"})
		return
	}
	factorID := chi.URLParam(r, "factorId")
	var exists bool
	_ = s.db.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM mfa_factors WHERE id = $1 AND user_id = $2)`, factorID, auth.UserID).Scan(&exists)
	if !exists {
		writeJSON(w, http.StatusNotFound, map[string]any{"code": "mfa_factor_not_found", "message": "Factor not found"})
		return
	}
	challengeID := uuid.NewString()
	exp := time.Now().UTC().Add(5 * time.Minute)
	_, err := s.db.Exec(r.Context(), `
		INSERT INTO mfa_challenges (id, factor_id, ip_address, expires_at)
		VALUES ($1, $2, $3, $4)
	`, challengeID, factorID, r.RemoteAddr, exp)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"code": "unexpected_failure", "message": "challenge failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id":         challengeID,
		"type":       "totp",
		"expires_at": exp.Unix(),
	})
}

func (s *Server) handleMFAVerify(w http.ResponseWriter, r *http.Request) {
	auth := authFrom(r)
	if !auth.Authenticated() {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"code": "unauthorized", "message": "Unauthorized"})
		return
	}
	factorID := chi.URLParam(r, "factorId")
	var body struct {
		ChallengeID string `json:"challenge_id"`
		Code        string `json:"code"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"code": "invalid_request", "message": "Invalid JSON"})
		return
	}
	var secret string
	err := s.db.QueryRow(r.Context(), `
		SELECT f.secret
		FROM mfa_challenges c
		JOIN mfa_factors f ON f.id = c.factor_id
		WHERE c.id = $1 AND c.factor_id = $2 AND f.user_id = $3 AND c.verified_at IS NULL AND c.expires_at > now()
	`, body.ChallengeID, factorID, auth.UserID).Scan(&secret)
	if err != nil {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{"code": "mfa_challenge_expired", "message": "MFA challenge expired or invalid"})
		return
	}
	if !crypto.VerifyTOTP(secret, body.Code, time.Now().UTC()) {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{"code": "mfa_verification_failed", "message": "Invalid TOTP code"})
		return
	}
	now := time.Now().UTC()
	amr, _ := json.Marshal([]crypto.AMRClaim{
		{Method: "password", Timestamp: now.Unix()},
		{Method: "totp", Timestamp: now.Unix()},
	})
	_, _ = s.db.Exec(r.Context(), `UPDATE mfa_challenges SET verified_at = now() WHERE id = $1`, body.ChallengeID)
	_, _ = s.db.Exec(r.Context(), `UPDATE mfa_factors SET status = 'verified', updated_at = now() WHERE id = $1`, factorID)
	_, _ = s.db.Exec(r.Context(), `UPDATE sessions SET aal = 'aal2', amr = $1::jsonb, updated_at = now() WHERE id = $2`, string(amr), auth.SessionID)

	resp, err := s.buildSessionResponse(r.Context(), auth.UserID, auth.SessionID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"code": "unexpected_failure", "message": "session error"})
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleMFAUnenroll(w http.ResponseWriter, r *http.Request) {
	auth := authFrom(r)
	if !auth.Authenticated() {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"code": "unauthorized", "message": "Unauthorized"})
		return
	}
	factorID := chi.URLParam(r, "factorId")
	_, _ = s.db.Exec(r.Context(), `DELETE FROM mfa_factors WHERE id = $1 AND user_id = $2`, factorID, auth.UserID)
	_, _ = s.db.Exec(r.Context(), `UPDATE sessions SET aal = 'aal1' WHERE id = $1`, auth.SessionID)
	writeJSON(w, http.StatusOK, map[string]any{"id": factorID})
}
