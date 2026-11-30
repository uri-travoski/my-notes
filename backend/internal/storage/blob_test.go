package storage

import (
	"bytes"
	"context"
	"errors"
	"testing"
)

func TestLocalBlobStoreCRUDAndTraversalGuard(t *testing.T) {
	dir := t.TempDir()
	store := &LocalBlobStore{root: dir}
	ctx := context.Background()
	key := "encrypted-images/0123456789abcdef/11111111-1111-4111-8111-111111111111"
	payload := []byte("encrypted-xchacha20-poly1305-payload")

	if err := store.Put(ctx, key, payload, false); err != nil {
		t.Fatalf("Put failed: %v", err)
	}
	if err := store.Put(ctx, key, payload, false); !errors.Is(err, ErrExists) {
		t.Fatalf("expected ErrExists on non-upsert overwrite, got %v", err)
	}
	updated := []byte("updated-ciphertext")
	if err := store.Put(ctx, key, updated, true); err != nil {
		t.Fatalf("Put upsert failed: %v", err)
	}
	got, err := store.Get(ctx, key)
	if err != nil || !bytes.Equal(got, updated) {
		t.Fatalf("Get mismatch: got=%q err=%v", string(got), err)
	}
	exists, err := store.Exists(ctx, key)
	if err != nil || !exists {
		t.Fatalf("Exists expected true, got %v err=%v", exists, err)
	}
	if err := store.Delete(ctx, key); err != nil {
		t.Fatalf("Delete failed: %v", err)
	}
	exists, _ = store.Exists(ctx, key)
	if exists {
		t.Fatalf("expected deleted blob not to exist")
	}

	// Path traversal attempt must fail
	if err := store.Put(ctx, "../../etc/passwd", payload, true); err == nil {
		t.Fatalf("expected traversal path to be rejected")
	}
}
