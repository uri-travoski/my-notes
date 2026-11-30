# My Notes (PrivacyNotes Fork) — Client-Server Wire Protocol & API Contract

This document captures the complete network and database contract extracted from `application/` and `crypto/`. Every endpoint, RPC, table, storage route, and cryptographic challenge-signing flow below is implemented by the self-hosted PostgreSQL 18 backend in `backend/` and consumed by the `@supabase/supabase-js` client and direct HTTP callers in `application/packages/`.

---

## 1. Cryptographic & Identity Invariants (Preserved Unchanged)

- **Root identity**: 12-word or 24-word BIP-39 mnemonic -> 64-byte PBKDF2 seed (`phraseToSeed`).
- **HKDF-SHA256 domain separation** (`crypto/crypto.ts` & `application/packages/shared/src/crypto.ts`):
  - `privacynotes-signing-v1` -> 32-byte Ed25519 private seed -> 32-byte Ed25519 public key (64-char lowercase hex = `pubkey` / account ID).
  - `privacynotes-encryption-v1` -> 32-byte XChaCha20-Poly1305 symmetric key (note/settings/blob encryption).
  - `privacynotes-local-at-rest-v1` -> 32-byte local IndexedDB seal key (never sent to server).
  - `privacynotes-session-seal-v1` -> 32-byte session seal key under app lock (never sent to server).
  - `privacynotes-fp-pepper-v1` -> 32-byte HMAC-SHA256 pepper for client-side device fingerprint hashing.
  - `privacynotes-auth-password-v1` -> 32-byte hex password for returning-user GoTrue password grant (`<pubkey>@phrase.privacynotes.app`).
  - `privacynotes-device-v1:<pubkey>` -> 16-byte (32-hex-char) deterministic `device_id` from 32-byte random `deviceSecret`.
- **Zero-Knowledge Guarantee**: Note titles, bodies, tags, flags (`trashed`, `starred`, `locked`, `pinProtected`, `archived`, `folderId`, `trackers`, `editedAt`), settings blobs, note version snapshots, and binary image/attachment blobs are encrypted client-side with XChaCha20-Poly1305 (24-byte random nonce) before leaving the device. The backend stores only `user_pubkey`, `ciphertext`, `nonce`, timestamps, and structural IDs.

---

## 2. Common HTTP Headers & Auth Model

- **API Key**: `apikey: <anon_key>` (and `Authorization: Bearer <anon_key>` when unauthenticated).
- **Authenticated Requests**: `Authorization: Bearer <jwt_access_token>` + `apikey: <anon_key>`.
- **JWT Claims** (HS256 signed by backend `JWT_SECRET`):
  - `sub`: Auth user UUID (`auth_uid`).
  - `session_id`: Session UUID (`sid`).
  - `role`: `"authenticated"` or `"anon"`.
  - `aal`: `"aal1"` or `"aal2"` (for TOTP MFA).
  - `amr`: `[{ "method": "password" | "anonymous" | "totp", "timestamp": <unix> }]`.
  - `email`: `"<pubkey>@phrase.privacynotes.app"` (for password-linked phrase users).
  - `is_anonymous`: boolean.
  - `app_metadata`: `{ "pubkey": "<64-hex>", "signing_pubkey": "<64-hex>", "key_epoch": <int>, "provider": "email" | "anonymous" | ..., "custodial": <bool> }`.
  - `user_metadata`: `{}`.
- **PostgREST Prefer / Content Headers**:
  - `Prefer: return=representation` -> return inserted/updated rows as JSON array (or single object when `Accept: application/vnd.pgrst.object+json`).
  - `Prefer: count=exact` with `HEAD` -> return `Content-Range: 0-<n>/<total>` header.
  - `Prefer: resolution=ignore-duplicates,missing=default` -> `ON CONFLICT DO NOTHING`.
  - `Prefer: resolution=merge-duplicates` -> `ON CONFLICT DO UPDATE`.
- **Error Format**:
  - PostgREST/RPC errors: `{ "code": "<sqlstate_or_pgrst>", "message": "<text>", "details": null, "hint": null }`.
  - Important error codes matched by client:
    - `PGRST202`: Missing RPC function (404).
    - `PGRST116`: `maybeSingle` / `single` row count mismatch.
    - `42501`: RLS / insufficient privilege / Pro required.
    - `mfa_required` / `mfa_wrong_login`: TOTP MFA required (`403`/`400`).
    - `phrase_replaced`: Key epoch / bound session mismatch (`403`).
    - `Quota exceeded` (message substring): Storage quota exceeded (`403`/`400`).
    - `Sync frozen` (message substring): 90-day over-quota freeze (`403`).

---

## 3. Authentication Endpoints (`/auth/v1/*`)

| Method | Path | Purpose | Request / Query | Response |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/auth/v1/signup` | Anonymous or email signup (`signInAnonymously`) | `{ "data": {}, "gotrue_meta_security": { "captcha_token"?: string } }` | `{ "access_token", "token_type": "bearer", "expires_in", "expires_at", "refresh_token", "user": User }` |
| `POST` | `/auth/v1/token` | Password login, refresh token, or PKCE exchange | `?grant_type=password` `{ email, password }`; `?grant_type=refresh_token` `{ refresh_token }`; `?grant_type=pkce` `{ auth_code, code_verifier }` | Same session JSON |
| `GET` | `/auth/v1/user` | Validate session & fetch current user | Bearer JWT | `User` object (`id`, `aud`, `role`, `email`, `is_anonymous`, `app_metadata`, `user_metadata`, `factors`, `created_at`) |
| `POST` | `/auth/v1/logout` | Revoke current or local session (`?scope=local\|global\|others`) | Bearer JWT | `204 No Content` |
| `GET` | `/auth/v1/authorize` | OAuth redirect start (if configured) | `?provider=...&redirect_to=...&code_challenge=...` | `302` or `400` if OAuth disabled |
| `POST` | `/auth/v1/factors` | Enroll TOTP MFA factor (`mfa.enroll`) | `{ "factor_type": "totp", "friendly_name": string, "issuer": string }` | `{ "id", "type": "totp", "friendly_name", "totp": { "qr_code", "secret", "uri" } }` |
| `GET` | `/auth/v1/factors` | List MFA factors (`mfa.listFactors`) | Bearer JWT | `{ "all": Factor[], "totp": Factor[] }` (client also reads `user.factors`) |
| `POST` | `/auth/v1/factors/{factorId}/challenge` | Create TOTP challenge | `{}` | `{ "id", "type": "totp", "expires_at" }` |
| `POST` | `/auth/v1/factors/{factorId}/verify` | Verify TOTP code (`challengeAndVerify`) | `{ "challenge_id", "code" }` | Session JSON with `aal: "aal2"` |
| `DELETE` | `/auth/v1/factors/{factorId}` | Unenroll MFA factor | Bearer JWT | `{ "id": factorId }` |

---

## 4. Edge Functions (`/functions/v1/*`)

All edge functions accept `POST` (and `OPTIONS` for CORS preflight).

### 4.1 `POST /functions/v1/link-pubkey`
- **`{ "op": "link-stamp" }`** (Bearer JWT): Returns `{ "stamp": "<unix>.<hmac_sha256_hex>" }` (valid 120s).
- **`{ "op": "resolve-nonce", "pubkey": "<64-hex>" }`** (Anon key): Returns `{ "nonce": "<unix>.<hmac_sha256_hex>" }`.
- **`{ "op": "resolve", "pubkey": "<64-hex>", "nonce": string, "signature": "<128-hex>" }`** (Anon key): Verifies Ed25519 signature over `resolve:<pubkey>:<nonce>`. Returns `{ "status": "current", "account": "<64-hex>", "epoch": <int> }`, `{ "status": "retired" }`, `{ "status": "deleted" }`, or `{ "status": "unknown" }`.
- **`{ "op": "bind-nonce", "skipBound"?: boolean }`** (Bearer JWT): Returns `{ "epoch": <int>, "bound"?: true, "nonceId"?: "<uuid>" }`.
- **`{ "op": "bind-session", "nonceId": "<uuid>", "signature": "<128-hex>" }`** (Bearer JWT): Verifies Ed25519 signature over `bind-session:<nonceId>:<authUid>:<sessionId>:<account>`. Binds session to current key epoch and returns `{ "epoch": <int> }`.
- **Link pubkey (default op, no `op` field)**:
  - Body: `{ "pubkey": "<64-hex>", "signature": "<128-hex>", "stamp"?: string, "authPassword"?: string, "captchaToken"?: string, "channel"?: string, "source"?: string }`.
  - Verifies Ed25519 signature over `link:<authUid>:<sha256(["link-v2", authPassword ?? null])>:<stamp>` (or legacy `link:<authUid>`).
  - Creates/binds account record in `accounts`, sets `app_metadata.pubkey = pubkey` (and attaches `<pubkey>@phrase.privacynotes.app` + bcrypt password hash if `authPassword` is provided and user is anonymous/unlinked).
  - Returns `{ "ok": true, "pubkey": "<64-hex>" }`.

### 4.2 `POST /functions/v1/register-device`
- **`{ "action": "stamp" }`**: Returns `{ "stamp": "<unix>.<hmac>" }`.
- **Default register**:
  - Body: `{ "device_id": "<32-hex>", "device_name": string, "platform": "web"|"desktop"|"ios"|"android", "app_version": string, "signature": "<128-hex>", "stamp"?: string, "fingerprint_hashes": { "platform_hash", "gpu_hash": string|null, "cores_hash", "language_hash" }, "reactivate"?: boolean }`.
  - Verifies Ed25519 signature over `register-device:<authUid>:<deviceId>:<sha256(["register-device-v2", reactivate ?? null])>:<stamp>` (or legacy).
  - Checks if `(pubkey, device_id)` was revoked when `reactivate === false` -> `403 { "error": "device_revoked" }`.
  - Checks device limit (default configurable; self-hosted default allows generous/configurable limit, e.g. `FREE_DEVICE_LIMIT` env var, default `2` or `50`—configurable via env, while still supporting `device_limit_reached` when `count >= limit` for testing!).
  - Upserts row in `devices`, returns `{ "ok": true, "is_pro": <bool> }`.

### 4.3 `POST /functions/v1/revoke-device`
- **`{ "action": "nonce", "bodyDigest": "<64-hex>" }`**: Issues one-use nonce in `action_nonces`, returns `{ "nonceId": "<uuid>" }`.
- **`{ "action": "revoke", "nonceId": "<uuid>", "signature": "<128-hex>", "target_device_id": "<32-hex>" }`**: Verifies `accountActionDigest('device-revoke', targetDeviceId)` and Ed25519 signature `device-revoke:<nonceId>:<authUid>:<sessionId>:<account>:<bodyDigest>`. Sets `revoked_at = now()` on `devices`, returns `{ "ok": true }`.

### 4.4 `POST /functions/v1/delete-account`
- **`{ "action": "nonce", "bodyDigest": "<64-hex>" }`**: Returns `{ "nonceId": "<uuid>" }`.
- **`{ "action": "delete", "nonceId": "<uuid>", "signature": "<128-hex>" }`**: Verifies `account-delete:<nonceId>:<authUid>:<sessionId>:<account>:<bodyDigest>`. Permanently deletes user's notes, versions, settings, devices, quotas, pending GC, extension data, storage objects, and auth user. Returns `{ "ok": true }`.

### 4.5 `POST /functions/v1/burn-create`
- Unauthenticated (anon key). Body: `{ "id": "<uuid>", "ciphertext": "<base64>", "lifetime_hours": number }`.
- Inserts into `burn_notes` with `expires_at = now() + lifetime_hours`. Returns `{ "ok": true }`.

### 4.6 `POST /functions/v1/rotate-phrase`
- **`{ "action": "allowed" }`**: Returns `{ "allowed": true }`.
- **`{ "action": "nonce", ... }`**: Issues one-use nonce `{ "nonceId": "<uuid>" }`.
- **`{ "action": "rotate", ... }`**: Verifies dual Ed25519 signatures (old signing key + new signing key) over `rotate-phrase:<nonceId>:<authUid>:<sessionId>:<account>:<epoch>:<newSigningPubkey>:<bodyDigest>`, rotates `accounts.signing_pubkey`, `key_epoch`, `key_ring`, updates `user_settings`, updates password, revokes `extension_tokens`.

### 4.7 `POST /functions/v1/account-logins`
- Actions: `oauth`, `nonce`, `activate`, `connect-proof`, `connect`, `disconnect`, `enroll-mfa`, `unenroll-mfa`.

### 4.8 `POST /functions/v1/store-custodial-phrase`, `delete-custodial-phrase`, `get-custodial-phrase`, `custodial-release-decide`
- Server-side encrypted custodial phrase management (optional for OAuth flows; returns `{ "custodial": false }` when not custodial).

### 4.9 `POST /functions/v1/extension-pair`, `clip-inbox`, `extension-logins`
- Pairing CLI / browser extension via pairing secret hash, posting sealed inbox items, and reading `extension_logins`.

### 4.10 `POST /functions/v1/passkey-slot`
- Actions: `list`, `challenge`, `release`, `nonce`, `add`, `remove`.

### 4.11 `POST /functions/v1/manage-storage-sub`, `crypto-checkout`, `campaign-sources`
- Optional billing / attribution stubs or self-hosted responses (self-hosted users can have Pro unlocked via `SELF_HOSTED_PRO=true` or per-account `pro_pubkeys`).

---

## 5. PostgREST Tables (`/rest/v1/<table>`)

| Table | Key Columns | Sync / Query Usage |
| :--- | :--- | :--- |
| `notes` | `id` (uuid PK), `user_pubkey` (text), `ciphertext` (text), `nonce` (text), `created_at` (timestamptz), `updated_at` (timestamptz), `changed_at` (timestamptz, trigger-stamped `now()`), `deleted_at` (timestamptz), `key_epoch` (int default 1), `client_bind` (int default 1), `tombstone_seal` (text) | Keyset pull on `(user_pubkey, changed_at, id)`, conditional CAS update on `(id, user_pubkey, nonce)`, bulk insert, tombstone update |
| `note_versions` | `id` (uuid PK), `note_id` (uuid FK), `user_pubkey` (text), `ciphertext` (text), `nonce` (text), `created_at` (timestamptz), `key_epoch` (int default 1) | Insert snapshot, list by `note_id` desc, prune >50 rows per note |
| `user_settings` | `user_pubkey` (text PK), `ciphertext` (text), `nonce` (text), `updated_at` (timestamptz), `key_epoch` (int default 1) | Pull single row, conditional update `lte('updated_at', ...)` / `eq('nonce', ...)`, insert |
| `devices` | `pubkey` (text), `device_id` (text), `device_name` (text), `platform` (text), `app_version` (text), `device_group` (text), `platform_hash`, `gpu_hash`, `cores_hash`, `language_hash`, `created_at`, `last_seen_at`, `revoked_at` (PK `(pubkey, device_id)`) | List devices ordered by `last_seen_at desc` |
| `pubkey_quotas` | `user_pubkey` (text PK), `note_count` (int), `total_bytes` (bigint), `image_bytes` (bigint), `updated_at` (timestamptz) | Select `note_count, total_bytes, image_bytes, updated_at` |
| `pending_blob_gc` | `user_pubkey` (text), `uuid` (uuid), `created_at` (timestamptz), PK `(user_pubkey, uuid)` | Upsert, delete `in('uuid', ...)`, select paginated by `uuid` |
| `storage_objects` | `id` (uuid PK), `bucket_id` (text), `name` (text), `user_pubkey` (text), `size` (bigint), `sha256` (text), `content_type` (text), `storage_key` (text), `created_at`, `updated_at` | Internal metadata ledger for `/storage/v1/*` and quota calculation |
| `pro_pubkeys` | `pubkey` (text PK), `amount_cents` (int), `created_at` | Select `amount_cents` |
| `burn_notes` | `id` (uuid PK), `ciphertext` (text), `expires_at` (timestamptz), `created_at` | Created by `burn-create`, consumed atomically by `consume_burn_note` |
| `extension_tokens` | `id` (uuid PK), `user_pubkey` (text), `token_hash` (text), `client` (text), `label`, `version`, `clips`, `logins`, `key_tag`, `created_at`, `last_used_at`, `last_clip_at` | Select & delete |
| `extension_accounts` | `user_pubkey` (text PK), `key_tag` (text), `ksrv_map` (jsonb) | Select `key_tag` |
| `extension_inbox` | `id` (uuid PK), `user_pubkey` (text), `kind` (text), `payload` (text), `client` (text), `token_id` (uuid), `created_at` | Keyset select & delete |
| `extension_logins` | `id` (uuid PK), `user_pubkey` (text), `key_tag` (text), `ciphertext` (text), `nonce` (text), `deleted` (bool) | Paginated select, upsert, delete |
| `admin_events` | `id` (bigserial PK), `type` (text), `source` (text), `created_at` | Anonymous insert |

---

## 6. PostgREST RPCs (`/rest/v1/rpc/<fn>`)

- `device_heartbeat({ p_device_id, p_app_version })` -> `true | false | "phrase_replaced"`
- `device_registered({ p_device_id })` -> `boolean`
- `tombstone_notes({ p_ids: uuid[], p_seals: text[] })` -> `uuid[]` (empties `ciphertext = ''`, sets `deleted_at = now()`, deletes `note_versions`, stores `tombstone_seal`)
- `adjust_blob_bytes({ delta: bigint })` -> `void`
- `recalculate_my_quota({ p_pending_gc: uuid[] })` -> `void`
- `get_my_quota_status()` -> `{ max_notes, max_total_bytes, max_image_bytes, quota_exceeded_since }`
- `get_my_quota_limits()` -> `{ max_notes, max_total_bytes, max_image_bytes }`
- `get_my_storage_subs()` -> `[]`
- `get_storage_sub_status()` -> `{ active: false }`
- `has_active_storage_sub()` -> `false`
- `is_pro()` -> `boolean`
- `blob_exists({ p_uuid })` -> `{ in_r2: false, in_supabase: boolean }`
- `blob_list({ p_after, p_limit })` -> `[{ uuid, size, created_at, updated_at }]`
- `burn_note_exists({ p_id })` -> `boolean`
- `consume_burn_note({ note_id })` -> `string | null` (ciphertext, atomically deleted)
- `dms_check()` -> `{ months: int|null, wipe_gen: int, wiped_at: string|null, deletes_on: string|null }`
- `dms_set({ p_months: int|null })` -> `void`
- `account_status()` -> `AccountLoginStatus`
- `account_key_ring()` -> `{ epoch, key_ring, rotated_at }`
- `reencrypt_note_version({ p_id, p_expected_nonce, p_expected_epoch, p_ciphertext, p_nonce, p_key_epoch })` -> `boolean`
- `mfa_status()` -> `{ available: true, setup_enabled: true, enrolled, satisfied, provider, wrong_login: false, can_enroll: true, reason: null }`
- `mfa_enroll_preflight()` -> `{ ok: true }`
- `mfa_cancel_setup({ p_factor_id })` -> `void`
- `custodial_release_notices({ p_since })` -> `{ now, times: [] }`
- `custodial_release_pending()` -> `[]`
- `extension_inbox_claim({ p_ids, p_device })` -> `uuid[]`
- `extension_inbox_now()` -> `timestamptz`
- `extension_remove_anyway({ p_id })` -> `void`

---

## 7. Storage Endpoints (`/storage/v1/*`)

When `usesOfficialServer()` is `false` (self-hosted builds), `blobStore.ts` routes all encrypted image & file attachment operations through Supabase Storage API on the configured server URL:
- `POST /storage/v1/object/encrypted-images/{pubkey}/{uuid}` (create-only when `x-upsert: false` -> `409 Duplicate` if exists; overwrite when `x-upsert: true`).
- `PUT /storage/v1/object/encrypted-images/{pubkey}/{uuid}` (update/upsert).
- `GET /storage/v1/object/encrypted-images/{pubkey}/{uuid}` (download encrypted bytes; `404` when missing; `400/401` on bad/missing auth).
- `HEAD /storage/v1/object/encrypted-images/{pubkey}/{uuid}` (exists check).
- `DELETE /storage/v1/object/encrypted-images` with JSON `{ "prefixes": ["{pubkey}/{uuid}", ...] }` (batch delete).
- `POST /storage/v1/object/list/encrypted-images` with JSON `{ "prefix": "{pubkey}", "limit": int, "offset": int }` (returns `[{ id, name, created_at, updated_at, metadata: { size } }]`).

---

## 8. Realtime / Sync Notifications (Optional WebSocket / SSE)

The client uses polling + visibility/focus triggers by default (and stubs `realtime-js` in Vite). The self-hosted backend additionally exposes `GET /api/v1/events` (SSE) and `/healthz` for operational monitoring and optional live-sync push notifications.
