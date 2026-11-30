-- My Notes PostgreSQL 18 Idempotent Initial Schema
-- Preserves zero-knowledge invariants: only ciphertext, nonces, pubkeys, and structural metadata.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- Auth & Session Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT UNIQUE,
    password_hash TEXT,
    is_anonymous BOOLEAN NOT NULL DEFAULT TRUE,
    role TEXT NOT NULL DEFAULT 'authenticated',
    app_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    user_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    banned_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    aal TEXT NOT NULL DEFAULT 'aal1',
    amr JSONB NOT NULL DEFAULT '[]'::jsonb,
    key_epoch INT NOT NULL DEFAULT 1,
    bound_account TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);

CREATE TABLE IF NOT EXISTS refresh_tokens (
    token TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    revoked BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_session ON refresh_tokens (session_id);

CREATE TABLE IF NOT EXISTS mfa_factors (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    friendly_name TEXT NOT NULL DEFAULT 'Authenticator',
    factor_type TEXT NOT NULL DEFAULT 'totp',
    status TEXT NOT NULL DEFAULT 'unverified',
    secret TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mfa_factors_user ON mfa_factors (user_id);

CREATE TABLE IF NOT EXISTS mfa_challenges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    factor_id UUID NOT NULL REFERENCES mfa_factors(id) ON DELETE CASCADE,
    ip_address TEXT,
    verified_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Cryptographic Account Identity & Nonces
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS accounts (
    pubkey TEXT PRIMARY KEY,
    signing_pubkey TEXT NOT NULL UNIQUE,
    key_epoch INT NOT NULL DEFAULT 1,
    key_ring TEXT,
    rotated_at TIMESTAMPTZ,
    auth_uid UUID REFERENCES users(id) ON DELETE SET NULL,
    dms_months INT,
    dms_wipe_gen INT NOT NULL DEFAULT 0,
    dms_wiped_at TIMESTAMPTZ,
    dms_deletes_on TIMESTAMPTZ,
    custodial BOOLEAN NOT NULL DEFAULT FALSE,
    custodial_phrase_enc TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS retired_signing_keys (
    signing_pubkey TEXT PRIMARY KEY,
    account_pubkey TEXT NOT NULL REFERENCES accounts(pubkey) ON DELETE CASCADE,
    retired_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS action_nonces (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_uid UUID NOT NULL,
    session_id UUID NOT NULL,
    account TEXT NOT NULL,
    purpose TEXT NOT NULL,
    body_digest TEXT NOT NULL,
    consumed_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_action_nonces_expires ON action_nonces (expires_at);

-- ---------------------------------------------------------------------------
-- Zero-Knowledge Notes, Versions, and Settings
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS notes (
    id UUID PRIMARY KEY,
    user_pubkey TEXT NOT NULL,
    ciphertext TEXT NOT NULL DEFAULT '',
    nonce TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    changed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    deleted_at TIMESTAMPTZ,
    key_epoch INT NOT NULL DEFAULT 1,
    client_bind INT NOT NULL DEFAULT 1,
    tombstone_seal TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_notes_sync_cursor
    ON notes (user_pubkey, changed_at ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_notes_live
    ON notes (user_pubkey, id)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_notes_epoch
    ON notes (user_pubkey, key_epoch, id)
    WHERE deleted_at IS NULL;

CREATE OR REPLACE FUNCTION fn_notes_before_write()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        -- Once a row is tombstoned, no later write may resurrect or mutate it.
        IF OLD.deleted_at IS NOT NULL THEN
            RETURN NULL;
        END IF;
        -- When transitioning to tombstone, clear encrypted payload bytes.
        IF NEW.deleted_at IS NOT NULL THEN
            NEW.ciphertext := '';
            NEW.nonce := '';
        END IF;
    ELSIF TG_OP = 'INSERT' THEN
        IF NEW.deleted_at IS NOT NULL THEN
            NEW.ciphertext := '';
            NEW.nonce := '';
        END IF;
    END IF;
    NEW.changed_at := clock_timestamp();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_notes_before_write ON notes;
CREATE TRIGGER trg_notes_before_write
    BEFORE INSERT OR UPDATE ON notes
    FOR EACH ROW
    EXECUTE FUNCTION fn_notes_before_write();

CREATE TABLE IF NOT EXISTS note_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    note_id UUID NOT NULL,
    user_pubkey TEXT NOT NULL,
    ciphertext TEXT NOT NULL,
    nonce TEXT NOT NULL,
    key_epoch INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_note_versions_lookup
    ON note_versions (user_pubkey, note_id, created_at DESC);

CREATE OR REPLACE FUNCTION fn_note_versions_cap()
RETURNS TRIGGER AS $$
BEGIN
    DELETE FROM note_versions
    WHERE id IN (
        SELECT id FROM note_versions
        WHERE user_pubkey = NEW.user_pubkey AND note_id = NEW.note_id
        ORDER BY created_at DESC, id DESC
        OFFSET 50
    );
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_note_versions_cap ON note_versions;
CREATE TRIGGER trg_note_versions_cap
    AFTER INSERT ON note_versions
    FOR EACH ROW
    EXECUTE FUNCTION fn_note_versions_cap();

CREATE TABLE IF NOT EXISTS user_settings (
    user_pubkey TEXT PRIMARY KEY,
    ciphertext TEXT NOT NULL,
    nonce TEXT NOT NULL,
    key_epoch INT NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- ---------------------------------------------------------------------------
-- Devices, Quotas, Blobs, and Garbage Collection
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS devices (
    pubkey TEXT NOT NULL,
    device_id TEXT NOT NULL,
    device_name TEXT NOT NULL,
    platform TEXT NOT NULL,
    app_version TEXT,
    device_group TEXT,
    platform_hash TEXT,
    gpu_hash TEXT,
    cores_hash TEXT,
    language_hash TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at TIMESTAMPTZ,
    PRIMARY KEY (pubkey, device_id)
);

CREATE INDEX IF NOT EXISTS idx_devices_last_seen
    ON devices (pubkey, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS pubkey_quotas (
    user_pubkey TEXT PRIMARY KEY,
    note_count INT NOT NULL DEFAULT 0,
    total_bytes BIGINT NOT NULL DEFAULT 0,
    image_bytes BIGINT NOT NULL DEFAULT 0,
    quota_exceeded_since TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS storage_objects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bucket_id TEXT NOT NULL DEFAULT 'encrypted-images',
    name TEXT NOT NULL,
    object_uuid UUID NOT NULL,
    user_pubkey TEXT NOT NULL,
    size BIGINT NOT NULL,
    sha256 TEXT,
    content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    storage_key TEXT NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (bucket_id, name)
);

CREATE INDEX IF NOT EXISTS idx_storage_objects_user_uuid
    ON storage_objects (user_pubkey, object_uuid ASC);

CREATE TABLE IF NOT EXISTS pending_blob_gc (
    user_pubkey TEXT NOT NULL,
    uuid UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_pubkey, uuid)
);

-- ---------------------------------------------------------------------------
-- Entitlements, Burn Notes, Passkeys, Extensions, & Events
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS pro_pubkeys (
    pubkey TEXT PRIMARY KEY,
    amount_cents INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS burn_notes (
    id UUID PRIMARY KEY,
    ciphertext TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_burn_notes_expires ON burn_notes (expires_at);

CREATE TABLE IF NOT EXISTS extension_accounts (
    user_pubkey TEXT PRIMARY KEY,
    key_tag TEXT,
    ksrv_map JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS extension_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_pubkey TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    client TEXT NOT NULL DEFAULT 'browser',
    label TEXT NOT NULL DEFAULT '',
    version TEXT,
    clips BOOLEAN NOT NULL DEFAULT TRUE,
    logins BOOLEAN NOT NULL DEFAULT FALSE,
    key_tag TEXT,
    kem_public TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at TIMESTAMPTZ,
    last_clip_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_extension_tokens_user ON extension_tokens (user_pubkey, created_at ASC);

CREATE TABLE IF NOT EXISTS extension_pairing_codes (
    secret_hash TEXT PRIMARY KEY,
    token_id UUID NOT NULL,
    user_pubkey TEXT NOT NULL,
    clips BOOLEAN NOT NULL DEFAULT TRUE,
    logins BOOLEAN NOT NULL DEFAULT FALSE,
    ksrv TEXT,
    key_tag TEXT,
    client TEXT NOT NULL DEFAULT 'browser',
    kem_public TEXT,
    redeemed_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS extension_inbox (
    id UUID PRIMARY KEY,
    user_pubkey TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    client TEXT,
    token_id UUID,
    claimed_by TEXT,
    claimed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_extension_inbox_cursor
    ON extension_inbox (user_pubkey, created_at ASC, id ASC);

CREATE TABLE IF NOT EXISTS extension_logins (
    id UUID PRIMARY KEY,
    user_pubkey TEXT NOT NULL,
    key_tag TEXT NOT NULL,
    ciphertext TEXT NOT NULL DEFAULT '',
    nonce TEXT NOT NULL DEFAULT '',
    deleted BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_extension_logins_user ON extension_logins (user_pubkey, id ASC);

CREATE TABLE IF NOT EXISTS passkey_slots (
    credential_id TEXT PRIMARY KEY,
    user_pubkey TEXT NOT NULL,
    public_key TEXT NOT NULL,
    alg INT NOT NULL,
    ciphertext TEXT NOT NULL,
    nonce TEXT NOT NULL,
    label_ciphertext TEXT NOT NULL DEFAULT '',
    label_nonce TEXT NOT NULL DEFAULT '',
    wrap_kind TEXT NOT NULL DEFAULT 'prf',
    kdf_salt TEXT,
    key_epoch INT NOT NULL DEFAULT 1,
    last_used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_passkey_slots_user ON passkey_slots (user_pubkey);

CREATE TABLE IF NOT EXISTS passkey_challenges (
    challenge TEXT PRIMARY KEY,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_events (
    id BIGSERIAL PRIMARY KEY,
    type TEXT NOT NULL,
    source TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
