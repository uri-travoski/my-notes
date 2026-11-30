package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"
)

var (
	Hex32Re = regexp.MustCompile(`^[0-9a-f]{64}$`)
	Hex16Re = regexp.MustCompile(`^[0-9a-f]{32}$`)
	StampRe = regexp.MustCompile(`^(\d{1,12})\.([0-9a-f]{64})$`)
)

const (
	StampTTLSeconds = 120
	AuthEmailDomain = "phrase.privacynotes.app"
)

// VerifyEd25519 verifies an Ed25519 signature (128-char hex) against pubkey (64-char hex) and message.
func VerifyEd25519(pubkeyHex, sigHex, message string) bool {
	if !Hex32Re.MatchString(pubkeyHex) || len(sigHex) != 128 {
		return false
	}
	pub, err := hex.DecodeString(pubkeyHex)
	if err != nil || len(pub) != ed25519.PublicKeySize {
		return false
	}
	sig, err := hex.DecodeString(sigHex)
	if err != nil || len(sig) != ed25519.SignatureSize {
		return false
	}
	return ed25519.Verify(ed25519.PublicKey(pub), []byte(message), sig)
}

// ChallengeDigest computes SHA-256 hex of JSON([purpose+"-v2", value]), matching crypto/crypto.ts.
func ChallengeDigest(purpose string, value any) (string, error) {
	raw, err := json.Marshal([]any{purpose + "-v2", value})
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:]), nil
}

// CustodyBodyDigest computes SHA-256 hex of JSON([action+"-v1", phraseOrNull]), matching crypto/crypto.ts.
func CustodyBodyDigest(action string, phrase *string) (string, error) {
	var v any
	if action == "custody-store" && phrase != nil {
		v = strings.TrimSpace(*phrase)
	}
	raw, err := json.Marshal([]any{action + "-v1", v})
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:]), nil
}

// AccountActionDigest computes SHA-256 hex of JSON([action+"-v1", targetOrNull]), matching crypto/crypto.ts.
func AccountActionDigest(action string, target *string) (string, error) {
	var v any
	if action == "device-revoke" && target != nil {
		v = *target
	}
	raw, err := json.Marshal([]any{action + "-v1", v})
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:]), nil
}

// MakeStamp generates a `<unix>.<hmac_sha256_hex>` challenge stamp bound to purpose and actor.
func MakeStamp(secret, purpose, subject string, now time.Time) string {
	ts := strconv.FormatInt(now.Unix(), 10)
	mac := computeStampMAC(secret, purpose, subject, ts)
	return ts + "." + mac
}

// VerifyStamp checks signature and 2-minute TTL of a stamp.
func VerifyStamp(secret, purpose, subject, stamp string, now time.Time) bool {
	m := StampRe.FindStringSubmatch(stamp)
	if len(m) != 3 {
		return false
	}
	tsNum, err := strconv.ParseInt(m[1], 10, 64)
	if err != nil {
		return false
	}
	age := now.Unix() - tsNum
	if age < -30 || age > StampTTLSeconds {
		return false
	}
	expected := computeStampMAC(secret, purpose, subject, m[1])
	return subtle.ConstantTimeCompare([]byte(expected), []byte(m[2])) == 1
}

func computeStampMAC(secret, purpose, subject, ts string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(purpose + ":" + subject + ":" + ts))
	return hex.EncodeToString(mac.Sum(nil))
}

// HashToken returns SHA-256 hex of a token string.
func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// HashPassword hashes an auth password with bcrypt.
func HashPassword(pw string) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(pw), 10)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

// CheckPassword verifies a password against bcrypt hash.
func CheckPassword(hash, pw string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(pw)) == nil
}

// RandomTokenHex generates n random bytes encoded as lowercase hex.
func RandomTokenHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// JWTClaims represents the GoTrue-compatible JWT payload.
type JWTClaims struct {
	Aud          string         `json:"aud"`
	Exp          int64          `json:"exp"`
	Iat          int64          `json:"iat"`
	Iss          string         `json:"iss"`
	Sub          string         `json:"sub"`
	Email        string         `json:"email"`
	Role         string         `json:"role"`
	AAL          string         `json:"aal"`
	AMR          []AMRClaim     `json:"amr"`
	SessionID    string         `json:"session_id"`
	IsAnonymous  bool           `json:"is_anonymous"`
	AppMetadata  map[string]any `json:"app_metadata"`
	UserMetadata map[string]any `json:"user_metadata"`
	jwt.RegisteredClaims
}

type AMRClaim struct {
	Method    string `json:"method"`
	Timestamp int64  `json:"timestamp"`
}

func SignJWT(secret string, claims JWTClaims) (string, error) {
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return token.SignedString([]byte(secret))
}

func ParseJWT(secret, tokenStr string) (*JWTClaims, error) {
	claims := &JWTClaims{}
	parsed, err := jwt.ParseWithClaims(tokenStr, claims, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method")
		}
		return []byte(secret), nil
	})
	if err != nil || !parsed.Valid {
		return nil, errors.New("invalid or expired JWT")
	}
	return claims, nil
}

// GenerateTOTPSecret generates a 20-byte base32 TOTP secret and otpauth URI.
func GenerateTOTPSecret(issuer, account string) (secret, uri string) {
	b := make([]byte, 20)
	_, _ = rand.Read(b)
	secret = base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(b)
	uri = fmt.Sprintf(
		"otpauth://totp/%s:%s?secret=%s&issuer=%s&algorithm=SHA1&digits=6&period=30",
		url.PathEscape(issuer),
		url.PathEscape(account),
		url.QueryEscape(secret),
		url.QueryEscape(issuer),
	)
	return secret, uri
}

// VerifyTOTP validates a 6-digit RFC 6238 TOTP code with +/-1 step clock skew tolerance.
func VerifyTOTP(secret, code string, now time.Time) bool {
	if len(code) != 6 {
		return false
	}
	key, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(strings.ToUpper(strings.TrimSpace(secret)))
	if err != nil {
		return false
	}
	step := now.Unix() / 30
	for offset := int64(-1); offset <= 1; offset++ {
		if totpCode(key, step+offset) == code {
			return true
		}
	}
	return false
}

func totpCode(key []byte, counter int64) string {
	var msg [8]byte
	binary.BigEndian.PutUint64(msg[:], uint64(counter))
	mac := hmac.New(sha1.New, key)
	mac.Write(msg[:])
	sum := mac.Sum(nil)
	off := sum[len(sum)-1] & 0x0f
	bin := (uint32(sum[off]&0x7f) << 24) |
		(uint32(sum[off+1]) << 16) |
		(uint32(sum[off+2]) << 8) |
		uint32(sum[off+3])
	return fmt.Sprintf("%06d", bin%1_000_000)
}

// SealCustodialPhrase encrypts a phrase with AES-256-GCM using the server custodial master key.
func SealCustodialPhrase(masterKeyHex, pubkey, phrase string) (string, error) {
	key, err := deriveCustodialKey(masterKeyHex)
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	ct := gcm.Seal(nonce, nonce, []byte(strings.TrimSpace(phrase)), []byte("custody:"+pubkey))
	return base64.StdEncoding.EncodeToString(ct), nil
}

// OpenCustodialPhrase decrypts a custodial phrase sealed by SealCustodialPhrase.
func OpenCustodialPhrase(masterKeyHex, pubkey, encoded string) (string, error) {
	key, err := deriveCustodialKey(masterKeyHex)
	if err != nil {
		return "", err
	}
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(raw) < gcm.NonceSize() {
		return "", errors.New("ciphertext too short")
	}
	pt, err := gcm.Open(nil, raw[:gcm.NonceSize()], raw[gcm.NonceSize():], []byte("custody:"+pubkey))
	if err != nil {
		return "", err
	}
	return string(pt), nil
}

func deriveCustodialKey(seed string) ([]byte, error) {
	if seed == "" {
		return nil, errors.New("custodial master key not configured")
	}
	sum := sha256.Sum256([]byte("mynotes-custodial-v1:" + seed))
	return sum[:], nil
}
