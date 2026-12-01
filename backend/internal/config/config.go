package config

import (
	"crypto/rand"
	"encoding/hex"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	Port               string
	DatabaseURL        string
	JWTSecret          string
	AnonKey            string
	StampSecret        string
	CustodialKeyHex    string
	StorageBackend     string // "local" or "s3"
	BlobDir            string
	S3Endpoint         string
	S3Region           string
	S3Bucket           string
	S3AccessKey        string
	S3SecretKey        string
	S3PathStyle        bool
	FreeDeviceLimit    int
	SelfHostedPro      bool
	MaxNoteBytes       int
	MaxBlobBytes       int64
	FreeMaxTotalBytes  int64
	ProMaxTotalBytes   int64
	MaxNotesPerAccount int
	CORSOrigins        []string
	PublicURL          string
}

func Load() Config {
	jwtSecret := envOr("JWT_SECRET", "")
	if jwtSecret == "" {
		jwtSecret = randomHex(32)
	}
	stampSecret := envOr("STAMP_SECRET", jwtSecret)
	anonKey := envOr("ANON_KEY", "mynotes-selfhosted-anon-key")
	custodialKey := envOr("CUSTODIAL_MASTER_KEY", jwtSecret)

	corsRaw := envOr("CORS_ORIGINS", "*")
	var corsOrigins []string
	for _, part := range strings.Split(corsRaw, ",") {
		p := strings.TrimSpace(part)
		if p != "" {
			corsOrigins = append(corsOrigins, p)
		}
	}

	return Config{
		Port:               envOr("PORT", "8080"),
		DatabaseURL:        envOr("DATABASE_URL", "postgres://mynotes:mynotes@localhost:5432/mynotes?sslmode=disable"),
		JWTSecret:          jwtSecret,
		AnonKey:            anonKey,
		StampSecret:        stampSecret,
		CustodialKeyHex:    custodialKey,
		StorageBackend:     strings.ToLower(envOr("STORAGE_BACKEND", "local")),
		BlobDir:            envOr("BLOB_DIR", "/data/blobs"),
		S3Endpoint:         strings.TrimRight(envOr("S3_ENDPOINT", ""), "/"),
		S3Region:           envOr("S3_REGION", "auto"),
		S3Bucket:           envOr("S3_BUCKET", ""),
		S3AccessKey:        envOr("S3_ACCESS_KEY_ID", ""),
		S3SecretKey:        envOr("S3_SECRET_ACCESS_KEY", ""),
		S3PathStyle:        envBool("S3_PATH_STYLE", true),
		FreeDeviceLimit:    envInt("FREE_DEVICE_LIMIT", 2),
		SelfHostedPro:      envBool("SELF_HOSTED_PRO", true),
		MaxNoteBytes:       envInt("MAX_NOTE_BYTES", 1048576),
		MaxBlobBytes:       envInt64("MAX_BLOB_BYTES", 52428800),
		FreeMaxTotalBytes:  envInt64("FREE_MAX_TOTAL_BYTES", 50*1000*1000),
		ProMaxTotalBytes:   envInt64("PRO_MAX_TOTAL_BYTES", 10*1000*1000*1000),
		MaxNotesPerAccount: envInt("MAX_NOTES_PER_ACCOUNT", 10000),
		CORSOrigins:        corsOrigins,
		PublicURL:          strings.TrimRight(envOr("PUBLIC_URL", ""), "/"),
	}
}

func envOr(k, def string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return def
}

func envInt(k string, def int) int {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}

func envInt64(k string, def int64) int64 {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil {
			return n
		}
	}
	return def
}

func envBool(k string, def bool) bool {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return strings.EqualFold(v, "true") || v == "1" || strings.EqualFold(v, "yes")
	}
	return def
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
