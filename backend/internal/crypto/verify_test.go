package crypto

import (
	"crypto/ed25519"
	"encoding/base32"
	"encoding/hex"
	"strings"
	"testing"
	"time"
)

func TestEd25519VerifyAndDigests(t *testing.T) {
	seed := make([]byte, ed25519.SeedSize)
	for i := range seed {
		seed[i] = byte(i + 1)
	}
	priv := ed25519.NewKeyFromSeed(seed)
	pub := priv.Public().(ed25519.PublicKey)
	pubHex := hex.EncodeToString(pub)

	msg := "device-revoke:nonce-1:uid-1:sid-1:" + pubHex + ":deadbeef"
	sigHex := hex.EncodeToString(ed25519.Sign(priv, []byte(msg)))

	if !VerifyEd25519(pubHex, sigHex, msg) {
		t.Fatalf("expected valid Ed25519 signature to verify")
	}
	if VerifyEd25519(pubHex, sigHex, msg+"tampered") {
		t.Fatalf("expected tampered message to fail verification")
	}
	if VerifyEd25519("not-hex", sigHex, msg) {
		t.Fatalf("expected malformed pubkey to fail verification")
	}

	target := "0123456789abcdef0123456789abcdef"
	d1, err := AccountActionDigest("device-revoke", &target)
	if err != nil || !Hex32Re.MatchString(d1) {
		t.Fatalf("unexpected AccountActionDigest result: %q %v", d1, err)
	}
	d2, err := AccountActionDigest("account-delete", nil)
	if err != nil || !Hex32Re.MatchString(d2) || d1 == d2 {
		t.Fatalf("unexpected account-delete digest: %q %v", d2, err)
	}
}

func TestStampsAndJWTAndTOTPAndCustodialSeal(t *testing.T) {
	secret := "test-secret-for-unit-tests"
	now := time.Unix(1700000000, 0)
	stamp := MakeStamp(secret, "link", "user-123", now)
	if !VerifyStamp(secret, "link", "user-123", stamp, now.Add(30*time.Second)) {
		t.Fatalf("expected valid stamp %q to verify", stamp)
	}
	if VerifyStamp(secret, "link", "other-user", stamp, now) {
		t.Fatalf("expected stamp bound to another user to fail")
	}

	realNow := time.Now()
	jwtStr, err := SignJWT(secret, JWTClaims{
		Aud:         "authenticated",
		Exp:         realNow.Add(time.Hour).Unix(),
		Iat:         realNow.Unix(),
		Iss:         "mynotes",
		Sub:         "uid-1",
		Email:       "test@phrase.privacynotes.app",
		Role:        "authenticated",
		AAL:         "aal1",
		AMR:         []AMRClaim{{Method: "password", Timestamp: realNow.Unix()}},
		SessionID:   "sid-1",
		AppMetadata: map[string]any{"pubkey": "abcd"},
	})
	if err != nil || jwtStr == "" {
		t.Fatalf("SignJWT failed: %v", err)
	}
	claims, err := ParseJWT(secret, jwtStr)
	if err != nil {
		t.Fatalf("ParseJWT failed: %v", err)
	}
	if claims.Sub != "uid-1" || claims.SessionID != "sid-1" || claims.AAL != "aal1" {
		t.Fatalf("unexpected claims: %+v", claims)
	}
	if _, err := ParseJWT("wrong-secret", jwtStr); err == nil {
		t.Fatalf("expected ParseJWT with wrong secret to fail")
	}

	totpSecret := "JBSWY3DPEHPK3PXP"
	totpKey, _ := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(totpSecret)
	code := totpCode(totpKey, now.Unix()/30)
	if !VerifyTOTP(totpSecret, code, now) {
		t.Fatalf("expected valid TOTP code %s to verify", code)
	}
	if VerifyTOTP(totpSecret, "000000", now) && code != "000000" {
		t.Fatalf("expected invalid TOTP code to fail")
	}

	masterKeyHex := "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
	pubkey := strings.Repeat("a", 64)
	phrase := "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
	sealed, err := SealCustodialPhrase(masterKeyHex, pubkey, phrase)
	if err != nil || sealed == "" {
		t.Fatalf("SealCustodialPhrase failed: %v", err)
	}
	opened, err := OpenCustodialPhrase(masterKeyHex, pubkey, sealed)
	if err != nil || opened != phrase {
		t.Fatalf("OpenCustodialPhrase mismatch: got %q err=%v", opened, err)
	}
	if _, err := OpenCustodialPhrase(masterKeyHex, strings.Repeat("b", 64), sealed); err == nil {
		t.Fatalf("expected wrong pubkey AAD to fail decryption")
	}
}
