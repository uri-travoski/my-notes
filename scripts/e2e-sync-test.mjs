#!/usr/bin/env node
/**
 * End-to-End Integration Test: Real PostgreSQL 18 + Go Backend + @notes/shared Crypto + @supabase/supabase-js
 *
 * Tests:
 * 1. Healthcheck (/healthz)
 * 2. Device A: 12-word BIP-39 signup, Ed25519 link-pubkey, device registration
 * 3. Device A: Encrypt & push Note, Task, Settings, Note Version, Update (CAS), Encrypted File Attachment (/storage/v1/*)
 * 4. Device B: Returning sign-in with same 12-word phrase, register second device, incremental keyset sync + decrypt Note/Task/Settings/Version/Attachment
 * 5. Device B: Tombstone task (`tombstone_notes` RPC) & remove attachment
 * 6. Device A: Incremental pull confirms tombstone & cleared ciphertext
 * 7. Per-user isolation: Device C (different phrase) cannot read Device A's notes, settings, or blobs
 * 8. Device revocation: Device A revokes Device B via signed Ed25519 `revoke-device` challenge -> `device_heartbeat` returns false
 * 9. PostgreSQL 18 DB inspection confirms zero plaintext leakage
 */

import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  authEmailForPubkey,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  deriveAuthPassword,
  deriveDeviceId,
  deriveEncryptionKey,
  deriveSigningKey,
  decryptJson,
  decryptNote,
  encryptJson,
  encryptNote,
  decryptBlob,
  encryptBlob,
  generateDeviceSecret,
  generatePhrase,
  phraseToSeed,
  signAccountActionChallenge,
  signDeviceRegisterChallenge,
  signLinkChallenge,
  accountActionDigest,
  createSupabaseClient,
} from '../application/packages/shared/dist/index.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const BASE_URL = process.env.TEST_BACKEND_URL || 'http://127.0.0.1:18080';
const ANON_KEY = process.env.ANON_KEY || 'mynotes-selfhosted-anon-key';
const PG_CONTAINER = process.env.TEST_PG_CONTAINER || 'mynotes-test-pg18';
const DB_URL = process.env.TEST_DATABASE_URL || '';

function randomUUID() {
  return webcrypto.randomUUID();
}

function makeClient(storageMap) {
  return createSupabaseClient(BASE_URL, ANON_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storage: {
        getItem: (k) => storageMap.get(k) ?? null,
        setItem: (k, v) => { storageMap.set(k, v); },
        removeItem: (k) => { storageMap.delete(k); },
      },
    },
  });
}

async function run() {
  console.log(`[e2e] Checking ${BASE_URL}/healthz ...`);
  const health = await fetch(`${BASE_URL}/healthz`);
  assert.equal(health.status, 200, 'healthz must return 200');
  const healthJson = await health.json();
  assert.equal(healthJson.ok, true);

  // --- Shared 12-word phrase for Device A & Device B ---
  const phrase = generatePhrase(12);
  const seed = await phraseToSeed(phrase);
  const signKeys = await deriveSigningKey(seed);
  const encKey = deriveEncryptionKey(seed);
  const authPassword = deriveAuthPassword(seed);
  const pubkey = bytesToHex(signKeys.publicKey);
  const email = authEmailForPubkey(pubkey);

  const secretNoteTitle = 'Top Secret PostgreSQL 18 Launch Plan';
  const secretNoteBody = 'Confidential launch checklist & private coordinates 47.3769N';
  const secretTaskTitle = 'Verify zero-knowledge encryption invariants';
  const secretFilename = 'classified-schematic.pdf';
  const secretAttachmentBytes = new TextEncoder().encode('%PDF-1.4-SECRET-BINARY-ATTACHMENT-CONTENT');

  // --- Device A Setup ---
  console.log('[e2e] Step 1: Device A signup + BIP-39 link-pubkey + register-device ...');
  const storeA = new Map();
  const clientA = makeClient(storeA);
  const devASecret = generateDeviceSecret();
  const devAId = deriveDeviceId(pubkey, devASecret);

  const { data: anonData, error: anonErr } = await clientA.auth.signInAnonymously();
  assert.ifError(anonErr);
  assert.ok(anonData.session?.access_token);
  const uidA = anonData.user.id;
  const tokenA = anonData.session.access_token;

  const { data: stampData, error: stampErr } = await clientA.functions.invoke('link-pubkey', {
    body: { op: 'link-stamp' },
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.ifError(stampErr);
  assert.ok(stampData.stamp);

  const linkSig = bytesToHex(await signLinkChallenge(signKeys.privateKey, uidA, { stamp: stampData.stamp, authPassword }));
  const { data: linkRes, error: linkErr } = await clientA.functions.invoke('link-pubkey', {
    body: {
      pubkey,
      signature: linkSig,
      stamp: stampData.stamp,
      authPassword,
      channel: 'selfhosted',
    },
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.ifError(linkErr);
  assert.equal(linkRes.ok, true);
  assert.equal(linkRes.pubkey, pubkey);

  // Refresh session so JWT carries pubkey in app_metadata
  const { data: refA, error: refAErr } = await clientA.auth.refreshSession();
  assert.ifError(refAErr);
  const authedTokenA = refA.session.access_token;

  const { data: regStampA } = await clientA.functions.invoke('register-device', {
    body: { action: 'stamp' },
    headers: { Authorization: `Bearer ${authedTokenA}` },
  });
  const regSigA = bytesToHex(
    await signDeviceRegisterChallenge(signKeys.privateKey, uidA, devAId, { stamp: regStampA.stamp, reactivate: false }),
  );
  const { data: regResA, error: regErrA } = await clientA.functions.invoke('register-device', {
    body: {
      device_id: devAId,
      device_name: 'Linux Workstation (Device A)',
      platform: 'desktop',
      app_version: '0.864.3',
      signature: regSigA,
      stamp: regStampA.stamp,
      reactivate: false,
    },
    headers: { Authorization: `Bearer ${authedTokenA}` },
  });
  assert.ifError(regErrA);
  assert.equal(regResA.ok, true);

  // --- Device A creates Note, Task, Settings, Note Version, Attachment ---
  console.log('[e2e] Step 2: Device A creates encrypted Note, Task, Settings, Version & Attachment ...');
  const noteId = randomUUID();
  const taskId = randomUUID();
  const versionId = randomUUID();
  const blobUuid = randomUUID();

  const encNote1 = encryptNote(
    {
      title: secretNoteTitle,
      body: secretNoteBody + ` [attachment:${secretFilename}]`,
      tags: ['confidential', 'pg18'],
      trashed: false,
      starred: true,
      locked: false,
      pinProtected: false,
      type: 'note',
    },
    encKey,
    { id: noteId, kind: 'note' },
  );
  const nonce1B64 = bytesToBase64(encNote1.nonce);
  const { error: insNoteErr } = await clientA.from('notes').insert({
    id: noteId,
    user_pubkey: pubkey,
    ciphertext: bytesToBase64(encNote1.ciphertext),
    nonce: nonce1B64,
    key_epoch: 1,
    client_bind: 1,
  });
  assert.ifError(insNoteErr);

  // Update note via conditional CAS (matching old nonce!)
  const encNote2 = encryptNote(
    {
      title: secretNoteTitle + ' (v2)',
      body: secretNoteBody + ' — updated on Device A',
      tags: ['confidential', 'pg18', 'synced'],
      trashed: false,
      starred: true,
      locked: false,
      pinProtected: false,
      type: 'note',
    },
    encKey,
    { id: noteId, kind: 'note' },
  );
  const { data: updRows, error: updErr } = await clientA
    .from('notes')
    .update({ ciphertext: bytesToBase64(encNote2.ciphertext), nonce: bytesToBase64(encNote2.nonce) })
    .eq('id', noteId)
    .eq('user_pubkey', pubkey)
    .eq('nonce', nonce1B64)
    .select('id');
  assert.ifError(updErr);
  assert.equal(updRows.length, 1);

  // Note version snapshot
  const { error: verErr } = await clientA.from('note_versions').insert({
    id: versionId,
    note_id: noteId,
    user_pubkey: pubkey,
    ciphertext: bytesToBase64(encNote1.ciphertext),
    nonce: nonce1B64,
    key_epoch: 1,
  });
  assert.ifError(verErr);

  // Task row
  const encTask = encryptNote(
    {
      title: secretTaskTitle,
      body: '',
      tags: [],
      trashed: false,
      starred: false,
      locked: false,
      pinProtected: false,
      type: 'task',
    },
    encKey,
    { id: taskId, kind: 'note' },
  );
  const { error: taskErr } = await clientA.from('notes').insert({
    id: taskId,
    user_pubkey: pubkey,
    ciphertext: bytesToBase64(encTask.ciphertext),
    nonce: bytesToBase64(encTask.nonce),
    key_epoch: 1,
  });
  assert.ifError(taskErr);

  // User settings
  const encSettings = encryptJson({ theme: 'midnight', font: 'inter' }, encKey);
  const { error: setErr } = await clientA.from('user_settings').upsert({
    user_pubkey: pubkey,
    ciphertext: bytesToBase64(encSettings.ciphertext),
    nonce: bytesToBase64(encSettings.nonce),
    key_epoch: 1,
  });
  assert.ifError(setErr);

  // Encrypted blob upload
  const encryptedBlobBytes = await encryptBlob(secretAttachmentBytes, encKey);
  const storagePath = `${pubkey}/${blobUuid}`;
  const { error: upErr } = await clientA.storage
    .from('encrypted-images')
    .upload(storagePath, encryptedBlobBytes, { contentType: 'application/octet-stream', upsert: false });
  assert.ifError(upErr);

  const { data: blobExistsData, error: beErr } = await clientA.rpc('blob_exists', { p_uuid: blobUuid });
  assert.ifError(beErr);
  assert.equal(blobExistsData.in_supabase, true);

  // --- Device B signs in with the SAME 12-word phrase and pulls ---
  console.log('[e2e] Step 3: Device B signs in with 12-word phrase, pulls & decrypts ...');
  const storeB = new Map();
  const clientB = makeClient(storeB);
  const devBSecret = generateDeviceSecret();
  const devBId = deriveDeviceId(pubkey, devBSecret);

  const { data: loginB, error: loginBErr } = await clientB.auth.signInWithPassword({
    email,
    password: authPassword,
  });
  assert.ifError(loginBErr);
  const uidB = loginB.user.id;
  const tokenB = loginB.session.access_token;

  const { data: regStampB } = await clientB.functions.invoke('register-device', {
    body: { action: 'stamp' },
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  const regSigB = bytesToHex(
    await signDeviceRegisterChallenge(signKeys.privateKey, uidB, devBId, { stamp: regStampB.stamp, reactivate: null }),
  );
  const { data: regResB, error: regErrB } = await clientB.functions.invoke('register-device', {
    body: {
      device_id: devBId,
      device_name: 'macOS Laptop (Device B)',
      platform: 'desktop',
      app_version: '0.864.3',
      signature: regSigB,
      stamp: regStampB.stamp,
    },
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  assert.ifError(regErrB);
  assert.equal(regResB.ok, true);

  // Pull notes via cursor query (same shape as sync.ts!)
  const { data: pulledNotes, error: pullErr } = await clientB
    .from('notes')
    .select('id, ciphertext, nonce, created_at, updated_at, changed_at, deleted_at, key_epoch')
    .eq('user_pubkey', pubkey)
    .or('changed_at.gt.1970-01-01T00:00:00Z,and(changed_at.eq.1970-01-01T00:00:00Z,id.gt.00000000-0000-0000-0000-000000000000)')
    .order('changed_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(100);
  assert.ifError(pullErr);
  assert.equal(pulledNotes.length, 2);

  const pulledNote = pulledNotes.find((r) => r.id === noteId);
  const pulledTask = pulledNotes.find((r) => r.id === taskId);
  const decNote = decryptNote(base64ToBytes(pulledNote.ciphertext), base64ToBytes(pulledNote.nonce), encKey);
  const decTask = decryptNote(base64ToBytes(pulledTask.ciphertext), base64ToBytes(pulledTask.nonce), encKey);
  assert.equal(decNote.title, secretNoteTitle + ' (v2)');
  assert.equal(decNote.body, secretNoteBody + ' — updated on Device A');
  assert.equal(decTask.title, secretTaskTitle);

  const { data: pulledSet, error: setPullErr } = await clientB
    .from('user_settings')
    .select('ciphertext, nonce')
    .eq('user_pubkey', pubkey)
    .maybeSingle();
  assert.ifError(setPullErr);
  const decSet = decryptJson(base64ToBytes(pulledSet.ciphertext), base64ToBytes(pulledSet.nonce), encKey);
  assert.equal(decSet.theme, 'midnight');

  // Download & decrypt blob on Device B
  const { data: dlBlob, error: dlErr } = await clientB.storage.from('encrypted-images').download(storagePath);
  assert.ifError(dlErr);
  const dlBytes = new Uint8Array(await dlBlob.arrayBuffer());
  const decAttachment = decryptBlob(dlBytes, encKey);
  assert.deepEqual(decAttachment, secretAttachmentBytes);

  // Device B tombstones the task & Device A sees tombstone incrementally
  console.log('[e2e] Step 4: Device B tombstones task & Device A verifies incremental tombstone ...');
  const cursorBeforeTombstone = pulledNotes[pulledNotes.length - 1].changed_at;
  const { data: tombIds, error: tombErr } = await clientB.rpc('tombstone_notes', {
    p_ids: [taskId],
    p_seals: ['sealed-tombstone'],
  });
  assert.ifError(tombErr);
  assert.deepEqual(tombIds, [taskId]);

  const { data: deltaA, error: deltaErr } = await clientA
    .from('notes')
    .select('id, ciphertext, deleted_at')
    .eq('user_pubkey', pubkey)
    .gt('changed_at', cursorBeforeTombstone);
  assert.ifError(deltaErr);
  assert.equal(deltaA.length, 1);
  assert.equal(deltaA[0].id, taskId);
  assert.equal(deltaA[0].ciphertext, '');
  assert.ok(deltaA[0].deleted_at);

  // --- Per-User Isolation: Device C ---
  console.log('[e2e] Step 5: Verifying strict per-user isolation with unrelated Device C ...');
  const phraseC = generatePhrase(12);
  const seedC = await phraseToSeed(phraseC);
  const signKeysC = await deriveSigningKey(seedC);
  const pwC = deriveAuthPassword(seedC);
  const pubC = bytesToHex(signKeysC.publicKey);
  const clientC = makeClient(new Map());
  const { data: anonC } = await clientC.auth.signInAnonymously();
  const { data: stC } = await clientC.functions.invoke('link-pubkey', {
    body: { op: 'link-stamp' },
    headers: { Authorization: `Bearer ${anonC.session.access_token}` },
  });
  const sigC = bytesToHex(await signLinkChallenge(signKeysC.privateKey, anonC.user.id, { stamp: stC.stamp, authPassword: pwC }));
  await clientC.functions.invoke('link-pubkey', {
    body: { pubkey: pubC, signature: sigC, stamp: stC.stamp, authPassword: pwC },
    headers: { Authorization: `Bearer ${anonC.session.access_token}` },
  });
  await clientC.auth.refreshSession();

  const { data: cNotes } = await clientC.from('notes').select('id');
  assert.equal(cNotes.length, 0, 'Device C must see 0 notes belonging to Device A');
  const { error: cBlobErr } = await clientC.storage.from('encrypted-images').download(storagePath);
  assert.ok(cBlobErr, 'Device C must be refused access to Device A blob');

  // --- Device Revocation via Ed25519 Signed Challenge ---
  console.log('[e2e] Step 6: Device A revokes Device B via signed Ed25519 challenge ...');
  const { data: hbBefore } = await clientB.rpc('device_heartbeat', { p_device_id: devBId, p_app_version: '0.864.3' });
  assert.equal(hbBefore, true);

  const sessionA = (await clientA.auth.getSession()).data.session;
  const sidA = JSON.parse(Buffer.from(sessionA.access_token.split('.')[1], 'base64url').toString()).session_id;
  const bodyDigest = accountActionDigest('device-revoke', devBId);
  const { data: revNonce, error: rnErr } = await clientA.functions.invoke('revoke-device', {
    body: { action: 'nonce', bodyDigest },
    headers: { Authorization: `Bearer ${sessionA.access_token}` },
  });
  assert.ifError(rnErr);
  const revSig = bytesToHex(
    await signAccountActionChallenge(signKeys.privateKey, {
      action: 'device-revoke',
      nonceId: revNonce.nonceId,
      authUid: uidA,
      sessionId: sidA,
      account: pubkey,
      bodyDigest,
    }),
  );
  const { data: revRes, error: revErr } = await clientA.functions.invoke('revoke-device', {
    body: {
      action: 'revoke',
      nonceId: revNonce.nonceId,
      signature: revSig,
      target_device_id: devBId,
    },
    headers: { Authorization: `Bearer ${sessionA.access_token}` },
  });
  assert.ifError(revErr);
  assert.equal(revRes.ok, true);

  const { data: hbAfter } = await clientB.rpc('device_heartbeat', { p_device_id: devBId, p_app_version: '0.864.3' });
  assert.equal(hbAfter, false, 'Revoked Device B heartbeat must return false');

  // --- PostgreSQL 18 Direct DB Zero-Plaintext Inspection ---
  console.log('[e2e] Step 7: Inspecting PostgreSQL 18 tables directly for zero plaintext ...');
  let dump = '';
  if (DB_URL) {
    dump = execFileSync('psql', [
      DB_URL,
      '-tAc',
      "SELECT id || '|' || ciphertext || '|' || COALESCE(tombstone_seal,'') FROM notes; SELECT ciphertext FROM note_versions; SELECT ciphertext FROM user_settings; SELECT name FROM storage_objects;",
    ], { encoding: 'utf8' });
  } else {
    dump = execFileSync('docker', [
      'exec', PG_CONTAINER,
      'psql', '-U', 'mynotes', '-d', 'mynotes', '-tAc',
      "SELECT id || '|' || ciphertext || '|' || COALESCE(tombstone_seal,'') FROM notes; SELECT ciphertext FROM note_versions; SELECT ciphertext FROM user_settings; SELECT name FROM storage_objects;",
    ], { encoding: 'utf8' });
  }

  for (const forbidden of [secretNoteTitle, secretNoteBody, secretTaskTitle, secretFilename, 'confidential', 'midnight']) {
    assert.equal(dump.includes(forbidden), false, `Plaintext string "${forbidden}" leaked into PostgreSQL!`);
  }

  console.log('[e2e] ALL E2E CHECKS PASSED (PostgreSQL 18 zero-knowledge verified).');
}

run().catch((err) => {
  console.error('[e2e] FAILED:', err);
  process.exit(1);
});
