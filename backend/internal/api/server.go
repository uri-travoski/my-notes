package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/mynotes/backend/internal/config"
	"github.com/mynotes/backend/internal/crypto"
	"github.com/mynotes/backend/internal/events"
	"github.com/mynotes/backend/internal/storage"
)

type Server struct {
	cfg    config.Config
	db     *pgxpool.Pool
	blobs  storage.BlobStore
	events *events.Broker
	router *chi.Mux
}

type authContextKey struct{}

type AuthInfo struct {
	IsAnon      bool
	UserID      string
	SessionID   string
	Pubkey      string
	SigningKey  string
	KeyEpoch    int
	AAL         string
	Email       string
	IsAnonymous bool
	Custodial   bool
	Provider    string
	AppMetadata map[string]any
}

func NewServer(cfg config.Config, db *pgxpool.Pool, blobs storage.BlobStore, broker *events.Broker) *Server {
	s := &Server{
		cfg:    cfg,
		db:     db,
		blobs:  blobs,
		events: broker,
		router: chi.NewRouter(),
	}
	s.setupRoutes()
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.router.ServeHTTP(w, r)
}

func (s *Server) setupRoutes() {
	r := s.router
	r.Use(middleware.RealIP)
	r.Use(middleware.Recoverer)
	r.Use(s.corsMiddleware)
	r.Use(s.authMiddleware)

	r.Get("/healthz", s.handleHealth)
	r.Get("/", s.handleHealth)

	// Optional SSE real-time sync notifications
	r.Get("/api/v1/events", s.handleSSE)

	// GoTrue Auth API
	r.Route("/auth/v1", func(r chi.Router) {
		r.Post("/signup", s.handleAuthSignup)
		r.Post("/token", s.handleAuthToken)
		r.Get("/user", s.handleAuthGetUser)
		r.Put("/user", s.handleAuthUpdateUser)
		r.Post("/logout", s.handleAuthLogout)
		r.Get("/authorize", s.handleAuthAuthorize)
		r.Post("/factors", s.handleMFAEnroll)
		r.Get("/factors", s.handleMFAListFactors)
		r.Post("/factors/{factorId}/challenge", s.handleMFAChallenge)
		r.Post("/factors/{factorId}/verify", s.handleMFAVerify)
		r.Delete("/factors/{factorId}", s.handleMFAUnenroll)
	})

	// Edge Functions API
	r.Route("/functions/v1", func(r chi.Router) {
		r.Post("/link-pubkey", s.handleFnLinkPubkey)
		r.Post("/register-device", s.handleFnRegisterDevice)
		r.Post("/revoke-device", s.handleFnRevokeDevice)
		r.Post("/delete-account", s.handleFnDeleteAccount)
		r.Post("/rotate-phrase", s.handleFnRotatePhrase)
		r.Post("/burn-create", s.handleFnBurnCreate)
		r.Post("/store-custodial-phrase", s.handleFnStoreCustodialPhrase)
		r.Post("/delete-custodial-phrase", s.handleFnDeleteCustodialPhrase)
		r.Post("/get-custodial-phrase", s.handleFnGetCustodialPhrase)
		r.Post("/custodial-release-decide", s.handleFnCustodialReleaseDecide)
		r.Post("/account-logins", s.handleFnAccountLogins)
		r.Post("/extension-pair", s.handleFnExtensionPair)
		r.Post("/clip-inbox", s.handleFnClipInbox)
		r.Post("/extension-logins", s.handleFnExtensionLogins)
		r.Post("/passkey-slot", s.handleFnPasskeySlot)
		r.Post("/manage-storage-sub", s.handleFnManageStorageSub)
		r.Post("/crypto-checkout", s.handleFnCryptoCheckout)
		r.Post("/campaign-sources", s.handleFnCampaignSources)
	})

	// PostgREST API
	r.Route("/rest/v1", func(r chi.Router) {
		r.Post("/rpc/{fn}", s.handleRPC)
		r.Get("/rpc/{fn}", s.handleRPC)
		r.Get("/{table}", s.handleRestSelect)
		r.Head("/{table}", s.handleRestSelect)
		r.Post("/{table}", s.handleRestInsert)
		r.Patch("/{table}", s.handleRestUpdate)
		r.Delete("/{table}", s.handleRestDelete)
	})

	// Supabase Storage API
	r.Route("/storage/v1", func(r chi.Router) {
		r.Post("/object/list/{bucket}", s.handleStorageList)
		r.Delete("/object/{bucket}", s.handleStorageRemoveBatch)
		r.Post("/object/{bucket}/*", s.handleStorageUpload)
		r.Put("/object/{bucket}/*", s.handleStorageUpload)
		r.Get("/object/{bucket}/*", s.handleStorageDownload)
		r.Head("/object/{bucket}/*", s.handleStorageHead)
	})
}

func (s *Server) corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		allowOrigin := "*"
		if len(s.cfg.CORSOrigins) > 0 && s.cfg.CORSOrigins[0] != "*" {
			for _, allowed := range s.cfg.CORSOrigins {
				if allowed == origin {
					allowOrigin = origin
					break
				}
			}
		} else if origin != "" {
			allowOrigin = origin
		}
		w.Header().Set("Access-Control-Allow-Origin", allowOrigin)
		w.Header().Set("Vary", "Origin")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD")
		allowHeaders := "Authorization, apikey, Content-Type, Prefer, Range, Accept, Accept-Profile, Content-Profile, x-client-info, x-supabase-api-version, x-upsert, x-pn-sha256, cache-control, pragma, if-match, if-none-match"
		if reqHeaders := strings.TrimSpace(r.Header.Get("Access-Control-Request-Headers")); reqHeaders != "" {
			allowHeaders = allowHeaders + ", " + reqHeaders
		}
		w.Header().Set("Access-Control-Allow-Headers", allowHeaders)
		w.Header().Set("Access-Control-Expose-Headers", "Content-Range, X-Total-Count, Date, Content-Length, Content-Type, X-Supabase-Api-Version")
		w.Header().Set("Access-Control-Max-Age", "86400")
		w.Header().Set("X-Supabase-Api-Version", "2024-01-01")
		w.Header().Set("Date", time.Now().UTC().Format(http.TimeFormat))
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) authMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authHeader := r.Header.Get("Authorization")
		token := ""
		if strings.HasPrefix(authHeader, "Bearer ") {
			token = strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
		}
		if token == "" || token == s.cfg.AnonKey {
			ctx := context.WithValue(r.Context(), authContextKey{}, AuthInfo{IsAnon: true})
			next.ServeHTTP(w, r.WithContext(ctx))
			return
		}
		claims, err := crypto.ParseJWT(s.cfg.JWTSecret, token)
		if err != nil {
			// Let public/auth endpoints handle unauthenticated or stale tokens explicitly,
			// while storing invalid JWT state for protected handlers.
			ctx := context.WithValue(r.Context(), authContextKey{}, AuthInfo{IsAnon: false})
			next.ServeHTTP(w, r.WithContext(ctx))
			return
		}
		// Verify session still exists in PostgreSQL (revocation / sign-out enforcement).
		var dbAAL string
		var dbEpoch int
		var boundAccount *string
		var dbAppMetaRaw []byte
		var email *string
		var isAnon bool
		err = s.db.QueryRow(r.Context(), `
			SELECT s.aal, s.key_epoch, s.bound_account, u.app_metadata, u.email, u.is_anonymous
			FROM sessions s
			JOIN users u ON u.id = s.user_id
			WHERE s.id = $1 AND s.user_id = $2 AND u.banned_until IS NULL
		`, claims.SessionID, claims.Sub).Scan(&dbAAL, &dbEpoch, &boundAccount, &dbAppMetaRaw, &email, &isAnon)
		if err != nil {
			ctx := context.WithValue(r.Context(), authContextKey{}, AuthInfo{IsAnon: false})
			next.ServeHTTP(w, r.WithContext(ctx))
			return
		}
		appMeta := map[string]any{}
		if len(dbAppMetaRaw) > 0 {
			_ = json.Unmarshal(dbAppMetaRaw, &appMeta)
		}
		pubkey, _ := appMeta["pubkey"].(string)
		signingKey, _ := appMeta["signing_pubkey"].(string)
		if signingKey == "" {
			signingKey = pubkey
		}
		custodial, _ := appMeta["custodial"].(bool)
		provider, _ := appMeta["provider"].(string)
		keyEpoch := 1
		if ke, ok := appMeta["key_epoch"].(float64); ok && ke >= 1 {
			keyEpoch = int(ke)
		}
		aal := claims.AAL
		if dbAAL != "" {
			aal = dbAAL
		}
		emailStr := ""
		if email != nil {
			emailStr = *email
		}
		info := AuthInfo{
			IsAnon:      false,
			UserID:      claims.Sub,
			SessionID:   claims.SessionID,
			Pubkey:      pubkey,
			SigningKey:  signingKey,
			KeyEpoch:    keyEpoch,
			AAL:         aal,
			Email:       emailStr,
			IsAnonymous: isAnon,
			Custodial:   custodial,
			Provider:    provider,
			AppMetadata: appMeta,
		}
		ctx := context.WithValue(r.Context(), authContextKey{}, info)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func authFrom(r *http.Request) AuthInfo {
	v, _ := r.Context().Value(authContextKey{}).(AuthInfo)
	return v
}

func (a AuthInfo) Authenticated() bool {
	return !a.IsAnon && a.UserID != "" && a.SessionID != ""
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	if err := s.db.Ping(r.Context()); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "db_unavailable"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "service": "my-notes-backend"})
}

func (s *Server) handleSSE(w http.ResponseWriter, r *http.Request) {
	auth := authFrom(r)
	if !auth.Authenticated() || auth.Pubkey == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "unauthorized"})
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	ch, unsub := s.events.Subscribe(auth.Pubkey)
	defer unsub()

	_, _ = fmt.Fprintf(w, "event: connected\ndata: {\"pubkey\":\"%s\"}\n\n", auth.Pubkey)
	flusher.Flush()

	ticker := time.NewTicker(25 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case msg, open := <-ch:
			if !open {
				return
			}
			_, _ = fmt.Fprintf(w, "event: sync\ndata: %s\n\n", msg)
			flusher.Flush()
		case <-ticker.C:
			_, _ = fmt.Fprintf(w, ": ping\n\n")
			flusher.Flush()
		}
	}
}

func (s *Server) isProAccount(ctx context.Context, pubkey string) bool {
	if s.cfg.SelfHostedPro {
		return true
	}
	var exists bool
	_ = s.db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM pro_pubkeys WHERE pubkey = $1)`, pubkey).Scan(&exists)
	return exists
}

// checkAccountGates checks MFA satisfaction and key-epoch binding for protected account operations.
// Returns nil if allowed, or writes the appropriate PostgREST/RPC refusal and returns an error.
func (s *Server) checkAccountGates(ctx context.Context, w http.ResponseWriter, auth AuthInfo, requireEpochBind bool) error {
	if !auth.Authenticated() {
		writePgrstError(w, http.StatusUnauthorized, "PGRST301", "invalid or expired JWT")
		return errors.New("unauthorized")
	}
	var hasVerifiedMFA bool
	_ = s.db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM mfa_factors WHERE user_id = $1 AND status = 'verified')`, auth.UserID).Scan(&hasVerifiedMFA)
	if hasVerifiedMFA && auth.AAL != "aal2" {
		writePgrstError(w, http.StatusForbidden, "mfa_required", "mfa_required")
		return errors.New("mfa_required")
	}
	if auth.Pubkey != "" && requireEpochBind {
		var acctEpoch int
		var deletedAt *time.Time
		err := s.db.QueryRow(ctx, `SELECT key_epoch, deleted_at FROM accounts WHERE pubkey = $1`, auth.Pubkey).Scan(&acctEpoch, &deletedAt)
		if err == nil {
			if deletedAt != nil {
				writePgrstError(w, http.StatusForbidden, "PT403", "phrase_replaced")
				return errors.New("account_deleted")
			}
			if acctEpoch > 1 {
				var sessEpoch int
				var boundAcct *string
				_ = s.db.QueryRow(ctx, `SELECT key_epoch, bound_account FROM sessions WHERE id = $1`, auth.SessionID).Scan(&sessEpoch, &boundAcct)
				if sessEpoch != acctEpoch || boundAcct == nil || *boundAcct != auth.Pubkey {
					writePgrstError(w, http.StatusForbidden, "PT403", "phrase_replaced")
					return errors.New("phrase_replaced")
				}
			}
		}
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writePgrstError(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, map[string]any{
		"code":    code,
		"message": msg,
		"details": nil,
		"hint":    nil,
	})
}

func writeFnError(w http.ResponseWriter, status int, errCode string, extra ...map[string]any) {
	body := map[string]any{"error": errCode}
	for _, m := range extra {
		for k, v := range m {
			body[k] = v
		}
	}
	writeJSON(w, status, body)
}

func decodeJSON(r *http.Request, dst any) error {
	defer r.Body.Close()
	dec := json.NewDecoder(r.Body)
	return dec.Decode(dst)
}
