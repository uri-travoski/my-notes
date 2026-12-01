import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  createSupabaseClient,
  phraseToSeed,
  deriveSigningKey,
  deriveEncryptionKey,
  deriveLocalDataKey,
  deriveFpPepper,
  deriveAuthPassword,
  authEmailForPubkey,
  bytesToHex,
  isValidPhrase,
  signLinkChallenge,
  generatePhrase,
  type SupabaseClient,
} from '@notes/shared';
import { registerLocalDataKey, clearLocalDataKey } from './localKey';
import { getServerAnonKey, getServerUrl } from './serverConfig';
import {
  bindSessionEpoch,
  BindRefusedError,
  clearIdentityBinding,
  forgetResolveAnswers,
  identityForSignIn,
  ownIdentity,
  phraseSignsFor,
  PhraseReplacedError,
  phraseWasReplaced,
  readIdentityBinding,
  registerIdentityClient,
  resolveSigningKey,
  writeIdentityBinding,
  type SignInIdentity,
} from './identity';
import { holdPhraseReplacedReports, onPhraseReplaced, reportPhraseReplaced, type PhraseReplacedSource } from './phraseReplaced';
import { currentKeyEpoch } from './keyRing';
import { phraseChangeEnv } from './phraseChangeEnv';
import type { ChangeActor, ChangeState, KeepList, PreparedChange } from './phraseChange';
import { clearMassDeleteState } from './massDelete';
import { clearLocalDatabase, countUnsyncedNotes, dropReferencesToBlobsOnlyHere } from './notesRepo';
import { db } from './db';
import i18n from './i18n';
import {
  sync,
  suspendSync,
  resumeSync,
  setRemintBlocked,
  isRateLimitError,
  SessionExpiredError,
  CaptchaRequiredError,
  RateLimitedError,
} from './sync';
// PIN state is account-scoped: the hash rides in the synced settings
// blob, and clearPinCache (pin.ts) wipes every local PIN artifact at
// sign-out and on the owner-mismatch wipe.
import { clearLocalSettings, clearTabPinWrapCopy, hasUnpushedSettings, loadLocalSettings, saveLocalSettings, syncUserSettings, tabPinWrapKeys } from './userSettings';
import { isDemoMode } from './demo';
import { MfaPromptLayer } from './MfaPrompt';
import { ensureLevel2, useMfaPrompt, dismissMfaPrompt, mfaSessionChanged, isMfaRefusal, MfaRequiredError, MfaCancelledError, mfaSessionIdentity, withMfaAwareTimeout } from './mfaStep';
import { buildDemoAuthState } from './demoAuth';
import { ConfirmModal } from './ConfirmModal';
import { seedOnboardingNotes } from './welcomeNote';
import {
  trustAwareStorage,
  tabSecrets,
  purgeOlderTabCopies,
  setTrustedDevice,
  isTrustedDevice,
} from './trustStorage';
import { wipeUntrustedLeftover } from './untrustedLeftover';
import { adoptSessionSeal, dropSessionSeal, holdSessionSeal, openSessionWith, sealedName, sealKeyCopy, sessionSealKeyFor, setSessionStorageName } from './sessionSeal';
import { holdLocalDataLock, waitForLocalDataLock, watchRestoredPage } from './localDataLock';

// How long a vault-opening path waits for another tab's start wipe before it
// fails this attempt (the request stays queued for the next one).
// Spec: docs/internal/plans/untrusted-device-memory.md (section 2.2)
const LOCAL_DATA_LOCK_WAIT_MS = 20_000;
import {
  adoptCustodyServer,
  clearEverRegistered,
  fetchChallengeStamp,
  getDeviceId,
  invokeFnWithRetry,
  registerDevice,
  revokeDevice,
  readFnErrorBody,
  isStaleTokenLinkError,
  isAuthUnreachableLinkError,
  isAuthRateLimitedLinkError,
  isMissingBearerLinkError,
  type DeviceRow,
  type FnError,
  type RegisterResult,
} from './devices';
import { clearStoredSource, detectChannel, getStoredSource } from './campaignSource';
import { clearPanelCache } from './accountPanelCache';
import {
  dropDoorsLeftBySignOut,
  removeBiometricCredential,
  removePinWrappedPhrase,
} from './biometric';
import {
  appLockArmed,
  deviceKeyKnownMissing,
  isWrappedEnvelope,
  needsDeviceRewrap,
  persistStoredPhrase,
  rewrapUnderDeviceKey,
  unwrapStoredEnvelope,
} from './phraseAtRest';
import { removeMatchingCopies, storedAccessToken } from './credentialCopies';
import {
  clearPhoneShareInbox,
  finishInterruptedSignOut,
  flushPendingShareInbox,
  markPhoneShareInboxPending,
  signOutFinishSettled,
} from './signOutFinish';
import {
  adoptLiveSignIn,
  announceSignOut,
  beginSignOutMark,
  endSignOutMark,
  holdsSignOutMark,
  signOutMarkLeft,
  endLiveSignIn,
  hasLiveSignIn,
  isLivePhrase,
  signInStamp,
  signedOutSince,
  watchSignOutsElsewhere,
  type SignInStamp,
} from './liveSignIn';
import { clearPinCache, PIN_CACHE_KEYS } from './pin';
import {
  PHRASE_STORAGE_KEY,
  OAUTH_FLAG_KEY,
  SHOW_PHRASE_ONCE_KEY,
  PHRASE_CHANGE_KEY,
  PUBKEY_OWNER_KEY,
  ownsLocalData,
  clearAccountScopedUiState,
  clearPriorAccountChoices,
  hasLocalAccountState,
  switchWouldWipe,
  readCachedAccountFlags,
  writeCachedAccountFlags,
  patchCachedCustodial,
  clearCachedAccountFlags,
  hasRecentRegistration,
  markRegistered,
  clearRegistrationMarker,
  jwtPayloadPubkey,
  jwtPayloadSessionId,
  sessionBelongsElsewhere,
  jwtPayloadAal,
  clearSupabaseAuthKeys,
  readOwnerMirror,
  writeOwnerMirror,
  readAccountFlagsMirror,
  markReplacedAccount,
  wasReplacedAccount,
  clearReplacedAccount,
  hasPendingPhraseChange,
  removePendingPhraseChange,
} from './authStorage';
import { dropProThemes, resetAppearance, setFavicons } from './theme';
import { logAuthEvent } from './authDiag';
import { checkEarlySupporter, useProStatus } from './authProStatus';
import { useCustody } from './authCustody';
import { useOAuthFlows } from './authOAuth';
import { isRefusedPhrase } from './refusedPhrases';
import { accountOAuthFetch, supabaseAuthStorageKey } from './accountOAuth';
import { setSyncPaused } from './syncPause';
import {
  clearLocalOnlyFlagsSync,
  clearNeverSynced,
  commitLocalOnlyGraduation,
  isLocalOnly,
  isLocalOnlyFor,
  isNeverSyncedFor,
  isUnsyncedLocalVault,
  markLocalOnlyVault,
  setLocalOnlyFlags,
  withBackendNetworkAllowed,
} from './localOnly';

// Only an account that changed its phrase needs the key ring, so it loads
// on demand and stays off the boot path.
const takeCachedKeyRing = (...a: Parameters<typeof import('./keyRingStore').takeCachedKeyRing>) =>
  import('./keyRingStore').then((m) => m.takeCachedKeyRing(...a));
const takeKeyRing = (...a: Parameters<typeof import('./keyRingStore').takeKeyRing>) =>
  import('./keyRingStore').then((m) => m.takeKeyRing(...a));
// The phrase change's client side: loaded when a change is made or a change
// this device did not finish is found, never by an ordinary boot.
// Spec: docs/internal/plans/phrase-change.md (section 5, 6.6)
const phraseChangeImport = () => import('./phraseChange');
// With the boot functions it uses (phraseChangeEnv.ts says why they travel this way).
async function phraseChangeModule(): Promise<Awaited<ReturnType<typeof phraseChangeImport>>> {
  const m = await phraseChangeImport();
  m.registerChangeEnv({ ...phraseChangeEnv, writeIdentityBinding });
  return m;
}

const NATIVE_MOBILE = __PN_BUILD_PLATFORM__ === 'ios' || __PN_BUILD_PLATFORM__ === 'android';

/** Take a phone's scheduled reminders off the OS (cancelDeviceReminders).
 *  Only a phone hands reminders to the OS, so no other build loads the
 *  module from here. A failure never stops the wipe that follows. */
async function cancelPhoneReminders(): Promise<void> {
  if (!NATIVE_MOBILE) return;
  try {
    const { cancelDeviceReminders } = await import('./notesView/useReminders');
    await cancelDeviceReminders();
  } catch {
    /* the module did not load: nothing of the sign-out waits on it */
  }
}

/** Empty the Smart connections index of the account that leaves
 *  (dropMeaningIndex). Loaded on demand: the module is off the boot path,
 *  and an index exists only once the notes view loaded it. */
function dropMeaningIndex(): void {
  void import('./onDeviceAi').then((m) => m.dropMeaningIndex()).catch(() => {});
}

/**
 * "Trust this device" storage model:
 *
 * The BIP-39 phrase is stored in localStorage (trusted) or sessionStorage
 * (untrusted) based on a checkbox the user ticks at sign-in, as an
 * AES-GCM envelope under a non-extractable WebCrypto key
 * (phraseAtRest.ts), with a readable fallback only where that key
 * cannot be created. This is a deliberate trade-off documented in
 * THREAT_MODEL.md: we assume a trusted device is not compromised, and
 * code running in this origin, or a forensic parser over a complete
 * profile copy, can still recover the phrase - an attacker at that
 * level could keylog it instead. Untrusted devices clear it on tab
 * close.
 *
 * When biometric unlock is enabled, the phrase is instead wrapped and the
 * device-key envelope is removed. Where the device can bind, the key is
 * never stored: a WebAuthn PRF output gives it, or the device's secure
 * hardware releases it after the biometric check. Elsewhere it is a random
 * AES-GCM key in localStorage behind a presence check only. See biometric.ts.
 */

// Same routing rule for the Supabase auth session: trusted devices keep
// it across reloads, untrusted devices drop it with the tab.
//
// Dev-only singleton: Vite HMR re-evaluates this module on every edit
// of auth.tsx or an accepted dependency, and each evaluation used to
// mint a fresh GoTrueClient plus another breadcrumb listener while the
// old ones stayed alive - the auth log caught 13 clients firing about
// 130 SIGNED_IN events in 800 ms after a hot-reload burst. Live
// duplicate clients also race each other's token refreshes, which can
// burn a rotated refresh token and kill the real session. Production
// evaluates this module exactly once, so the cache is inert there.
const hmrGlobal = globalThis as unknown as {
  __pnSupabase?: ReturnType<typeof createSupabaseClient>;
  __pnAuthDiagWired?: boolean;
};
// A sign-out or a wipe this browser began and did not end (the page closed
// in between) is finished here, before the auth library below reads a
// session and before App.tsx reads a phrase or a wrap (signOutFinish.ts,
// beta.privacynotes.app #211).
finishInterruptedSignOut();
const SERVER_URL = getServerUrl();
const SERVER_ANON_KEY = getServerAnonKey();
const AUTH_STORAGE_KEY = supabaseAuthStorageKey(SERVER_URL);
// A tab that is not trusted keeps its secrets in memory (trustStorage.ts):
// what an older version kept in sessionStorage goes from there, and the
// database such a tab left is removed when nothing can sign in from it.
// Spec: docs/internal/plans/untrusted-device-memory.md (sections 2.1, 2.2)
purgeOlderTabCopies([PHRASE_STORAGE_KEY, PHRASE_CHANGE_KEY, OAUTH_FLAG_KEY, SHOW_PHRASE_ONCE_KEY, ...PIN_CACHE_KEYS, ...tabPinWrapKeys()]);
void wipeUntrustedLeftover(AUTH_STORAGE_KEY);
watchRestoredPage();
// The session is stored sealed while the app lock is armed.
// Spec: docs/internal/specs/session-under-app-lock.md
setSessionStorageName(AUTH_STORAGE_KEY);
const supabase =
  (import.meta.env.DEV && hmrGlobal.__pnSupabase) ||
  createSupabaseClient(
    SERVER_URL,
    SERVER_ANON_KEY,
    {
      storage: trustAwareStorage,
      storageKey: AUTH_STORAGE_KEY,
      fetch: accountOAuthFetch(SERVER_URL, AUTH_STORAGE_KEY),
      // PKCE for every OAuth flow, web and native: the provider returns a
      // one-time code that only the install holding the verifier can
      // exchange, so a callback URL is worthless to anyone who did not
      // start the flow, and no token ever travels in a URL. Native pairs
      // it with the pending-sign-in gate in authOAuth.ts. The library never
      // reads the address (detectSessionInUrl stays off, the shared
      // default): the callback handlers exchange the code after broker
      // preflight.
      // Spec: docs/internal/plans/deep-link-callback-hardening.md (section 3)
      flowType: 'pkce',
    },
  );
if (import.meta.env.DEV) hmrGlobal.__pnSupabase = supabase;
// The account-switch question asks the server which account a typed phrase
// signs for, through this client, and every such question goes out with the
// anon key rather than the session. Spec: docs/internal/plans/phrase-change.md (4.6)
registerIdentityClient(supabase, SERVER_ANON_KEY || null);

// Breadcrumb every lifecycle event supabase-js emits - including the
// SIGNED_OUT that fires when a definitive refresh failure removes the
// session internally, which no app code observes otherwise. This is
// the central capture for the recurring session-expired reports; the
// call sites below add the "why" next to supabase-js's "what".
// Registered once per page, not once per module evaluation - see the
// HMR note above.
if (!hmrGlobal.__pnAuthDiagWired) {
  hmrGlobal.__pnAuthDiagWired = true;
  supabase.auth.onAuthStateChange((event, session) => {
    mfaSessionChanged(session);
    logAuthEvent(`supabase:${event}`, {
      hasSession: session !== null,
      uid: session?.user?.id?.slice(0, 8),
      pk: (session?.user?.app_metadata?.pubkey as string | undefined)?.slice(0, 8),
    });
  });
}

/**
 * How the current session was established. Drives one behaviour:
 *   - 'oauth' sessions show the recovery phrase once on first sign-in
 *     (per-device localStorage flag) so the user knows it exists and
 *     can write it down. The phrase is the only way to access data on
 *     another device - OAuth alone is identity, not key recovery.
 *
 * Note: the sign-out reminder fires for both methods. Previously
 * suppressed for OAuth on the assumption "user can always OAuth back
 * in," which was only true while the server derived their phrase from
 * a server-side secret. See docs/internal/specs/oauth-zk-fix.md.
 */
function isTransportFailure(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string; status?: number };
  const msg = e.message ?? '';
  return (
    /failed to fetch|load failed|networkerror|fetch failed|load cannot follow more than/i.test(msg) ||
    (e.name === 'AuthRetryableFetchError' && (e.status === undefined || e.status === 0))
  );
}

class NetworkSignInError extends Error {
  constructor(serverUrl: string, rawMessage: string) {
    const detail = rawMessage.trim() || 'network error';
    super(`Could not reach server at ${serverUrl} (${detail}). Check your Server URL or connection.`);
    this.name = 'NetworkSignInError';
  }
}

export type AuthMethod = 'phrase' | 'oauth';

export type AuthState =
  | { status: 'loading' }
  | { status: 'onboarding' }
  | {
      /**
       * OAuth hydration failed: the custodial lookup errored, or the
       * custodial authentication itself did. Deliberately loud - the
       * old silent fall-through offered existing users a fresh account
       * via the custody choice, which orphans their data. App.tsx
       * renders OAuthRetryScreen.
       */
      status: 'oauth_hydrate_failed';
      /** Trust choice the failed hydration ran with, reused on retry. */
      trust: boolean;
      /**
       * Set when the server refused the stored phrase to this session in a
       * way a retry cannot pass: too old a session (`sign_in_again`) or too
       * many new sessions today (`release_limit`). Only a new sign-in helps.
       */
      reason?: 'sign_in_again' | 'release_limit' | 'approval_needed' | 'approval_waiting' | 'approval_denied';
      /** For `approval_waiting`: when the wait ends (the server's time). */
      until?: string;
      /** For the approval: the short code the other device shows too. */
      code?: string;
    }
  | {
      status: 'oauth_custody_choice';
      /** Supabase access token from the OAuth session. */
      accessToken: string;
      /** Supabase auth.uid from the OAuth session. */
      authUid: string;
    }
  | {
      status: 'device_limit_reached';
      // Keep everything we need to retry registration after the user
      // revokes a device. Notably NOT the phrase in URL-addressable form
      // - this state is entirely in memory.
      method: AuthMethod;
      phrase: string;
      /** The account id. After a phrase change it is not the signing key. */
      pubkey: string;
      /** The public key the phrase signs with (identity.ts). */
      signingPubkey: string;
      encryptionKey: Uint8Array;
      signingPrivateKey: Uint8Array;
      /** Per-user device-fingerprint pepper. Spec: docs/internal/specs/device-fingerprint-hash.md (derived client-side from the seed, never sent to the server) */
      fpPepper: Uint8Array;
      deviceId: string;
      limit: number;
      devices: DeviceRow[];
      /** True when a local-only vault reached the device cap during graduation. */
      localOnly?: boolean;
    }
  | {
      /**
       * The account changed its recovery phrase on another device, and this
       * device holds an earlier one (phrase change, section 7): a write the
       * key-epoch gate refused, the heartbeat, a settings row of a later key
       * epoch, or link-pubkey `resolve` at sign-in said so. Sync is stopped
       * and nothing is wiped. App.tsx renders PhraseReplacedScreen: enter the
       * new phrase, sign in with a provider (custodial accounts), export the
       * notes on this device, or sign out. Unsynced edits stay and push once
       * the new phrase is in.
       * Spec: docs/internal/plans/phrase-change.md (2.4, section 7)
       */
      status: 'phrase_replaced';
      method: AuthMethod;
      /** The replaced phrase, held as the open vault held it: a sign-out
       *  removes its stored copy. */
      phrase: string;
      /** The account id whose data this device holds under the replaced
       *  phrase; null when the data here is not that phrase's (or there is none). */
      pubkey: string | null;
      /** The replaced phrase's sync key, which seals the export of this
       *  device's notes; null with `pubkey`. */
      encryptionKey: Uint8Array | null;
      /** The account keeps its phrase with us, so a provider sign-in brings the new one. */
      isCustodial: boolean;
    }
  | {
      status: 'authenticated';
      method: AuthMethod;
      phrase: string;
      /**
       * The account id (hex): every row, claim, device id and cache is keyed
       * on it. It is the public key of the account's FIRST phrase, so after a
       * phrase change it is not the key the phrase signs with.
       * Spec: docs/internal/plans/phrase-change.md (4.6)
       */
      pubkey: string;
      /** The public key the phrase signs with; equal to `pubkey` until a phrase change. */
      signingPubkey: string;
      encryptionKey: Uint8Array;
      signingPrivateKey: Uint8Array;
      /** Per-user device-fingerprint pepper. Spec: docs/internal/specs/device-fingerprint-hash.md (derived client-side from the seed, never sent to the server) */
      fpPepper: Uint8Array;
      /** Stable per-install device identifier for this session. */
      deviceId: string;
      /** Whether the user's pubkey is on the Pro allowlist. */
      isPro: boolean;
      /** True if the user bought Pro at the early-supporter discount. */
      isEarlySupporter: boolean;
      /** True if this user's phrase is stored server-side (custodial). */
      isCustodial: boolean;
      /** True when this vault was created locally without registering on our
       *  backend. Spec: docs/internal/specs/local-only-862.md */
      localOnly: boolean;
    };

export type OAuthProvider = 'google' | 'apple' | 'github';

/** What a phrase change came to on this device (AuthContextValue.changePhrase). */
export type PhraseChangeOutcome =
  | { ok: true; epoch: number }
  | { ok: false; reason: 'refused'; code: string }
  | { ok: false; reason: 'unknown' }
  | { ok: false; reason: 'sign_in'; error: string };

type AuthContextValue = {
  auth: AuthState;
  supabase: SupabaseClient;
  signInWithPhrase: (
    phrase: string,
    trust: boolean,
    /**
     * True ONLY when the phrase was generated seconds ago in this
     * onboarding flow. Defaults to false: every other entry point
     * (lock-screen unlock, QR sign-in, domain-move handoff) is by
     * definition an existing vault and must never seed.
     */
    freshVault?: boolean,
    /**
     * One-shot Cloudflare Turnstile token. Consumed by the web-only
     * gate on the link-pubkey call (the GoTrue `captchaToken` options
     * are also still threaded, in case Supabase Auth CAPTCHA is ever
     * re-enabled by mistake). Only web origins are ever asked for one;
     * callers without a widget (lock-screen unlock, stored-phrase boot)
     * omit it - a refused sign-in lands the user in onboarding, which
     * has the widget.
     * Spec: docs/internal/design-decisions.md (Turnstile is web-only, enforced at link-pubkey)
     */
    captchaToken?: string,
    /**
     * Whether the person signed in on this device by hand (the phrase typed
     * or scanned). Defaults to true; the lock screen's unlock and the
     * "carry on" of a stored phrase pass false, so a device the owner
     * removed is signed out instead of coming back (register-device).
     */
    byHand?: boolean,
  ) => Promise<
    | { ok: true }
    /**
     * `captchaRequired` means the server refused for want of a token,
     * not that anything is wrong with the phrase. The caller renders
     * the Turnstile widget and retries with the token it produces.
     */
    | { ok: false; error: string; captchaRequired?: boolean; phraseReplaced?: boolean; networkError?: boolean }
  >;
  /**
   * From the `phrase_replaced` state: sign in with the account's new phrase.
   * The phrase must be the current one of the account this device holds;
   * a phrase of another account answers `switch` until the caller asked
   * today's account-switch question and passes `switchConfirmed`. Older
   * tabs of this browser end before the sign-in (section 6.6). On success
   * the state goes to `authenticated` without the account-switch wipe.
   * Spec: docs/internal/plans/phrase-change.md (section 7)
   */
  adoptNewPhrase: (
    phrase: string,
    trust: boolean,
    opts?: { switchConfirmed?: boolean },
  ) => Promise<{ ok: true } | { ok: false; reason: 'invalid' | 'replaced' | 'switch' | 'failed'; error?: string }>;
  /**
   * The open vault's session and keys, for the phrase change's client calls
   * (phraseChange.ts: readChangeState, prepareChange). Null when no vault is
   * open, in the demo, or when the session is not this vault's.
   * Spec: docs/internal/plans/phrase-change.md (section 5)
   */
  phraseChangeActor: () => Promise<ChangeActor | null>;
  /** The phrase change module (phraseChange.ts), loaded on first use with
   *  the boot functions it needs registered, for the wizard's own calls. */
  loadPhraseChange: () => ReturnType<typeof phraseChangeModule>;
  /**
   * Send a prepared phrase change and move this device to the new phrase
   * (section 6.6): sync stops, the change goes out, and once the server took
   * it the replaced phrase stops being the live sign-in, the new doors land,
   * older tabs end, and the new phrase signs in. `unknown`: the answer was
   * lost and the change may have landed; `continuePhraseChange` asks again.
   * `sign_in`: the change landed and the sign-in with the new phrase failed;
   * `continuePhraseChange` tries it again. Until either ends, sync stays
   * stopped in this tab. A refusal changes nothing and sync resumes.
   */
  changePhrase: (prepared: PreparedChange, keep: KeepList, state: ChangeState) => Promise<PhraseChangeOutcome>;
  continuePhraseChange: (prepared: PreparedChange) => Promise<PhraseChangeOutcome>;
  /** The wizard is gone (closed, or unmounted by the idle re-lock) while its
   *  change is `unknown` or at `sign_in`: the tab stops waiting for it. */
  leavePhraseChange: () => void;
  /** The lock screen's half of an unfinished change (LockScreen.tsx
   *  onPendingPhraseChange): the new phrase from the record's PIN wrap, once
   *  the server confirms the change landed; null otherwise. */
  finishPhraseChangeWithPin: (pin: string) => Promise<string | null>;
  /** From the `phrase_replaced` state of a custodial account: end older tabs,
   *  then the provider sign-in, which brings the new phrase from custody. */
  adoptWithProvider: (
    provider: OAuthProvider,
  ) => Promise<{ ok: true; awaitPastedCode?: boolean } | { ok: false; error: string }>;
  adoptWithEmail: (
    email: string,
    password: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  /**
   * Authenticate the app-lock screen from this device's own data.
   *
   * Enabling app lock strips the stored phrase, so a cold start carries
   * no session and nothing to auto-restore: the unlock IS the sign-in.
   * That made a reachable server a precondition for reading notes which
   * already sit in this browser, decrypted by the phrase the PIN or
   * biometric just unwrapped. This renders them from IndexedDB and
   * leaves the caller to establish the session behind the app.
   *
   * False means there is nothing local to render, and the caller falls
   * back to the network sign-in. Same eligibility and the same revoked
   * device trade as `tryFastBoot`, which does the work.
   */
  unlockLocally: (phrase: string) => Promise<boolean>;
  /**
   * Create an encrypted vault locally on an installed app with zero backend
   * traffic (GitHub #862). Sets `localOnly` + `neverSynced`, pauses sync,
   * defaults website icons off, persists the wrapped phrase and seeds the
   * welcome note offline. Spec: docs/internal/specs/local-only-862.md (5.1)
   */
  createLocalVault: (
    phrase: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  /**
   * Register an existing local-only vault on our backend when the user turns
   * sync on or upgrades to Pro. When `enableSync` is false (Pro upgrade with
   * Sync kept off), clears `localOnly` while keeping `neverSynced` and
   * `syncPaused` true. Spec: docs/internal/specs/local-only-862.md (7)
   */
  graduateLocalVault: (opts: {
    enableSync: boolean;
  }) => Promise<{ ok: true } | { ok: false; error: string }>;
  signInWithOAuth: (
    provider: OAuthProvider
  ) => Promise<{ ok: true; awaitPastedCode?: boolean } | { ok: false; error: string }>;
  signUpWithEmail: (
    email: string,
    password: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  signInWithEmail: (
    email: string,
    password: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  /**
   * Finish a desktop sign-in from the code the person pasted back from the
   * return page. Desktop receives no callback of its own, because no desktop
   * operating system can say which application owns a custom scheme.
   * Spec: docs/internal/plans/oauth-redirect-binding-handoff.md (section 8.3)
   */
  completeDesktopOAuth: (
    code: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  /**
   * True when boot-time background revalidation hit a definitive
   * CAPTCHA rejection: the cached session is dead and silent repair is
   * impossible. NotesView shows SessionExpiredModal off this. Cleared
   * on sign-out and on any successful re-authentication. #118
   */
  revalidationExpired: boolean;
  /** keepUnsyncedNotes: preserve dirty=1 rows through the local wipe.
   * Pass it on every sign-out the user did not explicitly choose
   * (forced by the server, or a dead-end state like the device cap) -
   * a failed final flush must not cost them their unsynced notes. */
  signOut: (opts?: { keepUnsyncedNotes?: boolean }) => Promise<void>;
  /**
   * From a `device_limit_reached` state: revoke one of the existing
   * registered devices, then retry registration. On success the state
   * transitions to `authenticated`. On failure surfaces the error.
   */
  resolveDeviceLimit: (
    targetDeviceId: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Exit `device_limit_reached` reached during `graduateLocalVault`, dropping
   *  the temporary backend session and returning to the open local-only vault. */
  cancelLocalOnlyGraduation: () => void;
  /** Force a fresh local sign-out + wipe. Public so sync can trigger it on soft-revoke. */
  forceSignOut: (reason?: string) => Promise<void>;
  /** Re-check pro_pubkeys and update isPro in-place. Called after Paddle
   *  checkout, and by the background recheck (boot + focus/visibility)
   *  while the account reads free.
   *  `silent` flips Pro if the server confirms it but suppresses the
   *  "payment received, activation pending" banner - used by the
   *  browser-checkout return path, which fires whether or not the user paid.
   *  `attempts` overrides the 6x3s webhook-latency poll (the background
   *  recheck passes 1). From `device_limit_reached`, a confirmed purchase
   *  retries registration and completes the sign-in. */
  refreshProStatus: (opts?: { silent?: boolean; attempts?: number }) => Promise<void>;
  /**
   * From an `oauth_custody_choice` state: user picked custodial or
   * self-custody. Generates phrase, authenticates, and optionally
   * stores phrase server-side.
   * Spec: docs/contrib/custodial-key-spec.md (server encrypts the phrase with AES-256-GCM, key held outside the database)
   */
  completeCustodyChoice: (
    choice: 'custodial' | 'self-custody',
    /** The phrase length; only the self-custody path offers 24. */
    words?: 12 | 24,
  ) => Promise<{ ok: true; phrase: string } | { ok: false; error: string }>;
  /**
   * From an `oauth_hydrate_failed` state: re-run hydration against the
   * current Supabase session (supabase-js refreshes the token if it
   * can). A missing session cannot be retried - local sign-out, back
   * to the sign-in options.
   */
  retryOAuthHydration: (trust: boolean, opts?: { wait?: boolean }) => Promise<void>;
  /** From an `oauth_hydrate_failed` state: give up - local sign-out, back to sign-in options. */
  abandonOAuthHydration: () => Promise<void>;
  /**
   * Custodial -> self-custody. Deletes the server's copy of the phrase
   * and flips `isCustodial` to false. One-way: there is no inverse.
   *
   * Only call this after the user has seen their phrase and confirmed
   * they saved it. Once it returns, nothing on the server can recover
   * their notes.
   * Spec: docs/contrib/custodial-key-spec.md (requires an ed25519 signature over the release challenge, not just the session JWT), backlog #112
   */
  releaseCustody: () => Promise<{ ok: true } | { ok: false; error: string }>;
  /**
   * Self-custody -> custodial. Hands the server an encrypted copy of
   * the phrase and flips `isCustodial` to true.
   *
   * This GIVES the server the ability to decrypt the user's notes.
   * Only reachable from an explicit, informed user action that says so
   * plainly. Never a fallback or a repair step.
   * Spec: docs/contrib/custodial-key-spec.md (server encrypts the phrase with AES-256-GCM, key held outside the database), backlog #112
   */
  adoptCustody: () => Promise<{ ok: true } | { ok: false; error: string }>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' });
  const mfaPrompt = useMfaPrompt();

  /**
   * The account-switch question, for the two doors that cannot ask for
   * themselves. `_authenticateWithPhrase` clears the prior account's
   * data, and the OAuth flows reach it from a hook and from a callback,
   * neither of which renders anything. The provider does, so the promise
   * lives here and the flows await it.
   *
   * The phrase sign-in asks in its own component instead, because it
   * races its sign-in against a timeout that a person reading a dialog
   * would lose.
   */
  const [switchAsk, setSwitchAsk] = useState<{ resolve: (ok: boolean) => void } | null>(null);
  function askAccountSwitch(): Promise<boolean> {
    return new Promise<boolean>((resolve) => setSwitchAsk({ resolve }));
  }
  function answerAccountSwitch(ok: boolean): void {
    setSwitchAsk((pending) => {
      pending?.resolve(ok);
      return null;
    });
  }

  // Snapshot of the last known access token + authUid, kept in a ref so
  // `resolveDeviceLimit` can retry registration without re-deriving
  // everything from the phrase. Lives as long as the AuthProvider - we
  // clear it on sign-out.
  const sessionRef = useRef<{ accessToken: string; authUid: string } | null>(
    null,
  );

  // Set when boot-time background revalidation got a DEFINITIVE server
  // rejection (Auth CAPTCHA refused the tokenless session re-mint): the
  // cached session is dead and cannot be repaired silently. NotesView
  // renders SessionExpiredModal off this so the user is routed to
  // re-auth instead of sitting in an authenticated shell whose sync can
  // never work. Never set on network failures - offline stays
  // tolerated. Cleared on sign-out and on any successful re-auth. #118
  const [revalidationExpired, setRevalidationExpired] = useState(false);

  // Guard against concurrent authenticateWithPhrase calls. StrictMode
  // double-mounts the useEffect in dev, firing two calls that race
  // through link-pubkey + register-device. The second hits a unique
  // constraint violation on the devices table insert → "insert_failed".
  const authInFlight = useRef(false);
  // The stamp the running authentication took, and the account it signs in
  // once that is known. The storage listeners read it: a sign-out notice
  // older than this authentication must not cancel it, and another tab
  // taking the storage for a different account must.
  const authenticatingRef = useRef<{ stamp: SignInStamp; pubkey: string | null } | null>(null);
  // A removed device met at an automatic start (register-device answered
  // `device_revoked`): the account it went live as, once, so the sign-out
  // below runs from that live state, as a false heartbeat's does.
  const revokedAtRegister = useRef<string | null>(null);
  // Whether the handshake that parked at the device limit was a sign-in made
  // by hand; the retry from the limit screen carries it to register-device.
  const parkedByHand = useRef(true);
  useEffect(() => {
    if (auth.status !== 'authenticated' || revokedAtRegister.current !== auth.pubkey) return;
    revokedAtRegister.current = null;
    void forceSignOut('device_revoked');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth]);
  // The prior account's wipe an account switch put off at the device limit,
  // with the owner marker the switch found. The retry from the limit runs it
  // once a freed slot or a purchase registers this device.
  const pendingSwitchWipe = useRef<{ pubkey: string; priorOwner: string | null; wipe: () => Promise<void> } | null>(null);
  // Graduation options and session token for a local-only vault parked at the
  // device limit; consumed on retry registration or discarded on cancel.
  // Spec: docs/internal/specs/local-only-862.md (section 7)
  const pendingGraduation = useRef<{ pubkey: string; enableSync: boolean; createdToken: string | null } | null>(null);

  // Bumped whenever the user starts a phrase sign-in themselves (typed,
  // QR, lock-screen unlock). hydrateFromOAuthSession snapshots it on
  // entry and aborts its side effects when it changed - or when a phrase
  // handshake is running right now - so a slow OAuth hydration can never
  // stomp a sign-in the user started in the meantime. Concretely: its
  // branch-b signOut({scope:'local'}) used to land mid-handshake and
  // remove the session the handshake had just linked + registered, which
  // surfaced as "Session is missing the account link after registration"
  // on the first try (and worked on retry, because hydration had
  // finished by then).
  const userAuthGen = useRef(0);

  // Whether the vault is actually open right now, kept in a ref because the
  // native callback handler is registered once and would otherwise read a
  // status frozen at registration time.
  //
  // The native OAuth gate refuses a callback while this install is signed in,
  // so an unsolicited link can never switch a working app to another account.
  // That test used to be "a phrase is on disk", which is a proxy rather than
  // the thing: a session the library ends on its own leaves the phrase behind
  // and drops the app to the sign-in screen, and every provider button on that
  // screen was then refused in silence, for ever. Read the status instead, so
  // the refusal covers an app that IS signed in and nothing else.
  // Spec: docs/internal/plans/oauth-redirect-binding-handoff.md (section 8.8)
  const vaultOpenRef = useRef(false);
  vaultOpenRef.current =
    auth.status === 'authenticated' || auth.status === 'device_limit_reached';
  // The account that vault belongs to, for the same reason: the storage
  // listeners below are registered once.
  const openPubkeyRef = useRef<string | null>(null);
  openPubkeyRef.current =
    auth.status === 'authenticated' || auth.status === 'device_limit_reached' ? auth.pubkey : null;

  // Pending backoff for a re-mint refused on quota. One timer at a
  // time; `attempt` drives the delay and resets the moment a re-mint
  // lands. See scheduleRemintRetry.
  const remintRetry = useRef<{ attempt: number; timer: ReturnType<typeof setTimeout> | null }>({
    attempt: 0,
    timer: null,
  });

  /**
   * Disarm the pending re-mint. An unmounted provider is one reason; the
   * other two are that the account this phrase belongs to no longer owns
   * the local data, through a sign-out or through another tab taking the
   * database over, and an armed timer authenticates into it minutes later.
   */
  function cancelRemintRetry(): void {
    const r = remintRetry.current;
    if (r.timer) clearTimeout(r.timer);
    r.timer = null;
    r.attempt = 0;
  }

  // Never leave a retry armed against an unmounted provider.
  useEffect(() => () => {
    if (remintRetry.current.timer) clearTimeout(remintRetry.current.timer);
  }, []);

  /**
   * Re-run background revalidation after a quota refusal, backing off
   * each time. Nothing is surfaced to the user: the session is not
   * expired, it is unminted, so the app keeps working on local data
   * and re-mints itself once the window reopens.
   *
   * The cap is hourly, so second-scale retries would be pointless and
   * would risk holding the limiter saturated - start at a minute and
   * back off to ten. `setRemintBlocked` keeps sync's claim gate quiet
   * across the wait (plus a margin for the attempt itself), so a pass
   * firing mid-backoff cannot escalate to the re-auth prompt.
   * Spec: docs/internal/design-decisions.md (rate-limited re-mint)
   */
  function scheduleRemintRetry(phrase: string, method: AuthMethod, startedAt: SignInStamp): void {
    const REMINT_RETRY_BASE_MS = 60_000;
    const REMINT_RETRY_MAX_MS = 600_000;
    const r = remintRetry.current;
    if (r.timer) return;
    // The refusal can arrive after the person signed out, and sign-out has
    // already cancelled any timer: arming one now would sign them back in.
    // The stamp is from the start of the authentication that was refused.
    if (signedOutSince(startedAt)) return;
    const delay = Math.min(REMINT_RETRY_BASE_MS * 2 ** r.attempt, REMINT_RETRY_MAX_MS);
    r.attempt++;
    setRemintBlocked(delay + 15_000);
    console.warn(`[auth] re-mint rate limited, retrying in ${Math.round(delay / 1000)}s`);
    // Which account owns the shared storage right now. The timer fires up
    // to ten minutes from here, and in that window another tab can sign a
    // different account into this browser: authenticating then pushes that
    // account's rows under this phrase's pubkey. So the marker is read
    // again at fire time, and any change stands the retry down, including
    // a marker that appeared or was cleared - either way the local data is
    // no longer what this phrase owns. Deriving the pubkey proves the same
    // thing and costs a key derivation on a path that runs every minute.
    let ownerAtArm: string | null = null;
    try { ownerAtArm = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { /* unreadable: the compare below still holds */ }
    r.timer = setTimeout(() => {
      r.timer = null;
      let ownerNow: string | null = null;
      try { ownerNow = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { /* same fallback */ }
      if (ownerNow !== ownerAtArm || signedOutSince(startedAt)) {
        logAuthEvent('auth:remint-retry-abandoned');
        r.attempt = 0;
        setRemintBlocked(0);
        return;
      }
      void authenticateWithPhrase(phrase, method, undefined, undefined, false, undefined, startedAt, false)
        .then((ran) => {
          // `false` means the concurrency mutex swallowed the call, so
          // nothing was proven - come back round rather than treating
          // it as success.
          if (ran) {
            r.attempt = 0;
            setRemintBlocked(0);
          } else {
            scheduleRemintRetry(phrase, method, startedAt);
          }
        })
        .catch((err) => {
          if (err instanceof RateLimitedError) {
            scheduleRemintRetry(phrase, method, startedAt);
            return;
          }
          if (err instanceof PhraseReplacedError && err.status === 'retired') {
            phraseReplacedBehindVault(phrase, 'sign-in');
            return;
          }
          console.warn('[auth] re-mint retry failed:', err);
        });
    }, delay);
  }

  async function authenticateWithPhrase(
    phrase: string,
    method: AuthMethod,
    /**
     * Tri-state on purpose. `true`/`false` assert what the caller
     * knows (the OAuth hydrate and custody-choice paths do). Omitting
     * it means "unknown": the stored-phrase boot paths run on every
     * reload and have no way to tell, so they must NOT stomp a known
     * custodial session down to self-custody. Undefined resolves from
     * the cached flag, then from the JWT claim via reconcileCustody.
     */
    custodial?: boolean,
    oauthSession?: { accessToken: string; authUid: string },
    freshVault = false,
    captchaToken?: string,
    /** The stamp the caller took before its own first await. A caller with
     *  work of its own ahead of this call passes it, so a sign-out during
     *  that work still stops this authentication going live. */
    startedAt?: SignInStamp,
    /** A sign-in the person made on this device by hand: the phrase typed or
     *  scanned, a provider sign-in they started. Only then does a device the
     *  owner removed come back (register-device `reactivate`). */
    byHand?: boolean,
    /** Internal graduation options for moving a local-only vault online. */
    localOnlyOpts?: { skipPasswordRemint?: boolean; commitGraduation?: { enableSync: boolean } },
  ) {
    // Returns false when the StrictMode/concurrency mutex swallowed the
    // call, so a caller that goes on to persist something derived from
    // the authentication can tell "did not run" from "ran fine". Callers
    // that only care about the side effects can keep ignoring it.
    // Every path that opens the vault holds the local data lock first, so the
    // start wipe of another tab never runs under it, and this waits for one
    // that runs (untrustedLeftover.ts). Before the mutex: a wipe that holds
    // the lock long fails this attempt, and a retry is not "in progress".
    await signOutFinishSettled();
    if (!(await waitForLocalDataLock(LOCAL_DATA_LOCK_WAIT_MS))) {
      logAuthEvent('auth:local-data-lock-waiting');
      throw new Error(i18n.t('auth:signIn.failedUnexpectedly'));
    }
    if (authInFlight.current) return false;
    authInFlight.current = true;
    try {
      await _authenticateWithPhrase(phrase, method, custodial, oauthSession, freshVault, captchaToken, startedAt, byHand, localOnlyOpts);
      // Any successful full authentication proves the session is live
      // again - clear the boot-revalidation flag so the modal never
      // outlives the problem. #118
      setRevalidationExpired(false);
      return true;
    } finally {
      authInFlight.current = false;
      authenticatingRef.current = null;
    }
  }

  async function _authenticateWithPhrase(
    phrase: string,
    method: AuthMethod,
    /** Tri-state; see the wrapper above. */
    custodial?: boolean,
    oauthSession?: { accessToken: string; authUid: string },
    /**
     * True only when the phrase was generated seconds ago in this
     * onboarding flow (create-vault or OAuth custody choice). A fresh
     * pubkey cannot have existing server data, so the onboarding seeds
     * are inserted right here - before the app renders - instead of
     * after the first full sync round trip. Imported phrases always
     * pass false and keep the strict post-pull seed gate in NotesView.
     */
    freshVault = false,
    /** One-shot Turnstile token - see the signInWithPhrase context
     *  type for the contract. Consumed by the link-pubkey gate below
     *  (and still threaded to GoTrue as `captchaToken` for the
     *  misclick case). OAuth callers never need it: the gate exempts
     *  users carrying a real provider email. */
    captchaToken?: string,
    /** See the wrapper above. */
    startedAt?: SignInStamp,
    /** See the wrapper above. */
    byHand?: boolean,
    /** See the wrapper above. */
    localOnlyOpts?: { skipPasswordRemint?: boolean; commitGraduation?: { enableSync: boolean } },
  ) {
    // A previous sign-out (or stale-tab bailout) may have suspended
    // sync; a new authentication always re-enables it, so a failed
    // sign-out can never leave the next session unable to sync.
    resumeSync();
    // Taken before the first await, unless the caller took one earlier. A
    // revalidation or a sign-in can still be running when the person signs
    // out, and it must not go live after: the signed-out screen would turn
    // back into the open vault, and the phrase would be writable again
    // (liveSignIn.ts).
    const since = startedAt ?? signInStamp();
    authenticatingRef.current = { stamp: since, pubkey: null };
    holdSessionSeal(phrase);
    // The key that seals what this pass writes: this phrase's, or the live
    // sign-in's when this pass is not live yet (sessionSeal.ts).
    const passSealKey = sealKeyCopy();
    const goLive = async () => {
      if (adoptLiveSignIn(phrase, since)) {
        adoptSessionSeal(phrase);
        // A sign-in that goes live ends a change this tab held open: its
        // wizard may be gone (an idle re-lock), and the record stays for the
        // next start. Spec: docs/internal/plans/phrase-change.md (6.6)
        releaseChangeHold();
        return;
      }
      logAuthEvent('auth:signin-overtaken');
      await dropCreatedSession();
      sessionRef.current = null;
      // The breadcrumb above carries the reason. This text reaches a sign-in
      // screen only when another tab signs out mid-sign-in.
      throw new Error(i18n.t('auth:signIn.failedUnexpectedly'));
    };
    const seed = phraseToSeed(phrase);
    const { privateKey: signingPrivateKey, publicKey } = await deriveSigningKey(seed);
    const encryptionKey = deriveEncryptionKey(seed);
    // Spec: docs/internal/specs/device-fingerprint-hash.md (derived client-side from the seed, never sent to the server)
    const fpPepper = deriveFpPepper(seed);
    const signingPubkey = bytesToHex(publicKey);
    // The account this phrase signs in as. For every account that never
    // changed its phrase it is the phrase's own key, and a returning device,
    // a new vault and a provider session carrying that key settle it with no
    // request. Otherwise the device's record or the server answers, and a
    // replaced phrase throws here, before anything is minted or wiped.
    // `pubkey` is the account id from here on: the owner marker, the session
    // claim, the device id and every cache are keyed on it.
    // Spec: docs/internal/plans/phrase-change.md (4.3, 4.6)
    // The marker, then its IndexedDB mirror, as the wipe below reads them: a
    // phrase whose key is the account the data here belongs to asks nothing,
    // so no server answer can make a device take its own data for another
    // account's.
    let ownerHint: string | null = null;
    try { ownerHint = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { /* unread: the mirror answers */ }
    if (ownerHint === null) ownerHint = await readOwnerMirror();
    const sessionClaim = oauthSession ? jwtPayloadPubkey(oauthSession.accessToken) : null;
    const identity: SignInIdentity = await identityForSignIn({
      supabase,
      seed,
      signingPubkey,
      signingPrivateKey,
      owner: sessionClaim === signingPubkey ? signingPubkey : ownerHint,
      freshVault,
    });
    const pubkey = identity.accountId;
    authenticatingRef.current = { stamp: since, pubkey };
    // The local-data key is registered before anything here reads or writes
    // local data, not at setAuth: the fresh-vault seed writes notes before
    // the auth state exists, and those writes must already be sealable.
    // Spec: docs/internal/specs/local-at-rest.md (section 3.1)
    // A changed account's key comes with its key ring, in one step, so no
    // reader meets the new key without the ring (keyRingStore.ts): the ring
    // this device keeps opens now, else the server's once the session is
    // bound below. Until then the key this device held stays, so a sign-in
    // that fails on the way leaves every local row readable, and exportable,
    // under it. Spec: docs/internal/plans/phrase-change.md (6.1, 6.6)
    const localKey = deriveLocalDataKey(seed);
    let ringTaken = identity.epoch === 1;
    if (ringTaken) registerLocalDataKey(localKey);
    else ringTaken = await takeCachedKeyRing({ account: pubkey, epoch: identity.epoch, syncKey: encryptionKey, localKey });

    // Pubkey-owner check: if a different user's data is sitting in
    // IndexedDB, wipe it before we touch sync. Catches phrase swap
    // without signOut, OAuth swap on a shared device, and the family-
    // laptop handoff case. Without this, dirty rows from the prior
    // user push under the new pubkey on the first sync, and cached
    // blobs from imageCache / imageDedup leak across accounts.
    let priorOwner: string | null = null;
    let ownerReadFailed = false;
    try { priorOwner = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { ownerReadFailed = true; }
    // A null owner is "unknown", not "safe". Wipe on a proven mismatch,
    // and also when the owner key is absent or unreadable but
    // account-scoped local state is present - that null-owner state is
    // what let a prior account's settings blob (PIN hash, wrapped
    // phrase, folders) be adopted by the freshVault seed and pushed
    // under the new pubkey, the same class as the PIN-cache leak. The
    // hasLocalAccountState() call only runs when the owner is unknown
    // (rare: predating install or an evicted/throwing localStorage), so
    // the normal same-owner reload path never pays for it.
    const ownerUnknown = ownerReadFailed || priorOwner === null;
    let wipePrior = priorOwner !== null && priorOwner !== pubkey;
    if (!wipePrior && ownerUnknown) {
      // Before treating "unknown owner + local state" as foreign,
      // consult the IndexedDB owner mirror (authStorage.ts): it lives
      // WITH the data it vouches for, so a localStorage eviction that
      // took the marker but left the notes no longer reads as an
      // account switch. That false positive destroyed the user's own
      // wrapped phrase and unsynced rows.
      const mirror = await readOwnerMirror();
      if (mirror === pubkey) {
        logAuthEvent('auth:owner-marker-restored');
      } else if (mirror !== null) {
        wipePrior = true;
      } else {
        // No mirror (pre-v12 install or unreadable DB): the legacy
        // rule stands - unknown owner with account-scoped state
        // present wipes, because adopting a prior account's settings
        // blob is the worse failure. The mirror written below shrinks
        // this window to one boot per legacy install.
        wipePrior = (await hasLocalAccountState()) || signOutMarkLeft() !== null;
      }
    }
    /**
     * The prior account's data. Runs only once the arriving account is
     * proved: session minted, pubkey linked, device registered and the
     * live token carrying the claim.
     *
     * Two things hold the line until it runs, and either alone is
     * enough. Sync refuses to start a pass at all while suspended, and
     * the owner marker still names the PRIOR account, so `ownsLocalData`
     * refuses every push and cursor write for the arriving pubkey.
     *
     * The blob stores read that same marker before each server write,
     * to stop an instance captured by an in-flight upload spending the
     * arriving account's quota. That check is open during this window,
     * and no path reaches it: a sweep needs NotesView mounted, the boot
     * and sign-in paths have no NotesView, and the one way this state
     * arrives on a mounted app is another tab taking the marker, which
     * drops this tab to the signed-out screen and unmounts it.
     */
    const wipePriorLocalData = async () => {
      // The prior account's reminders on a phone, while the map that names
      // them exists: clearAccountScopedUiState below removes it.
      await cancelPhoneReminders();
      if (!(await clearPhoneShareInbox())) throw new Error('share_inbox_not_cleared');
      await clearLocalDatabase();
      clearLocalSettings();
      clearCachedAccountFlags();
      clearReplacedAccount();
      // Drop the settings-panel figures (device list, quota, storage
      // subs) alongside the other account-scoped caches. Keyed by pubkey
      // so a stale entry could not be read by another account anyway,
      // but leaving it would keep a signed-out account's numbers on
      // disk for no reason. See accountPanelCache.ts.
      clearPanelCache();
      // Account-scoped secret material must not survive the switch:
      // the PIN hash/salt cache (the legacy-PIN migration used to
      // adopt it into the NEW account's synced settings - a
      // cross-account PIN leak), plus the biometric- and PIN-wrapped
      // phrase blobs (they hold the PRIOR user's master phrase,
      // recoverable offline; sign-out already wipes them, so the
      // no-sign-out account switch must too).
      clearPinCache();
      removeBiometricCredential();
      removePinWrappedPhrase();
      clearAccountScopedUiState();
      clearMassDeleteState();
      // The appearance axes (light/dark, palette, text size, editor
      // width, spell check, website icons, invisibles) are device-local
      // and survive a sign-out by design - the same person coming back
      // wants their own setup. A new owner is the case they must not
      // survive: they described the previous account's taste, and the
      // palette among them can be a Pro one the arriving account has
      // not paid for.
      resetAppearance();
      // Automatic backups go with them: one account never writes into
      // another account's folder. Loaded on demand, off the boot path.
      // Spec: docs/internal/plans/auto-backup.md (section 9, Whose backups)
      // The Markdown folder too: the restore runs for whoever is signed in,
      // and would lead the arriving account to the prior one's files
      // (beta.privacynotes.app #214 item 2).
      await Promise.all([
        import('./autoBackup/runner').then((m) => m.forgetAutoBackup()).catch(() => {}),
        import('./markdownFolder/folderMemory').then((m) => m.forgetFolder()).catch(() => {}),
      ]);
      // Switches the arriving account never chose: the place on new notes,
      // and Smart connections and the other plugins, whose model would load
      // or download for it (beta #214 items 5 and 6). The Smart connections
      // index in memory is the prior account's notes (item 4).
      clearPriorAccountChoices();
      dropMeaningIndex();
      try { localStorage.removeItem('privacynotes.lastSync'); } catch { /* ignore */ }
      try { sessionStorage.removeItem('privacynotes.lastSync'); } catch { /* ignore */ }
      // The marker moves with the data it describes. A marker naming the
      // arriving account over the prior account's rows is the one state
      // that lets those rows push under the new pubkey, and a device
      // that dies between here and there wakes with a marker, a stored
      // phrase and a database that all still name the prior account,
      // which is the state a failed switch should leave behind.
      try { localStorage.setItem(PUBKEY_OWNER_KEY, pubkey); } catch { /* ignore */ }
      await writeOwnerMirror(pubkey);
      // Lift the suspension only now. The generation stays bumped, so
      // the prior account's pass remains stripped while new passes may
      // start.
      resumeSync();
    };

    if (wipePrior) {
      // A pass from the PRIOR account can be in flight right now (the
      // 30 s poll, a visibility tick). Bumping the generation strips it
      // of every remaining write: the push boundaries and the cursor
      // persist in sync.ts re-check it. Without this, that pass kept
      // pushing the old account's rows against the session this
      // authenticate is about to mint - server RLS refused each one,
      // and that refusal was the only thing containing it (2026-08-31).
      //
      // Sync stays off for the whole window in which this device holds
      // one account's rows and mints another account's session. Only
      // the wipe lifts it, so a handshake that fails anywhere below
      // leaves sync off until the next authentication's resumeSync()
      // at the top of this function. That is the safe direction: a
      // suspended sync loses nothing, and a resumed one would push the
      // prior account's rows under the arriving pubkey.
      suspendSync();
      // The registration marker belongs to the prior account's session
      // rather than to its data, so it goes now. Clearing it only forces
      // the full link and register pass below, which is what an arriving
      // account needs anyway.
      clearRegistrationMarker();
      // Drop the cached anon session - it carries the prior user's
      // app_metadata.pubkey claim until link-pubkey overwrites it.
      // Forcing a fresh sign-in below keeps the auth state coherent.
      //
      // OAuth callers are the exception: signOut({ scope: 'local' })
      // revokes the CURRENT session server-side (it hits GoTrue
      // /logout?scope=local), and we are about to reuse that session's
      // access token for link-pubkey and register-device. Current GoTrue
      // rejects tokens whose session_id no longer exists ("session_not_
      // found"), so revoking here 401s the entire OAuth onboarding. The
      // local-data wipe is sufficient for OAuth; the signOut is only
      // needed by the phrase path before it calls signInAnonymously below.
      // The method check matters as much as the param check (same class
      // as failHandshake below): an
      // OAuth-method BACKGROUND revalidation carries no oauthSession
      // param, and an owner-unknown false positive (evicted
      // PUBKEY_OWNER_KEY with the user's own IndexedDB intact) would
      // otherwise revoke the one session an OAuth user cannot re-mint.
      if (!oauthSession && method !== 'oauth') {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      }
    } else {
      // Same owner: the marker and its mirror are refreshed here, which
      // is what repairs a localStorage eviction before anything reads it.
      try { localStorage.setItem(PUBKEY_OWNER_KEY, pubkey); } catch { /* ignore */ }
      await writeOwnerMirror(pubkey);
    }

    // Resolve a valid session. OAuth callers pass their session
    // explicitly to avoid re-reading from storage (which may be empty
    // after the pubkey-owner signOut above). Phrase-based callers fall
    // back to signInAnonymously as before.
    // True only when THIS pass created the session (password re-mint or
    // anonymous mint). failHandshake keys off it: a half-linked fresh
    // mint may be dropped for a clean retry, a cached session that was
    // healthy before this pass must never die to a transient handshake
    // failure.
    let mintedThisPass = false;
    let authUid: string | undefined;
    let accessToken: string | undefined;
    // The auth user behind that session as last read. It says whether the
    // link below can attach the phrase credential, which decides how the
    // session continues after the link.
    let linkedUser: { email?: string | null; is_anonymous?: boolean } | undefined;
    // Every session this pass creates: a mint, or the password grant after
    // the link. Recorded at creation, never re-read, because a session read
    // back later can be one another tab signed in meanwhile.
    let createdSession: string | null = null;
    let createdToken: string | null = null;
    // A session this pass created can land after a sign-out swept the auth
    // keys, and it would stay on disk with this account's claim: it opens
    // no note, but it can still delete or overwrite the account's rows. It
    // is revoked by its own token, so a session another tab installs during
    // that request is never the one that goes, and it is removed here only
    // while it is still the stored one. One this pass merely read was the
    // sign-out's to end.
    const revokeCreatedSession = async () => {
      if (!createdSession || !createdToken) return;
      await supabase.auth.admin.signOut(createdToken, 'local').catch(() => {});
      await removeMatchingCopies(AUTH_STORAGE_KEY, (value) => {
        try {
          return mfaSessionIdentity(JSON.parse(value)) === createdSession;
        } catch {
          return false;
        }
      });
      // A session this pass created under an armed lock was stored sealed,
      // under this phrase's key (sessionSeal.ts).
      const passKeys = [sessionSealKeyFor(phrase), passSealKey].filter((k): k is Uint8Array => k !== null);
      if (passKeys.length) {
        await removeMatchingCopies(sealedName(AUTH_STORAGE_KEY), (value) => {
          try {
            const opened = passKeys.map((k) => openSessionWith(AUTH_STORAGE_KEY, value, k)).find((v) => v !== null) ?? null;
            return opened !== null && mfaSessionIdentity(JSON.parse(opened)) === createdSession;
          } catch {
            return false;
          }
        });
      }
    };
    const dropCreatedSession = async () => {
      // A phrase on disk means a sign-in after the sign-out, perhaps in
      // another tab, and that sign-in may be using this very session.
      if (trustAwareStorage.getItem(PHRASE_STORAGE_KEY)) return;
      await revokeCreatedSession();
    };

    // A refresh that failed on the network answers no session, and auth-js
    // keeps the stored one for its next try. When that stored session passed
    // a two-factor code for this vault, a mint would put an unverified one in
    // its place and ask for the code again. A network failure is no verdict
    // on it, so the pass fails as any offline pass does: this answers the
    // error to throw, or null when a mint may go ahead. A stored session of
    // another vault, or one that never passed a code, does not stop a mint.
    // tests/authHandlers.test.ts (a verified two-factor session survives the handshake)
    const verifiedSessionKept = (readError: { name?: string; message?: string } | null): Error | null => {
      if (readError?.name !== 'AuthRetryableFetchError') return null;
      const stored = trustAwareStorage.getItem(AUTH_STORAGE_KEY);
      const storedToken = stored ? storedAccessToken(stored) : null;
      if (!storedToken || jwtPayloadAal(storedToken) !== 'aal2' || jwtPayloadPubkey(storedToken) !== pubkey) return null;
      logAuthEvent('auth:verified-session-kept');
      return new Error(`Sign-in failed: ${readError.message}`);
    };

    // A token the server refuses can still belong to a live session: auth-js
    // judges expiry by the device clock, so on a device whose clock runs
    // behind it never refreshes and getUser() sends a token the server
    // already refuses (403 bad_jwt). One forced refresh, which ignores the
    // clock, keeps the session, its two-factor level and its server row.
    // 'kept': the session is this vault's and is now the one to link.
    // 'refused': the server said no to the refresh too, a verdict.
    // 'unsettled': no verdict (network, 429, a refresh auth-js discarded, or
    // storage now holding another session, perhaps another tab's sign-in):
    // nothing is adopted and nothing is signed out.
    // tests/authHandlers.test.ts (refreshes a token the server refuses)
    const refreshRefusedToken = async (
      status: number,
      cachedUserId: string,
      cachedToken: string,
    ): Promise<'kept' | 'refused' | 'unsettled'> => {
      // A refusal concerns the token it was about. When storage holds
      // another one by then (another tab signed in meanwhile), the sign-out
      // that follows a refusal would revoke that healthy session instead.
      const refusedFor = (token: string): 'refused' | 'unsettled' => {
        const stored = trustAwareStorage.getItem(AUTH_STORAGE_KEY);
        const storedToken = stored ? storedAccessToken(stored) : null;
        return storedToken && storedToken !== token ? 'unsettled' : 'refused';
      };
      try {
        const refreshed = await supabase.auth.refreshSession();
        if (refreshed.error) {
          const refreshStatus = (refreshed.error as { status?: number }).status;
          const refused =
            refreshed.error.name === 'AuthSessionMissingError' ||
            (refreshed.error.name === 'AuthApiError' &&
              (refreshStatus === 400 || refreshStatus === 401 || refreshStatus === 403));
          return refused ? refusedFor(cachedToken) : 'unsettled';
        }
        const session = refreshed.data?.session;
        if (!session?.access_token || session.user?.id !== cachedUserId || sessionBelongsElsewhere(session, pubkey)) {
          return 'unsettled';
        }
        const { data: again, error: againError } = await supabase.auth.getUser();
        const againStatus = (againError as { status?: number } | null)?.status;
        if (againError?.name === 'AuthApiError' && (againStatus === 401 || againStatus === 403)) {
          return refusedFor(session.access_token);
        }
        logAuthEvent('auth:getUser-refused-refreshed', { status, recheck: againError?.name ?? 'ok' });
        // A recheck that never reached the server is no verdict on the
        // session the refresh just returned, as the unreachable branch below.
        authUid = session.user.id;
        accessToken = session.access_token;
        linkedUser = !againError && again.user?.id === session.user.id ? again.user : session.user;
        return 'kept';
      } catch {
        return 'unsettled';
      }
    };

    if (oauthSession) {
      // Trust the caller - session was already validated by getUser()
      // in hydrateFromOAuthSession or completeCustodyChoice.
      authUid = oauthSession.authUid;
      accessToken = oauthSession.accessToken;
    } else {
      const cached = await supabase.auth.getSession();
      if (cached.data.session && sessionBelongsElsewhere(cached.data.session, pubkey)) {
        // Another account's login, typically a provider login whose
        // two-factor prompt was dismissed. Linking through it would bind
        // this vault to that account, so it ends and a session is minted
        // from the phrase below. The OAuth method gets the same check: its
        // flag is set only after its own link, so its own session carries
        // the claim, and without one the boot stops at "session lost".
        logAuthEvent('auth:foreign-session-dropped');
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      } else if (cached.data.session) {
        // Validate the cached session is still live server-side (user may
        // have been deleted via dashboard purge, etc).
        const { data: userCheck, error: userCheckError } =
          await supabase.auth.getUser();
        const checkStatus = (userCheckError as { status?: number } | null)
          ?.status;
        if (!userCheckError && userCheck.user?.id) {
          authUid = userCheck.user.id;
          accessToken = cached.data.session.access_token;
          linkedUser = userCheck.user;
        } else if (userCheckError?.name === 'AuthSessionMissingError') {
          // The session vanished between getSession and getUser (a
          // concurrent sign-out or wipe won the race - seen when HMR
          // revalidations overlap). Nothing left to revoke; fall
          // through to the no-session handling below.
          logAuthEvent('auth:getUser-session-missing');
        } else if (
          userCheckError?.name === 'AuthApiError' &&
          (checkStatus === 401 || checkStatus === 403)
        ) {
          const outcome = await refreshRefusedToken(
            checkStatus,
            cached.data.session.user.id,
            cached.data.session.access_token,
          );
          if (outcome === 'unsettled') {
            // No verdict either way: fail this attempt as an offline pass
            // does, keep whatever storage holds, and let the next one ask.
            logAuthEvent('auth:getUser-refused-unsettled', { status: checkStatus });
            throw new Error('Sign-in failed: the session could not be checked.');
          }
          if (outcome === 'refused') {
            // The ONLY branch that may destroy a session: an explicit
            // server "no" (user purged via dashboard, session revoked,
            // banned). Allowlisted on purpose - the wipe used to be the
            // catch-all else, and a review confirmed
            // that a 429 (AuthApiError, not retryable in auth-js 2.112)
            // and an unparseable proxy page (AuthUnknownError) landed
            // here and destroyed healthy sessions.
            logAuthEvent('auth:getUser-failed', {
              name: userCheckError.name,
              status: checkStatus,
              code: (userCheckError as { code?: string } | null)?.code,
              message: userCheckError.message,
            });
            await supabase.auth.signOut({ scope: 'local' });
          }
        } else {
          // Everything else - network failure, 5xx, 429 rate limit,
          // unparseable response - is not a verdict on the session,
          // the same discipline sync's claim gate documents. Proceed
          // on the cached session: every later call has its own
          // failure handling, and a genuinely dead session escalates
          // through the claim gate instead. The catch-all used to be
          // the wipe, which destroyed a healthy session on a transient
          // NetworkError - breadcrumb-proven on 2026-08-25.
          logAuthEvent('auth:getUser-unreachable', {
            name: userCheckError?.name,
            status: checkStatus,
            message: userCheckError?.message,
          });
          authUid = cached.data.session.user.id;
          accessToken = cached.data.session.access_token;
          linkedUser = cached.data.session.user;
        }
      } else {
        logAuthEvent('auth:no-cached-session', {
          name: cached.error?.name,
          message: cached.error?.message,
        });
        const kept = verifiedSessionKept(cached.error);
        if (kept) throw kept;
      }
    }

    // Mint a provably-fresh session from the phrase. Returning users take
    // the password grant against the credential link-pubkey attached on a
    // previous handshake (one request, no new auth user, and the roomy
    // password-grant cap instead of the tight per-IP anonymous one);
    // genuinely new accounts, accounts predating the credential, and the
    // provider-toggle-off window fall through to an anonymous mint. Throws
    // on a definitive refusal (captcha, rate limit, or an unexpected GoTrue
    // error) rather than returning a session; callers set mintedThisPass on
    // the result. Reused by the stale-token retry in the link step below.
    // Spec: docs/internal/design-decisions.md (phrase-derived auth credential)
    const remintSession = async (): Promise<{ authUid: string; accessToken: string; user: typeof linkedUser }> => {
      if (!freshVault && !localOnlyOpts?.skipPasswordRemint) {
        // Skipped when the caller KNOWS the vault is brand new: the
        // credential cannot exist yet, so the grant would be a guaranteed
        // 400.
        const { data: pwData, error: pwError } =
          await supabase.auth.signInWithPassword({
            email: authEmailForPubkey(pubkey),
            password: deriveAuthPassword(seed),
            ...(captchaToken ? { options: { captchaToken } } : {}),
          });
        if (!pwError && pwData.session?.user?.id && pwData.session.access_token) {
          return {
            authUid: pwData.session.user.id,
            accessToken: pwData.session.access_token,
            user: pwData.session.user,
          };
        }
        const pwCode =
          (pwError as { code?: string; error_code?: string } | null)?.code ??
          (pwError as { error_code?: string } | null)?.error_code ??
          '';
        const isInvalidCreds =
          pwCode === 'invalid_credentials' ||
          (!pwCode && pwError?.name === 'AuthApiError' && /invalid login credentials/i.test(pwError?.message ?? ''));
        // Same taxonomy as the anonymous path below, same reasons.
        if (pwCode === 'captcha_failed' || /captcha/i.test(pwError?.message ?? '')) {
          throw new CaptchaRequiredError();
        }
        if (isRateLimitError(pwError)) {
          throw new RateLimitedError(
            `Sign-in failed: ${pwError?.message ?? 'rate limit reached'}`,
          );
        }
        // Fall through to the anonymous mint ONLY when the server said the
        // credential does not work here: not attached yet
        // (invalid_credentials) or the provider toggle is off
        // (email_provider_disabled). Every other failure - network down,
        // banned user, GoTrue surprise - throws, because an anonymous retry
        // would either fail identically (offline) or paper over a state that
        // should surface (a banned user must not quietly re-enter through a
        // fresh anonymous identity).
        if (!isInvalidCreds && pwCode !== 'email_provider_disabled') {
          if (isTransportFailure(pwError)) {
            throw new NetworkSignInError(SERVER_URL, pwError?.message ?? 'network error');
          }
          throw new Error(
            `Sign-in failed: ${pwError?.message ?? 'no session returned'}`,
          );
        }
        // The credential is refused. A phrase its account replaced, or the
        // phrase of an account deleted after a change, never gets an account
        // of its own, so the server is asked before an anonymous user exists
        // (once: the answer is remembered for a minute).
        // Spec: docs/internal/plans/phrase-change.md (4.3)
        // No answer (a blip, a 503) is today's path: the anonymous mint, and
        // link-pubkey refuses a replaced key there. Failing here instead would
        // cost a legacy account with no stored credential its re-mint and
        // buy no security.
        if (isInvalidCreds && identity.source === 'own') {
          const answer = await resolveSigningKey(supabase, signingPubkey, signingPrivateKey);
          if (answer?.status === 'retired' || answer?.status === 'deleted') throw new PhraseReplacedError(answer.status);
          if (answer?.status === 'current') throw new Error('Sign-in failed: the account of this phrase is not the one this device holds.');
        }
        // The record of a phrase this device adopted outlives a later change
        // made elsewhere: the account changed its phrase again, and the
        // server says so the same way.
        // A retired phrase keeps its record: it still signed for this account,
        // and the screen of a replaced phrase finds the account's notes by it.
        // A deleted account takes it.
        if (isInvalidCreds && identity.source === 'record') {
          const answer = await resolveSigningKey(supabase, signingPubkey, signingPrivateKey);
          if (answer?.status === 'retired' || answer?.status === 'deleted') {
            if (answer.status === 'deleted') await clearIdentityBinding();
            throw new PhraseReplacedError(answer.status);
          }
        }
      }

      const { data: signInData, error: signInError } =
        await supabase.auth.signInAnonymously(
          captchaToken ? { options: { captchaToken } } : undefined,
        );
      if (
        signInError ||
        !signInData.session?.user?.id ||
        !signInData.session.access_token
      ) {
        // A CAPTCHA rejection is a definitive server response (never a
        // network failure): with Attack Protection enforced, a tokenless
        // re-mint is refused and only an interactive, widget-bearing
        // sign-in can recover. Throw the sync layer's SessionExpiredError
        // so callers can tell "needs re-auth" from "offline" (#118).
        const code = (signInError as { code?: string } | null)?.code ?? '';
        if (code === 'captcha_failed' || /captcha/i.test(signInError?.message ?? '')) {
          // CaptchaRequiredError extends SessionExpiredError, so the
          // background-revalidation branch keeps treating this as "needs
          // re-auth" exactly as before. The sign-in screen narrows to the
          // subtype to mount the Turnstile widget instead of a dead end.
          // (GoTrue only answers this when the dashboard CAPTCHA toggle is
          // misclicked on - the real gate lives in link-pubkey below.)
          throw new CaptchaRequiredError();
        }
        // A quota refusal is a definitive "not now", never a definitive
        // "no" - RateLimitedError's doc in sync.ts carries the taxonomy.
        // Its own class so the background caller can back off and retry
        // instead of demoting the session to the re-auth prompt.
        if (isRateLimitError(signInError)) {
          throw new RateLimitedError(
            `Sign-in failed: ${signInError?.message ?? 'rate limit reached'}`,
          );
        }
        if (isTransportFailure(signInError)) {
          throw new NetworkSignInError(SERVER_URL, signInError?.message ?? 'network error');
        }
        throw new Error(
          `Sign-in failed: ${signInError?.message ?? 'no session returned'}`,
        );
      }
      return {
        authUid: signInData.session.user.id,
        accessToken: signInData.session.access_token,
        user: signInData.session.user,
      };
    };

    if (!authUid || !accessToken) {
      // OAuth must never fall through to anonymous sign-in. If we got
      // here with method === 'oauth', the OAuth session was lost -
      // creating an anonymous user would bind the pubkey to the wrong
      // uid and silently break custodial phrase storage (#131).
      if (method === 'oauth') {
        logAuthEvent('auth:oauth-session-lost');
        throw new Error(
          'OAuth session lost before pubkey link. Please sign in again.',
        );
      }
      const minted = await remintSession();
      authUid = minted.authUid;
      accessToken = minted.accessToken;
      linkedUser = minted.user;
      mintedThisPass = true;
      createdSession = mfaSessionIdentity({ access_token: minted.accessToken, user: { id: minted.authUid } });
      createdToken = minted.accessToken;
    }

    const deviceId = getDeviceId(pubkey);

    // Any failure past this point leaves a half-completed handshake:
    // the session may exist but carry no usable pubkey link, and the
    // device may already be registered. If that state survives into a
    // retry, the user ends up "authenticated" with a session RLS
    // rejects - a vault that can never sync until browser data is
    // cleared. Reset the retry-relevant state so the next attempt
    // starts from a clean session and a full link + register pass.
    const failHandshake = async (err: Error): Promise<never> => {
      clearRegistrationMarker();
      // Phrase path only: drop the (possibly poisoned) anon session.
      // OAuth sessions must never be revoked here - see the pubkey-
      // owner wipe comment above for why signOut({scope:'local'})
      // would 401 the whole OAuth onboarding. The method check matters
      // as much as the param check: an OAuth-method BACKGROUND
      // revalidation carries no oauthSession param, so the param alone
      // let a transient link/register failure wipe a healthy OAuth
      // session - the same self-inflicted modal as the getUser wipe
      // above (2026-08-25). Only the phrase path can hold an anon
      // session, so only the phrase path may drop one - and only a
      // session MINTED THIS PASS: a cached session that was healthy
      // before this handshake began must survive a transient link or
      // register failure (the claim gate makes a claimless session
      // harmless, and the next revalidation repairs the link on the
      // same session). It goes by its own token,
      // never as whatever session is stored now, which on a trusted device
      // can be one another tab signed in meanwhile.
      if (!oauthSession && method !== 'oauth' && mintedThisPass) {
        await revokeCreatedSession();
        sessionRef.current = null;
      }
      throw err;
    };

    // Fast path: skip link-pubkey + refreshSession for returning users
    // whose JWT already carries the correct pubkey claim. link-pubkey is
    // idempotent (re-writes the same value) and refreshSession would
    // return a JWT with the same claim - both are redundant here.
    // Security: getUser() already validated the session server-side,
    // register-device still runs its own ed25519 challenge, and RLS
    // policies see the existing JWT claim. No auth boundary is weakened.
    //
    // The fast path only applies while the registration marker is
    // fresh: without a marker (first sign-in, a cleared marker after a
    // failed handshake, or an RLS rejection observed by sync) the full
    // link runs even if the JWT claim looks right, so a claim/link
    // divergence server-side gets repaired instead of trusted.
    const jwtPubkey = jwtPayloadPubkey(accessToken);
    const needsLink = jwtPubkey !== pubkey || !hasRecentRegistration(pubkey, deviceId);

    if (needsLink) {
      // Sign `link:<uid>` with ed25519 private key. The edge function verifies
      // the signature, then writes pubkey into app_metadata (the only claim
      // RLS trusts - user_metadata is user-writable).
      //
      // Two attempts on purpose, covering the two ways this call fails
      // with a healthy-looking client (auth-session-audit section 8):
      //
      // 1. STALE TOKEN. When getUser was unreachable above we adopted the
      //    cached session's access token WITHOUT a server check (a
      //    transient error is not a verdict).
      //    That token can be dead server-side - its session revoked by a
      //    rotation-reuse, a sign-out in another tab, or an admin - while
      //    still unexpired locally, so getSession hands it over and only
      //    link-pubkey's own getUser catches it, returning 401 "invalid or
      //    expired JWT". The same answer comes for a token the session has
      //    already moved past: getUser above refreshes an expired token
      //    after the read this pass captured, and a token can expire during
      //    the retries. So the session is read again first. A newer token
      //    of this vault is the device's own session, possibly one that
      //    passed a two-factor code, and the link retries ONCE with it.
      //    Only a token that comes back unchanged, or no session, is the
      //    dead one: then mint a provably-fresh session from the phrase
      //    and retry the link ONCE. Phrase-only: OAuth never reaches the
      //    cached-adopt branch and must never be re-minted anonymously.
      //
      // 2. FRESH TOKEN, TRANSIENT SERVER REFUSAL. A token minted THIS
      //    pass cannot be stale, so a 401 on it is the auth backend
      //    misfiring (a platform-side JWT rejection, seen in
      //    production), and a 503
      //    `auth_unreachable` is the function saying it could not reach
      //    auth at all. Re-minting cannot help and burns the tight
      //    anonymous cap; retry the SAME token once after a short pause.
      //
      // One extra attempt total, then the failure is real and surfaces.
      let linkError: FnError | null = null;
      let linkBody: unknown = null;
      // The credential the link attaches, which the stamped text also signs.
      const linkCredential = method === 'oauth' ? null : deriveAuthPassword(seed);
      for (let attempt = 0; attempt < 2; attempt++) {
        // The server's stamp for this token, which the signature ends in and
        // the function takes for two minutes. Asked again on every
        // attempt, with the token that attempt links with. The stamp call
        // verifies the token as the link does, so its refusal (a dead token, a
        // rate limit, a removed header) goes through the same handling below.
        // Spec: docs/internal/plans/challenge-expiry.md (section 3.3)
        // A null stamp is a function before the stamp, which takes the old
        // `link:<uid>`: the app signs that, so a deploy after the app breaks
        // no sign-in.
        let stamp: string | null = null;
        let stampFailure: { fnError?: FnError; fnBody?: unknown; message?: string } | null = null;
        try {
          stamp = await fetchChallengeStamp(supabase, 'link-pubkey', accessToken, true);
        } catch (err) {
          stampFailure = err as { fnError?: FnError; fnBody?: unknown; message?: string };
        }
        const signature = stampFailure ? null
          : await signLinkChallenge(signingPrivateKey, authUid, stamp === null ? undefined : { stamp, authPassword: linkCredential });

        // Pass Authorization header explicitly to avoid auth-state race.
        // Phrase sessions ride the credential along with the link, so the
        // server can attach it to this auth user and every FUTURE re-mint
        // becomes a password grant instead of a fresh anonymous user. The
        // server only acts on it for anonymous, email-less users, so an
        // already-credentialed user re-linking is a no-op and OAuth
        // sessions (which never send it) are untouchable either way.
        // Spec: docs/internal/design-decisions.md (phrase-derived auth credential)
        const linkResult = !signature ? {
          data: null,
          error: stampFailure?.fnError ?? new Error(stampFailure?.message ?? 'link-pubkey failed: stamp_unavailable'),
        } : await invokeFnWithRetry(supabase, 'link-pubkey', {
          body: {
            pubkey,
            signature: bytesToHex(signature),
            ...(stamp === null ? {} : { stamp }),
            ...(linkCredential === null ? {} : { authPassword: linkCredential }),
            ...(captchaToken ? { captchaToken } : {}),
            // Attribution, ONLY on a brand-new vault. link-pubkey runs on
            // every sign-in (the returning-device self-heal, the 24h
            // marker refresh), so sending these unconditionally would tag
            // months-old accounts as fresh arrivals and corrupt every
            // cohort number. freshVault is true only when the phrase was
            // generated seconds ago in this onboarding flow.
            // Spec: docs/internal/plans/partner-attribution.md (section 6e)
            ...(freshVault
              ? { channel: detectChannel(), ...(getStoredSource() ? { source: getStoredSource() } : {}) }
              : {}),
          },
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        linkError = (linkResult.error as FnError | null) ?? null;
        if (!linkError) break;
        // A refused stamp call's body was read once already.
        linkBody = stampFailure ? (stampFailure.fnBody ?? null) : await readFnErrorBody(linkError);
        if (attempt > 0) break;
        // The stamp aged past its two minutes on a slow link: nothing was
        // written, and the next attempt asks for a new one.
        if ((linkBody as { error?: unknown } | null)?.error === 'stamp_invalid') continue;
        const staleVerdict = isStaleTokenLinkError(linkError, linkBody);
        if (staleVerdict && !mintedThisPass && method !== 'oauth') {
          // Failure shape 1. A session that moved on since the capture is
          // retried as it is; a refresh that failed on the network keeps a
          // verified session of this vault (verifiedSessionKept).
          // tests/authHandlers.test.ts (a verified two-factor session survives the handshake)
          const current = await supabase.auth.getSession();
          const now = current.data.session;
          if (now && now.access_token !== accessToken && !sessionBelongsElsewhere(now, pubkey)) {
            logAuthEvent('auth:link-stale-token-moved-on');
            authUid = now.user.id;
            accessToken = now.access_token;
            linkedUser = now.user;
            continue;
          }
          const kept = verifiedSessionKept(current.error);
          if (kept) return failHandshake(kept);
          // The cached token is dead server-side. Re-mint from the phrase
          // and retry with a token we KNOW is live; register below then
          // rides the same fresh session.
          logAuthEvent('auth:link-stale-token-remint');
          const minted = await remintSession();
          authUid = minted.authUid;
          accessToken = minted.accessToken;
          linkedUser = minted.user;
          mintedThisPass = true;
          createdSession = mfaSessionIdentity({ access_token: minted.accessToken, user: { id: minted.authUid } });
          createdToken = minted.accessToken;
          continue;
        }
        // A rate limit is the one refusal that must NOT be retried: the
        // backend reached us and asked for less traffic, so another attempt
        // a second later spends more of the same allowance and delays the
        // moment it clears.
        if (isAuthRateLimitedLinkError(linkError, linkBody)) break;
        if (staleVerdict || isAuthUnreachableLinkError(linkError, linkBody)) {
          // Failure shape 2: the token cannot be stale (fresh mint or
          // OAuth), so the refusal is the auth backend misfiring. Same
          // token, one more try.
          logAuthEvent('auth:link-transient-retry', {
            status: linkError.context?.status,
          });
          await new Promise((resolve) => setTimeout(resolve, 1200));
          continue;
        }
        break;
      }
      if (linkError) {
        // The web-only Turnstile gate refused: no token, or a spent or
        // invalid one. Deliberately NOT failHandshake - the session stays
        // cached, so the retry that carries a fresh token resumes at the
        // cached-session path above and re-invokes only this link instead
        // of minting a second anonymous user against the per-IP cap.
        // Spec: docs/internal/design-decisions.md (Turnstile is web-only, enforced at link-pubkey)
        const fnCode = (linkBody as { error?: string } | null)?.error;
        if (fnCode === 'captcha_required' || fnCode === 'captcha_failed') {
          throw new CaptchaRequiredError();
        }
        // Admin flipped the abuse-watchdog kill switch: new phrase
        // links are refused server-side. Readable copy instead of the
        // raw function error - onboarding shows this string as-is.
        if (fnCode === 'signups_paused') {
          return failHandshake(new Error(i18n.t('auth:signIn.signupsPaused')));
        }
        // The server refuses phrases that are printed in public. A current
        // client stops these before the network; this reaches a person when
        // the server list is newer than the client's.
        if (fnCode === 'phrase_refused') {
          return failHandshake(new Error(i18n.t('auth:signIn.publicPhrase')));
        }
        // A provider login with no note but a live device (beta #181 item 2):
        // the app offered a new phrase, and the server keeps the key the
        // device holds. The raw function error told the person nothing.
        if (fnCode === 'account_key_in_use') {
          return failHandshake(new Error(i18n.t('auth:signIn.accountKeyInUse')));
        }
        // Same treatment as the pause above: the raw function error says
        // nothing a person can act on, and waiting is the whole answer.
        if (fnCode === 'auth_rate_limited') {
          logAuthEvent('auth:link-rate-limited');
          return failHandshake(new Error(i18n.t('auth:signIn.rateLimited')));
        }
        // The link call carried no Authorization header, which this client
        // cannot do: it sets one explicitly, from a token already proven
        // non-empty. Something on the device or the network removed it, and
        // a content filter with HTTPS filtering is the known cause.
        //
        // Neither failHandshake nor a retry fits. The session is healthy, so
        // dropping it only spends another anonymous mint against the per-IP
        // cap, and enough attempts turn the real cause into a rate-limit
        // message that points somewhere else. The registration marker still
        // has to go: leaving a fresh one lets the next attempt take the fast
        // path and skip the very link that is failing, which reads as a
        // signed-in app that never syncs.
        // Spec: docs/internal/design-decisions.md (a filter that removes the Authorization header)
        if (isMissingBearerLinkError(linkError, linkBody)) {
          logAuthEvent('auth:link-bearer-stripped');
          clearRegistrationMarker();
          throw new Error(i18n.t('auth:signIn.authHeaderStripped'));
        }
        if (isMfaRefusal(linkBody)) {
          clearRegistrationMarker();
          throw new MfaRequiredError();
        }
        const detail = linkBody ? `${linkError.message} - ${JSON.stringify(linkBody)}` : linkError.message;
        return failHandshake(new Error(`link-pubkey failed: ${detail}`));
      }

      // The two words reached the server (or this was not a signup).
      // Either way this tab is done carrying them, and the promise is
      // that nothing durable is left on the app host.
      if (freshVault) clearStoredSource();

      // Pick up the new claim. The linked auth user decides how:
      // - No credential yet (anonymous, no email, or unknown): the link
      //   can attach one, which SETS A PASSWORD on this auth user, and
      //   GoTrue revokes the user's refresh tokens on any password change
      //   - the anonymous session this handshake is holding dies with it.
      //   refreshSession() then comes back "Refresh Token Not Found"
      //   (broke every first-attach boot in live testing), so mint the
      //   post-link session with the credential itself. When the attach
      //   did NOT take (old function still deployed, provider toggle off,
      //   or the email already lives on another auth user), the grant
      //   fails or signs in to the auth user that holds the credential; a
      //   failed grant leaves the refreshSession() fallback, and this
      //   session's refresh token was never revoked.
      // - Credential already held: the link sets no password, so this
      //   session goes on. A grant would replace it with a new session at
      //   the first assurance level and ask a two-factor user for a code
      //   on every daily link. It is kept as it is when its token already
      //   carries this vault's claim, and refreshed when it does not.
      // - OAuth: no credential, no password change, plain refresh.
      // Spec: docs/internal/design-decisions.md (phrase-derived auth credential)
      // tests/authHandlers.test.ts (a verified two-factor session survives the handshake)
      const holdsCredential = Boolean(linkedUser?.email) || linkedUser?.is_anonymous === false;
      let sessionEstablished = false;
      if (method !== 'oauth' && !oauthSession) {
        if (!holdsCredential) {
          const { data: postLink, error: postLinkErr } =
            await supabase.auth.signInWithPassword({
              email: authEmailForPubkey(pubkey),
              password: deriveAuthPassword(seed),
            });
          if (!postLinkErr && postLink.session?.access_token) {
            accessToken = postLink.session.access_token;
            authUid = postLink.session.user.id;
            sessionEstablished = true;
            createdSession = mfaSessionIdentity(postLink.session);
            createdToken = postLink.session.access_token;
          }
        } else if (jwtPayloadPubkey(accessToken) === pubkey) {
          sessionEstablished = true;
        }
      }
      if (!sessionEstablished) {
        const { error: refreshError } = await supabase.auth.refreshSession();
        if (refreshError) return failHandshake(new Error(`Session refresh failed: ${refreshError.message}`));

        // The refreshed session has a new access token - use that for the
        // device-registration call (and stash it for any future retry).
        const { data: refreshed } = await supabase.auth.getSession();
        accessToken = refreshed.session?.access_token ?? accessToken;
      }
    }

    // Verify once the session is final: a password grant above creates an
    // AAL1 token. Never route a pending/dismissed challenge through the
    // cleanup in failHandshake. tests/mfaIntegration.test.ts.
    try {
      await ensureLevel2(supabase, { allowLocalUse: vaultOpenRef.current, background: vaultOpenRef.current });
    } catch (err) {
      // A sign-out dismisses the prompt, and the session this pass created
      // before it would otherwise stay behind.
      if (signedOutSince(since)) await dropCreatedSession();
      throw err;
    }
    const verifiedSession = (await supabase.auth.getSession()).data.session;
    if (!verifiedSession || jwtPayloadPubkey(verifiedSession.access_token) !== pubkey) {
      throw new MfaCancelledError();
    }
    accessToken = verifiedSession.access_token;
    authUid = verifiedSession.user.id;
    sessionRef.current = { accessToken, authUid };

    // A changed account writes only from a session that proved its current
    // signing key (the key-epoch write gate); a refresh keeps the binding.
    // Every account that never changed its phrase has nothing to bind and
    // makes no request for it. Spec: docs/internal/plans/phrase-change.md (4.4)
    if (identity.epoch >= 2) {
      const sessionId = jwtPayloadSessionId(accessToken);
      try {
        if (!sessionId) throw new Error('bind-session failed: the session carries no id');
        await bindSessionEpoch(supabase, { accessToken, authUid, sessionId, accountId: pubkey }, signingPrivateKey, identity.epoch);
      } catch (err) {
        // A record the server no longer stands behind goes, and so does any
        // remembered answer, so the next sign-in asks again instead of trusting either.
        if (err instanceof BindRefusedError) {
          forgetResolveAnswers();
          if (identity.source === 'record') await clearIdentityBinding();
        }
        return failHandshake(err as Error);
      }
    }
    // The ring the server gives a bound session, when this device keeps none.
    // A ring that does not open fails the handshake with nothing swapped.
    if (!ringTaken) {
      try {
        await takeKeyRing({ supabase, account: pubkey, epoch: identity.epoch, syncKey: encryptionKey, localKey });
      } catch (err) {
        return failHandshake(err as Error);
      }
    }
    // This device held the account's data under a phrase the account
    // replaced, met the change, and now proved the new one (section 7). Its
    // biometric record and its PIN wrap hold the replaced phrase, and opening
    // either would only sign that phrase in again, so both go, as in
    // adoptWithProvider. The account's PIN wrap arrives with the settings
    // row at the first pass (syncPinWrap).
    // Spec: docs/internal/plans/phrase-change.md (6.5, section 7)
    // Only on a device that met the change for this account: a lost record
    // alone also gives a server identity, and its biometric record can wrap
    // the current phrase. Any sign-in of the account that gets this far
    // proved its current phrase, so the mark goes with it either way.
    if (wasReplacedAccount(pubkey)) {
      if (identity.source === 'server' && !wipePrior && ownerHint === pubkey) {
        logAuthEvent('auth:phrase-adopted', { epoch: identity.epoch });
        removeBiometricCredential();
        removePinWrappedPhrase();
      }
      clearReplacedAccount();
    }

    // Register this device. For free-tier users past the 2-device limit
    // this comes back with the current device list so we can park in
    // the `device_limit_reached` state and let the user choose.
    //
    // Throttled: when this (pubkey, deviceId) registered successfully in
    // the last 24 h AND cached account flags exist, skip the edge
    // function entirely and reuse the cached Pro flags. See
    // DEVICE_REGISTERED_KEY above for why this is safe.
    const throttledFlags = hasRecentRegistration(pubkey, deviceId)
      ? readCachedAccountFlags(pubkey)
      : null;

    let isPro: boolean;
    let earlySup: boolean;

    if (throttledFlags) {
      isPro = throttledFlags.isPro;
      earlySup = throttledFlags.isEarlySupporter;
    } else {
      let registerResult: RegisterResult;
      try {
        registerResult = await registerDevice({
          supabase,
          accessToken,
          authUid,
          pubkey,
          signingPrivateKey,
          fpPepper,
          reactivate: byHand === true,
        });
      } catch (err) {
        if (isMfaRefusal(err) || (err as Error).message === 'register-device failed: mfa_required') throw new MfaRequiredError();
        return failHandshake(new Error(
          `Device registration failed: ${(err as Error).message}`,
        ));
      }

      if (registerResult.status === 'limit_reached') {
        parkedByHand.current = byHand === true;
        await goLive();
        // The prior account's data stays until this device registers, which
        // from here happens only in doRetryRegistrationFromLimit.
        pendingSwitchWipe.current = wipePrior ? { pubkey, priorOwner, wipe: wipePriorLocalData } : null;
        pendingGraduation.current = localOnlyOpts?.commitGraduation
          ? { pubkey, enableSync: localOnlyOpts.commitGraduation.enableSync, createdToken }
          : null;
        setAuth({
          status: 'device_limit_reached',
          method,
          phrase,
          pubkey,
          signingPubkey,
          encryptionKey,
          signingPrivateKey,
          fpPepper,
          deviceId,
          limit: registerResult.limit,
          devices: registerResult.devices,
          ...(localOnlyOpts?.commitGraduation ? { localOnly: true } : {}),
        });
        return;
      }

      // Registration succeeding does NOT prove this session can pass
      // RLS: register-device authenticates via its own ed25519
      // challenge, not the JWT pubkey claim. Assert the live session
      // actually carries the claim before declaring the vault healthy -
      // a mismatch here is exactly the "registered but every write
      // 401s" state a half-linked retry used to produce.
      const live = await supabase.auth.getSession();
      const liveToken = live.data.session?.access_token;
      if (!liveToken || jwtPayloadPubkey(liveToken) !== pubkey) {
        return failHandshake(new Error(
          'Session is missing the account link after registration. Please try again.',
        ));
      }

      if (registerResult.status === 'revoked') {
        if (localOnlyOpts?.commitGraduation) {
          return failHandshake(new Error('Device registration failed: device_revoked'));
        }
        // The owner removed this device, and this start was not a sign-in made
        // on it by hand. It goes live only so the removed-device sign-out can
        // run as a false heartbeat runs it, with the unsynced notes kept
        // (the effect on revokedAtRegister below).
        const cached = readCachedAccountFlags(pubkey);
        isPro = cached?.isPro ?? false;
        earlySup = cached?.isEarlySupporter ?? false;
        revokedAtRegister.current = pubkey;
      } else {
        markRegistered(pubkey, deviceId);
        isPro = registerResult.isPro;
        // A fresh server answer, never the cached flags: a refunded account
        // loses the Pro theme it had picked.
        if (!isPro) dropProThemes();
        earlySup = isPro ? await checkEarlySupporter(supabase) : false;
      }
    }

    // The arriving account is proved, so this is where the prior one's
    // data goes. It runs before the fresh-vault seed below, which the
    // wipe would otherwise take with it.
    if (wipePrior) await wipePriorLocalData();
    else if (!(await flushPendingShareInbox())) {
      return failHandshake(new Error('share_inbox_not_cleared'));
    }
    // The device keeps what the server said about this phrase, sealed under
    // the phrase's own local key, so its next boot knows the account without
    // asking. bind-session above verified this phrase's signature under the
    // account's current key. Spec: docs/internal/plans/phrase-change.md (4.6)
    if (identity.source === 'server') await writeIdentityBinding(seed, identity);

    // Fresh vault: seed the onboarding notes NOW, before setAuth, so
    // NotesView's very first Dexie read already contains them - no
    // empty-vault stare while the first sync round trip (two edge
    // functions + several REST calls) completes. Safe because a
    // freshly generated pubkey cannot have existing server data; the
    // strict post-pull gate in NotesView remains the path for imported
    // phrases and the backstop if this fails (welcomeNoteSeeded stays
    // false then). A real account gets no example medication and no
    // starter factors: those are the demo's (GitHub #708).
    if (freshVault) {
      try {
        // Before the sign-in goes live, so the settings writes carry its
        // stamp and a sign-out meanwhile refuses them.
        await seedOnboardingNotes(pubkey, since);
        saveLocalSettings({ ...loadLocalSettings(), welcomeNoteSeeded: true }, since);
      } catch (err) {
        console.warn('[auth] fresh-vault seed failed (sync gate will retry):', err);
      }
    }

    // Custody: an explicit argument wins (the caller just made or just
    // read the decision). Otherwise carry the cached answer forward -
    // the stored-phrase boot paths pass nothing and would otherwise
    // demote a custodial session to self-custody on every reload,
    // hiding the "switch to self-custody" action from exactly the
    // users it exists for. reconcileCustody corrects both against the
    // JWT claim once a session is available.
    const resolvedCustodial =
      custodial ?? readCachedAccountFlags(pubkey)?.isCustodial ?? false;

    await goLive();
    // Atomically clear localOnly (and neverSynced + syncPaused when turning
    // sync on) before publishing the registered AuthState, while still inside
    // withBackendNetworkAllowed so React effects firing on the state change
    // see the settled flags. Spec: docs/internal/specs/local-only-862.md (7)
    pendingGraduation.current = null;
    if (localOnlyOpts?.commitGraduation) {
      await commitLocalOnlyGraduation(localOnlyOpts.commitGraduation.enableSync);
      if (localOnlyOpts.commitGraduation.enableSync) setSyncPaused(false);
    } else if (isLocalOnly()) {
      await commitLocalOnlyGraduation(true);
    }
    // Refresh the fast-boot cache so the next reload can render
    // immediately with up-to-date flags.
    writeCachedAccountFlags({
      pubkey,
      isPro,
      isEarlySupporter: earlySup,
      isCustodial: resolvedCustodial,
    });
    setAuth({
      status: 'authenticated',
      method,
      phrase,
      pubkey,
      signingPubkey,
      encryptionKey,
      signingPrivateKey,
      fpPepper,
      deviceId,
      isPro,
      isEarlySupporter: earlySup,
      isCustodial: resolvedCustodial,
      localOnly: false,
    });
  }

  /**
   * Local-first fast boot. For a returning trusted user whose notes are
   * already in IndexedDB, derive the keys from the stored phrase and mark
   * the session authenticated WITHOUT waiting for any network call. The
   * full auth path (session validation, register-device, fresh Pro flags)
   * still runs in the background and updates the state when it lands.
   *
   * Eligibility (all must hold, otherwise fall back to the slow path):
   *   - PUBKEY_OWNER_KEY matches the derived pubkey (same account owns
   *     the local IndexedDB - no cross-account leak possible)
   *   - cached account flags exist for that pubkey (written on the last
   *     successful server registration)
   *   - IndexedDB actually has notes (a wiped DB means a full pull is
   *     needed anyway, so the loading state is honest)
   *
   * Security: identical to the offline case that already exists - the
   * notes are on disk and the phrase decrypts them locally. A revoked
   * device is still caught by the heartbeat on the first sync and gets
   * force-signed-out; it just sees its own local data a moment sooner.
   *
   * Returns true if the fast boot rendered an authenticated state.
   */
  async function tryFastBoot(phrase: string, method: AuthMethod, startedAt?: SignInStamp): Promise<boolean> {
    // Same rule as _authenticateWithPhrase: no going live after a sign-out.
    // The boot passes the stamp it took before opening the envelope.
    const since = startedAt ?? signInStamp();
    try {
      await signOutFinishSettled();
      // As authenticateWithPhrase: the vault opens under the local data lock,
      // and a wipe that holds it long sends the boot to the full sign-in.
      if (!(await waitForLocalDataLock(LOCAL_DATA_LOCK_WAIT_MS))) return false;
      // The phrase opens the session the app lock sealed (sessionSeal.ts).
      holdSessionSeal(phrase);
      const seed = phraseToSeed(phrase);
      const { privateKey: signingPrivateKey, publicKey } = await deriveSigningKey(seed);
      const encryptionKey = deriveEncryptionKey(seed);
      const fpPepper = deriveFpPepper(seed);
      const signingPubkey = bytesToHex(publicKey);
      // Offline, as this whole path is: this device's record of a phrase
      // change, else the phrase's own key. The owner checks below compare
      // the account id. Spec: docs/internal/plans/phrase-change.md (4.6)
      const identity = (await readIdentityBinding(seed, signingPubkey)) ?? ownIdentity(signingPubkey);
      const pubkey = identity.accountId;
      // A changed account opens only with the key ring this device keeps,
      // installed with its key in one step (keyRingStore.ts); without one the
      // full sign-in takes it from the server. Spec: docs/internal/plans/phrase-change.md (6.1)
      const localKey = deriveLocalDataKey(seed);
      if (identity.epoch === 1) {
        registerLocalDataKey(localKey);
      } else if (!(await takeCachedKeyRing({ account: pubkey, epoch: identity.epoch, syncKey: encryptionKey, localKey }))) {
        logAuthEvent('auth:fast-boot-no-key-ring');
        return false;
      }

      let owner: string | null = null;
      let ownerReadFailed = false;
      try { owner = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { ownerReadFailed = true; }
      if (owner === null || ownerReadFailed) {
        // No marker, but that is not the same as no owner. Safari and
        // iOS clear localStorage after seven days without a visit and
        // leave Dexie alone, so the notes outlive the thing that says
        // whose they are. The mirror lives WITH the data it vouches
        // for, which is why wipePrior already trusts it for the far
        // more destructive call. Both absent still reads as unknown,
        // and unknown never boots.
        const mirror = await readOwnerMirror();
        if (mirror !== pubkey) return false;
        logAuthEvent('auth:fast-boot-owner-from-mirror');
      } else if (owner !== pubkey) {
        // A marker naming somebody else is a real answer, not a gap.
        return false;
      }

      // Same eviction, same fallback: these two gates share a storage
      // area, so mirroring one without the other would still strand
      // the boot on the network path.
      const cached = readCachedAccountFlags(pubkey) ?? (await readAccountFlagsMirror(pubkey));
      if (!cached) {
        // Ownership is settled by this point, so these notes are
        // certainly this user's and only the Pro answer is missing -
        // which an install whose flags predate the mirror loses to the
        // same eviction. Refusing the boot over that trades "your notes
        // are unreachable" for "your Pro badge is a few seconds late",
        // which is the wrong way round. The handshake writes the real
        // answer when it lands, and reconcileCustody fixes custody off
        // the JWT claim.
        logAuthEvent('auth:fast-boot-flags-defaulted');
      }
      const flags = cached ?? { pubkey, isPro: false, isEarlySupporter: false };

      const localOnly = await isLocalOnlyFor(pubkey);
      const neverSynced = localOnly || (await isNeverSyncedFor(pubkey));

      const localCount = await db.notes.count();
      if (localCount === 0 && !neverSynced) {
        // The one exit that genuinely has nothing to show. The boot
        // path's demote reads this as the only reason fast boot ever
        // declines, so say it in the log rather than leaving the next
        // reader to infer it.
        logAuthEvent('auth:fast-boot-no-local-notes');
        return false;
      }

      if (!(await flushPendingShareInbox())) {
        return false;
      }

      if (!adoptLiveSignIn(phrase, since)) {
        logAuthEvent('auth:signin-overtaken');
        return false;
      }
      adoptSessionSeal(phrase);
      releaseChangeHold();
      // Repair localStorage flags from Dexie mirrors before setAuth so a
      // localStorage eviction cannot open the transport gate or unpause sync.
      if (neverSynced) {
        if (localOnly) clearSupabaseAuthKeys();
        try { localStorage.setItem(PUBKEY_OWNER_KEY, pubkey); } catch { /* ignore */ }
        setLocalOnlyFlags(localOnly ? { localOnly: true, neverSynced: true } : { neverSynced: true });
        setSyncPaused(true);
        try {
          if (localStorage.getItem('privacynotes.favicons') === null) setFavicons(false);
        } catch { /* ignore */ }
      }
      setAuth({
        status: 'authenticated',
        method,
        phrase,
        pubkey,
        signingPubkey,
        encryptionKey,
        signingPrivateKey,
        fpPepper,
        deviceId: getDeviceId(pubkey),
        isPro: flags.isPro,
        isEarlySupporter: flags.isEarlySupporter,
        // Carry the cached answer. Absent (flags written before the
        // field existed) reads as self-custody, and reconcileCustody
        // corrects it from the JWT claim a moment later.
        isCustodial: flags.isCustodial === true,
        localOnly,
      });
      return true;
    } catch (err) {
      console.warn('[auth] fast boot failed, falling back to full auth:', err);
      return false;
    }
  }

  /**
   * The app-lock screen's local door. See the context type for why it
   * exists; `tryFastBoot` above owns the eligibility rules and the
   * security reasoning, and this adds only the breadcrumb, so a report
   * of "the lock let me in with no network" names its own cause.
   */
  async function unlockLocally(phrase: string): Promise<boolean> {
    const booted = await tryFastBoot(phrase, 'phrase');
    logAuthEvent(booted ? 'auth:applock-local-unlock' : 'auth:applock-local-unlock-unavailable');
    return booted;
  }

  async function verifiedDeviceSession(pubkey: string) {
    await ensureLevel2(supabase, { allowLocalUse: vaultOpenRef.current });
    const live = (await supabase.auth.getSession()).data.session;
    if (!live || jwtPayloadPubkey(live.access_token) !== pubkey) throw new MfaCancelledError();
    const session = { accessToken: live.access_token, authUid: live.user.id };
    sessionRef.current = session;
    return session;
  }

  async function resolveDeviceLimit(
    targetDeviceId: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const target = authStateRef?.current ?? auth;
    if (target.status !== 'device_limit_reached') {
      return { ok: false, error: 'No pending device-limit state.' };
    }
    const session = sessionRef.current;
    if (!session) {
      return { ok: false, error: 'Session token unavailable; sign in again.' };
    }

    const run = async (): Promise<{ ok: true } | { ok: false; error: string }> => {
      try {
        const verified = await verifiedDeviceSession(target.pubkey);
        await revokeDevice({
          supabase,
          accessToken: verified.accessToken,
          authUid: verified.authUid,
          account: target.pubkey,
          signingPrivateKey: target.signingPrivateKey,
          targetDeviceId,
        });
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
      return retryRegistrationFromLimit();
    };
    return target.localOnly || isLocalOnly() ? withBackendNetworkAllowed(run) : run();
  }

  /**
   * Re-run device registration from the `device_limit_reached` state and,
   * on success, complete the interrupted sign-in. Two callers: after a
   * revoke frees a slot (resolveDeviceLimit) and after a Pro purchase
   * lifts the cap entirely (refreshProStatus).
   *
   * Single-flight: the purchase path can fire twice off one OS focus
   * event (billing.ts refreshOnReturn plus the background recheck
   * below), and concurrent registerDevice calls race the server's
   * insert into a unique-constraint 500. Concurrent callers share one
   * attempt. Worst case for a revoke-then-retry joining a pre-revoke
   * attempt is a stale "Limit still reached" result, which the modal
   * already handles by re-surfacing the list.
   */
  const limitRetryInFlight = useRef<
    Promise<{ ok: true } | { ok: false; error: string }> | null
  >(null);
  function retryRegistrationFromLimit(): Promise<
    { ok: true } | { ok: false; error: string }
  > {
    if (limitRetryInFlight.current) return limitRetryInFlight.current;
    const run = doRetryRegistrationFromLimit().finally(() => {
      limitRetryInFlight.current = null;
    });
    limitRetryInFlight.current = run;
    return run;
  }

  async function doRetryRegistrationFromLimit(): Promise<
    { ok: true } | { ok: false; error: string }
  > {
    const target = authStateRef?.current ?? auth;
    if (target.status !== 'device_limit_reached') {
      return { ok: false, error: 'No pending device-limit state.' };
    }
    const session = sessionRef.current;
    if (!session) {
      return { ok: false, error: 'Session token unavailable; sign in again.' };
    }
    const stillAtLimit = () => {
      const cur = authStateRef?.current ?? auth;
      return cur.status === 'device_limit_reached' && cur.pubkey === target.pubkey;
    };

    const run = async (): Promise<{ ok: true } | { ok: false; error: string }> => {
      try {
        const verified = await verifiedDeviceSession(target.pubkey);
        if (!stillAtLimit() || !isLivePhrase(target.phrase)) {
          return { ok: false, error: 'No pending device-limit state.' };
        }
        const retry = await registerDevice({
          supabase,
          accessToken: verified.accessToken,
          authUid: verified.authUid,
          pubkey: target.pubkey,
          signingPrivateKey: target.signingPrivateKey,
          fpPepper: target.fpPepper,
          reactivate: parkedByHand.current,
        });
        if (!stillAtLimit()) {
          return { ok: false, error: 'No pending device-limit state.' };
        }

        // The owner removed this device meanwhile, and the sign-in that parked
        // here was not made by hand: the removed-device sign-out, from here.
        if (retry.status === 'revoked') {
          if (target.localOnly || pendingGraduation.current?.pubkey === target.pubkey) {
            cancelLocalOnlyGraduation();
            return { ok: false, error: 'Device registration failed: device_revoked' };
          }
          await forceSignOut('device_revoked');
          return { ok: false, error: '' };
        }

        // Both setAuth calls below are functional updates guarded on the
        // device-limit state still standing for this pubkey: the register
        // call above awaited, and the user may have signed out (or a
        // concurrent caller may have resolved the limit) meanwhile - an
        // unguarded write would resurrect the dismissed state.
        if (retry.status === 'limit_reached') {
          // Shouldn't happen (a slot was just freed or the cap was just
          // lifted), but if it does - re-surface the new list so the UI
          // stays consistent.
          setAuth((prev) =>
            prev.status === 'device_limit_reached' && prev.pubkey === target.pubkey
              ? {
                  status: 'device_limit_reached',
                  method: target.method,
                  phrase: target.phrase,
                  pubkey: target.pubkey,
                  signingPubkey: target.signingPubkey,
                  encryptionKey: target.encryptionKey,
                  signingPrivateKey: target.signingPrivateKey,
                  fpPepper: target.fpPepper,
                  deviceId: target.deviceId,
                  limit: retry.limit,
                  devices: retry.devices,
                  ...(target.localOnly ? { localOnly: true } : {}),
                }
              : prev,
          );
          return { ok: false, error: 'Limit still reached. Try again.' };
        }

        // A sign-out, here or in another tab, or another account taking the
        // storage ended this sign-in during the requests above: the screen this
        // would open is gone, and the storage is not this account's.
        if (!stillAtLimit() || !isLivePhrase(target.phrase)) {
          return { ok: false, error: 'No pending device-limit state.' };
        }
        // The switch into this account met the limit and kept the prior
        // account's data. The device is registered now, so that data goes
        // before the vault opens over rows its key cannot read, with sync off.
        // A switch another tab finished meanwhile left only sync to turn on.
        const pending = pendingSwitchWipe.current;
        if (pending?.pubkey === target.pubkey) {
          let owner: string | null = null;
          try { owner = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { /* unreadable: the unknown owner a switch can find */ }
          if (owner === pending.priorOwner) await pending.wipe();
          else {
            if (!(await flushPendingShareInbox())) {
              return { ok: false, error: 'share_inbox_not_cleared' };
            }
            resumeSync();
          }
          pendingSwitchWipe.current = null;
          if (!stillAtLimit() || !isLivePhrase(target.phrase)) {
            return { ok: false, error: 'No pending device-limit state.' };
          }
        } else {
          if (!(await flushPendingShareInbox())) {
            return { ok: false, error: 'share_inbox_not_cleared' };
          }
          if (!stillAtLimit() || !isLivePhrase(target.phrase)) {
            return { ok: false, error: 'No pending device-limit state.' };
          }
        }

        const earlySup2 = retry.isPro ? await checkEarlySupporter(supabase) : false;
        if (!stillAtLimit() || !isLivePhrase(target.phrase)) {
          return { ok: false, error: 'No pending device-limit state.' };
        }
        const grad = pendingGraduation.current;
        if (target.localOnly) {
          if (grad?.pubkey !== target.pubkey) {
            return { ok: false, error: 'No pending device-limit state.' };
          }
          pendingGraduation.current = null;
          await commitLocalOnlyGraduation(grad.enableSync);
          if (!stillAtLimit() || !isLivePhrase(target.phrase)) {
            const cur = authStateRef?.current ?? auth;
            if (cur.status === 'authenticated' && cur.localOnly && cur.pubkey === target.pubkey) {
              await markLocalOnlyVault(target.pubkey);
            }
            return { ok: false, error: 'No pending device-limit state.' };
          }
          if (grad.enableSync) setSyncPaused(false);
        } else if (isLocalOnly()) {
          await commitLocalOnlyGraduation(true);
          if (!stillAtLimit() || !isLivePhrase(target.phrase)) {
            return { ok: false, error: 'No pending device-limit state.' };
          }
        }
        markRegistered(target.pubkey, target.deviceId);
        // A custodial OAuth user can hit the device limit like anyone
        // else, so carry the cached answer rather than assuming.
        const custodial2 = readCachedAccountFlags(target.pubkey)?.isCustodial === true;
        writeCachedAccountFlags({
          pubkey: target.pubkey,
          isPro: retry.isPro,
          isEarlySupporter: earlySup2,
          isCustodial: custodial2,
        });
        setAuth((prev) =>
          prev.status === 'device_limit_reached' && prev.pubkey === target.pubkey
            ? {
                status: 'authenticated',
                method: target.method,
                phrase: target.phrase,
                pubkey: target.pubkey,
                signingPubkey: target.signingPubkey,
                encryptionKey: target.encryptionKey,
                signingPrivateKey: target.signingPrivateKey,
                fpPepper: target.fpPepper,
                deviceId: target.deviceId,
                isPro: retry.isPro,
                isEarlySupporter: earlySup2,
                isCustodial: custodial2,
                localOnly: false,
              }
            : prev,
        );
        return { ok: true };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    };
    return target.localOnly || isLocalOnly() ? withBackendNetworkAllowed(run) : run();
  }

  // On mount:
  //   1. If a valid phrase is in trust-aware storage, auto-auth with it
  //      (method = 'phrase'). Covers anonymous users and returning
  //      OAuth users on the same device.
  //   2. Otherwise, check for an existing Supabase OAuth session -
  //      happens after a Google/Apple redirect lands back in the app.
  //      If found, hand off to hydrateFromOAuthSession which either
  //      (a) generates a fresh phrase client-side for new OAuth users,
  //      or (b) routes existing OAuth users to phrase entry because
  //      their keys live only on their devices, not on the server.
  //   3. Fall through to onboarding.
  //
  // Reads sessionStorage first, then localStorage (trust-aware).
  useEffect(() => {
    // Everything this boot authenticates goes live only if no sign-out
    // began after this line (liveSignIn.ts).
    let bootStamp = signInStamp();
    // Demo mode: skip all auth, storage, and OAuth handling. Derive
    // ephemeral keys from a fixed phrase, seed sample content into the
    // throwaway demo DB, and mark the session authenticated. No network,
    // no account, no persisted secrets. See demo.ts.
    if (isDemoMode()) {
      void (async () => {
        try {
          const demo = await buildDemoAuthState();
          // Live like any sign-in, so the demo's app lock switch-off can put
          // the phrase back in the demo bucket.
          if (demo.status === 'authenticated') adoptLiveSignIn(demo.phrase, signInStamp());
          setAuth(demo);
        } catch (err) {
          console.error('Demo init failed:', err);
          setAuth({ status: 'onboarding' });
        }
      })();
      return;
    }

    if (handleWebOAuthCallback()) return;
    const stored = trustAwareStorage.getItem(PHRASE_STORAGE_KEY);
    // The stored value is a wrapped envelope (phraseAtRest.ts), or
    // legacy plaintext on an install that predates the wrap. Presence
    // plus shape decides the restore path SYNCHRONOUSLY - the envelope
    // itself only opens inside the async block below, and everything
    // that must not wait for it (the demo short-circuit above, the
    // OAuth listener in the else branch) already ran or never runs on
    // this path.
    if (stored && (isWrappedEnvelope(stored) || isValidPhrase(stored))) {
      // We tag the session as 'phrase' here by default. An OAuth-origin
      // session stashes a companion flag when it seeds the phrase, so
      // we can recover the method across reloads.
      const method: AuthMethod =
        trustAwareStorage.getItem(OAUTH_FLAG_KEY) === '1' ? 'oauth' : 'phrase';
      void (async () => {
        // Open the at-rest envelope first. A legacy plaintext value is
        // used as-is and re-persisted as an envelope in the background
        // (the overwrite lands in the same slot, so the persist IS the
        // migration). An envelope that will not open - the wrap key
        // was cleared out from under it - demotes to sign-in, where
        // re-entering the phrase repairs everything; nothing else is
        // wiped (a storage hiccup is not a verdict, session audit
        // section 0).
        let phrase: string;
        // A phrase change this device sent and did not finish (a reload
        // between the server's answer and the new phrase's sign-in): once
        // the server confirms it landed, the new phrase replaces the stored
        // one before anything signs in. Spec: docs/internal/plans/phrase-change.md (6.6)
        const changed = hasPendingPhraseChange()
          ? await phraseChangeModule()
            .then((m) => m.finishPendingPhraseChange(supabase, { writeStoredPhrase: true }))
            .catch(() => null)
          : null;
        if (changed) {
          phrase = changed;
          // Older tabs of this browser still hold the replaced phrase: the
          // notice ends them, and this boot goes on under a stamp taken
          // after it, as the changing tab does (6.6).
          announceSignOut();
          bootStamp = signInStamp();
        } else if (isWrappedEnvelope(stored)) {
          const opened = await unwrapStoredEnvelope(stored, { interactive: true });
          if (!opened || !isValidPhrase(opened)) {
            logAuthEvent('auth:boot-demoted', { name: 'PhraseUnwrapFailed' });
            setAuth({ status: 'onboarding' });
            return;
          }
          phrase = opened;
          if (needsDeviceRewrap(stored) && !(await deviceKeyKnownMissing())) {
            // An envelope under the browser key in an app: it moves under
            // the device key where this device has one, only over the value
            // read here. This install's own sign-in, as the plaintext
            // rewrap below.
            // Spec: docs/internal/plans/device-bound-phrase-key.md (section 4)
            adoptLiveSignIn(phrase, bootStamp);
            logAuthEvent('auth:phrase-persisted', { by: 'boot-device-rewrap' });
            void rewrapUnderDeviceKey(phrase, stored);
          }
        } else {
          phrase = stored;
          // This install's own sign-in, read off its disk, so the rewrap
          // into an envelope may write it.
          adoptLiveSignIn(phrase, bootStamp);
          logAuthEvent('auth:phrase-persisted', { by: 'boot-rewrap' });
          void persistStoredPhrase(stored);
        }

        // Local-first: render the authenticated app from IndexedDB
        // immediately when eligible. See tryFastBoot for the criteria.
        const fastBooted = await tryFastBoot(phrase, method, bootStamp);

        // Full auth still runs - as the blocking path when fast boot was
        // not possible, or as background revalidation when it was. It
        // refreshes the session, registers the device and updates Pro
        // flags (or transitions to device_limit_reached) when it lands.
        if (fastBooted) {
          // Unsynced local vaults stay 100% offline on boot: never revalidate
          // against the server while Sync stays off. Spec: docs/internal/specs/local-only-862.md (5.2)
          if (isUnsyncedLocalVault()) return;
          authenticateWithPhrase(phrase, method, undefined, undefined, false, undefined, bootStamp, false).catch((err) => {
            // The account replaced this phrase: the vault fast boot opened
            // gives way to the screen that asks for the new one.
            if (err instanceof PhraseReplacedError && err.status === 'retired') {
              phraseReplacedBehindVault(phrase, 'sign-in');
              return;
            }
            // A CAPTCHA rejection is a definitive server "no" - the dead
            // session cannot be re-minted without the widget, and sync's
            // own auth detection never fires (with no session at all,
            // supabase-js falls back to the anon key, whose errors don't
            // look like JWT problems). Surface the re-auth modal. #118
            // Checked before SessionExpiredError purely for reading
            // order - the two classes are unrelated on purpose, so
            // that a quota refusal can never reach the re-auth prompt.
            if (err instanceof RateLimitedError) {
              scheduleRemintRetry(phrase, method, bootStamp);
              return;
            }
            if (err instanceof SessionExpiredError) {
              setRevalidationExpired(true);
              return;
            }
            // Any other background failure must NOT demote the session:
            // this is exactly the offline case, and the local data is
            // the user's own. Sync surfaces session problems through its
            // own error paths (SessionExpiredModal, sync error banner).
            console.warn('[auth] background revalidation failed:', err);
          });
          return;
        }

        // Race against a 15-second timeout so a hanging network call
        // (VPN, flaky mobile data, Cloudflare block) doesn't trap the
        // user on the loading screen indefinitely.
        const AUTH_TIMEOUT_MS = 15_000;
        withMfaAwareTimeout(
          authenticateWithPhrase(phrase, method, undefined, undefined, false, undefined, bootStamp, false),
          AUTH_TIMEOUT_MS,
          () => { throw new Error('Auth timed out - network may be unreachable.'); },
        ).catch(async (err) => {
          console.error('Auto sign-in failed:', err);
          // The account replaced this phrase. Not the sign-in screen: that
          // would offer a fresh start beside this device's own notes.
          if (err instanceof PhraseReplacedError && err.status === 'retired' && (await enterPhraseReplacedFor(phrase, method, bootStamp))) {
            return;
          }
          // Same taxonomy as the fast-boot branch above (session audit
          // 2026-08-25): a rate limit is "not now", never "sign in
          // again" - arm the backoff so the session re-mints by itself
          // once the cap clears. The onboarding demote still runs, and
          // by this point it is the honest answer: fast boot declined,
          // which now means either no notes on this device or an owner
          // neither the marker nor the db.kv mirror could name. The
          // second is unknowable rather than empty, and rendering it
          // would hand one account another's notes. Its own breadcrumb
          // says which happened.
          if (err instanceof RateLimitedError) {
            scheduleRemintRetry(phrase, method, bootStamp);
          }
          logAuthEvent('auth:boot-demoted', {
            name: (err as Error | null)?.name,
            message: (err as Error | null)?.message,
          });
          setAuth({ status: 'onboarding' });
        });
      })();
      return;
    }

    const unregisterOAuthListener = registerOAuthListener();
    return () => {
      unregisterOAuthListener();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * `freshVault` must be passed explicitly by the caller that knows the
   * phrase was just generated (Onboarding's create flow). It used to be
   * inferred here from the ambient `privacynotes.phraseImport` session
   * marker, which only Onboarding ever sets - so every other caller
   * (lock-screen unlock, QR sign-in, the domain-move handoff) read the
   * absent marker as "fresh vault" and re-seeded the onboarding notes
   * into an established account. The seed ids are deterministic per
   * pubkey, so that resurrected welcome notes the user had deleted and
   * overwrote edits they had made to them. The default is false so a
   * new call site can only ever be too conservative, never destructive.
   */
  async function signInWithPhrase(
    phrase: string,
    trust: boolean,
    freshVault = false,
    captchaToken?: string,
    byHand = true,
  ) {
    return withBackendNetworkAllowed(async () => {
    // The demo authenticates itself from a fixed phrase and holds no server
    // session, so every server call it could make is guarded at its own site.
    // This one is guarded here instead, because the demo can reach it: `?demo=1`
    // runs on the same origin as a real install, an app lock armed there
    // survives an in-tab refresh, and an unlock that completes before the
    // demo's own asynchronous authentication lands falls through to the
    // sign-in path. A successful call would claim the pubkey-owner marker
    // this origin shares with the real account.
    if (isDemoMode()) {
      return { ok: false as const, error: 'Sign-in is disabled in the demo.' };
    }
    // Before the first await. The lock screen's unlock runs this in the
    // background behind an app that is already open, so a sign-out can land
    // while the key derivation and the session lookup below are still
    // running, and the authentication they lead into must not go live.
    const startedAt = signInStamp();
    const trimmed = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!isValidPhrase(trimmed)) {
      return {
        ok: false as const,
        error: 'Invalid phrase. Check spelling and word order.',
      };
    }
    if (await isRefusedPhrase(trimmed)) {
      return { ok: false as const, error: i18n.t('auth:signIn.publicPhrase') };
    }
    await signOutFinishSettled();
    // Before the session lookup below: the phrase opens the session the app
    // lock sealed (sessionSeal.ts). It seals only once this sign-in is live.
    holdSessionSeal(trimmed);
    try {
      // Mark this as a user-initiated sign-in so a still-pending OAuth
      // hydration aborts instead of signing out / setAuth-ing over the
      // handshake this call is about to run. See userAuthGen.
      dismissMfaPrompt();
      userAuthGen.current++;
      // The local data lock is asked for before the flag is written, so a
      // start wipe that ends now sees this sign-in waiting and keeps the flag
      // it is about to write (localDataLock.ts).
      void holdLocalDataLock();
      // Flip the trust flag BEFORE we authenticate so every supabase-js
      // write that happens during sign-in (session row, refresh token)
      // lands in the correct backing store from the first write.
      setTrustedDevice(trust);
      // Keep a live OAuth session when this phrase belongs to it.
      //
      // hydrateFromOAuthSession branch (b) routes a self-custody OAuth
      // user here to unlock with their phrase. Passing no session made
      // _authenticateWithPhrase treat them as a phrase-only caller: on
      // a device whose PUBKEY_OWNER_KEY held a different vault,
      // wipePrior fires, the `if (!oauthSession)` guard runs
      // signOut({scope:'local'}) on the very session they just created,
      // getSession() then finds nothing, and it falls through to
      // signInAnonymously. The user signed in with Google and landed on
      // an anonymous session, with their pubkey linked to a fresh
      // auth.users row - so one pubkey spanned two accounts and
      // everything keyed on auth_uid (custodial storage, devices,
      // quotas) pointed at the anonymous one. Backlog #115.
      //
      // Deliberately narrow: the session is reused ONLY when its
      // app_metadata.pubkey already equals the pubkey this phrase
      // derives, i.e. the phrase provably belongs to the signed-in
      // account. That is exactly branch (b)'s case. Any other
      // combination (different vault's phrase typed under someone's
      // OAuth session, QR handoff, domain move) keeps the old
      // anonymous path rather than re-pointing a live OAuth account's
      // app_metadata at a different vault.
      let oauthSession: { accessToken: string; authUid: string } | undefined;
      // The session reused is a provider login's (not a connected account's
      // phrase session): this is that account signing in, so it signs in as
      // the provider login it is, and its custody stays as the server says.
      // The unlock of a locked custodial device runs here.
      // Spec: docs/internal/plans/custodial-release-hardening.md (section 3.2)
      let reusesProviderLogin = false;
      try {
        const { data } = await supabase.auth.getSession();
        const session = data.session;
        // The phrase signs for the account this session carries: its own key
        // until a phrase change, the device's record or the server after one.
        // Spec: docs/internal/plans/phrase-change.md (4.6)
        const claim = session?.access_token ? jwtPayloadPubkey(session.access_token) : null;
        const phraseIsAccount = claim !== null && (await phraseSignsFor(trimmed, claim, true));
        const provider = session?.user?.app_metadata?.provider;
        const isOAuth =
          provider === 'google' || provider === 'apple' || provider === 'github' || provider === 'email';
        // A connected account signs in as the vault's own phrase account,
        // so its session names no provider. When that session already
        // passed two-factor verification for this vault, a password grant
        // here would replace it with an unverified one and ask for a second
        // code. The server confirms the session is still live first.
        const verifiedForVault = Boolean(session?.access_token && !isOAuth &&
          jwtPayloadAal(session.access_token) === 'aal2' &&
          phraseIsAccount &&
          (await supabase.auth.getUser()).data.user?.id === session.user?.id);
        if (
          session?.access_token &&
          session.user?.id &&
          (isOAuth || verifiedForVault) &&
          phraseIsAccount
        ) {
          oauthSession = {
            accessToken: session.access_token,
            authUid: session.user.id,
          };
          reusesProviderLogin = isOAuth;
        }
      } catch {
        // Offline, unreadable session, whatever: fall back to the
        // pre-existing behaviour rather than blocking sign-in.
      }
      // A provider login whose session the app lock sealed, and that this
      // phrase does not open: the phrase holds no credential of that login,
      // so a mint would make an anonymous user. It takes the provider path
      // ("OAuth session lost", sign in with the provider again) instead.
      // Spec: docs/internal/specs/session-under-app-lock.md (section 2.4)
      const sealedProviderLost = !oauthSession && trustAwareStorage.getItem(OAUTH_FLAG_KEY) === '1'
        && trustAwareStorage.getItem(AUTH_STORAGE_KEY) === null
        && (() => { try { return localStorage.getItem(sealedName(AUTH_STORAGE_KEY)) !== null; } catch { return false; } })();
      if (sealedProviderLost) logAuthEvent('auth:sealed-provider-session-unopened');

      // A fresh vault seeds its onboarding notes during authentication
      // (see _authenticateWithPhrase). NotesView's post-pull seed gate
      // still consumes the phraseImport marker separately - that gate is
      // safe because it runs after the pull, when the client knows
      // whether the server actually had data.
      const ran = await authenticateWithPhrase(trimmed, reusesProviderLogin || sealedProviderLost ? 'oauth' : 'phrase', reusesProviderLogin ? undefined : false, oauthSession, freshVault, captchaToken, startedAt, byHand);
      // A swallowed call (mutex held by a concurrent handshake) must
      // not read as success: the persist below writes shared storage
      // over whatever that handshake is signing in, and the caller
      // would report a sign-in that never happened - the QR / domain-
      // move confirm would close over nothing. Same discipline as
      // completeCustodyChoice (v0.262.3).
      if (!ran) {
        return {
          ok: false as const,
          error: 'Sign-in is already in progress. Please try again.',
        };
      }
      // Persist as a wrapped envelope - with ONE exception. When app
      // lock is armed (the setting on and a PIN or biometric wrap
      // present), the stored copy was deliberately stripped when the
      // lock was enabled, and this call is the post-unlock re-sign-in.
      // Writing the phrase back here silently un-did the lock's whole
      // promise on the first unlock, permanently (pre-launch audit
      // 2026-08-28, finding 8). The phrase stays memory-only; the next
      // boot goes through the lock screen again, which is the promise.
      // The same test now runs on the OAuth custodial path, which
      // reaches this write too. See appLockArmed in phraseAtRest.ts.
      if (appLockArmed()) {
        logAuthEvent('auth:phrase-persist-skipped-applock');
      } else {
        // Named because a write landing here AFTER a sign-out is how an
        // install ends up holding a phrase it is not using, and the log is
        // the only place that race is visible.
        // Spec: docs/internal/plans/oauth-redirect-binding-handoff.md (section 8.8)
        logAuthEvent('auth:phrase-persisted', { by: 'authenticate' });
        await persistStoredPhrase(trimmed);
      }
      // A phrase-sign-in clears any stale OAuth flag - someone can
      // legitimately sign out of OAuth and back in with the phrase, and
      // we want the sign-out reminder to come back. A provider login that
      // reused its own session keeps it.
      if (reusesProviderLogin) trustAwareStorage.setItem(OAUTH_FLAG_KEY, '1');
      else trustAwareStorage.removeItem(OAUTH_FLAG_KEY);
      return { ok: true as const };
    } catch (err) {
      // The account replaced this phrase: the screen that asks for the new
      // one takes over, with this device's notes kept. A phrase of an account
      // deleted after a change only says so.
      if (err instanceof PhraseReplacedError) {
        if (err.status === 'deleted') return { ok: false as const, error: i18n.t('auth:phraseReplaced.accountDeleted') };
        await enterPhraseReplacedFor(trimmed, 'phrase', startedAt);
        return { ok: false as const, error: i18n.t('auth:phraseReplaced.title'), phraseReplaced: true };
      }
      // Surface "the server wants a CAPTCHA token" as a flag rather than
      // a message: the sign-in screens react to it by mounting the
      // Turnstile widget, and matching on error text would break the
      // moment the server rewords itself.
      const isNet = err instanceof NetworkSignInError || isTransportFailure(err);
      return {
        ok: false as const,
        error: isNet && !(err instanceof NetworkSignInError)
          ? new NetworkSignInError(SERVER_URL, (err as Error).message).message
          : (err as Error).message,
        captchaRequired: err instanceof CaptchaRequiredError,
        ...(isNet ? { networkError: true } : {}),
      };
    }
    });
  }

  async function createLocalVault(
    phrase: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    if (isDemoMode()) {
      return { ok: false, error: 'Sign-in is disabled in the demo.' };
    }
    const trimmed = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!isValidPhrase(trimmed)) {
      return {
        ok: false,
        error: 'Invalid phrase. Check spelling and word order.',
      };
    }
    if (await isRefusedPhrase(trimmed)) {
      return { ok: false, error: i18n.t('auth:signIn.publicPhrase') };
    }
    await signOutFinishSettled();
    if (!(await waitForLocalDataLock(LOCAL_DATA_LOCK_WAIT_MS))) {
      logAuthEvent('auth:local-data-lock-waiting');
      return { ok: false, error: i18n.t('auth:signIn.failedUnexpectedly') };
    }
    if (authInFlight.current) {
      return { ok: false, error: 'Sign-in is already in progress. Please try again.' };
    }
    authInFlight.current = true;
    try {
      resumeSync();
      dismissMfaPrompt();
      userAuthGen.current++;
      void holdLocalDataLock();
      const since = signInStamp();
      const seed = phraseToSeed(trimmed);
      const { privateKey: signingPrivateKey, publicKey } = await deriveSigningKey(seed);
      const encryptionKey = deriveEncryptionKey(seed);
      const fpPepper = deriveFpPepper(seed);
      const signingPubkey = bytesToHex(publicKey);
      const pubkey = signingPubkey;
      const localKey = deriveLocalDataKey(seed);
      authenticatingRef.current = { stamp: since, pubkey };
      registerLocalDataKey(localKey);

      let priorOwner: string | null = null;
      let ownerReadFailed = false;
      try { priorOwner = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { ownerReadFailed = true; }
      const ownerUnknown = ownerReadFailed || priorOwner === null;
      let wipePrior = priorOwner !== null && priorOwner !== pubkey;
      if (!wipePrior && ownerUnknown) {
        const mirror = await readOwnerMirror();
        if (mirror !== null && mirror !== pubkey) {
          wipePrior = true;
        } else if (mirror === null) {
          wipePrior = (await hasLocalAccountState()) || signOutMarkLeft() !== null;
        }
      }
      if (wipePrior) {
        suspendSync();
        clearRegistrationMarker();
        clearSupabaseAuthKeys();
        await cancelPhoneReminders();
        if (!(await clearPhoneShareInbox())) throw new Error('share_inbox_not_cleared');
        await clearLocalDatabase();
        clearLocalSettings();
        clearCachedAccountFlags();
        clearReplacedAccount();
        clearLocalOnlyFlagsSync();
        clearPanelCache();
        clearPinCache();
        removeBiometricCredential();
        removePinWrappedPhrase();
        clearAccountScopedUiState();
        clearMassDeleteState();
        resetAppearance();
        await Promise.all([
          import('./autoBackup/runner').then((m) => m.forgetAutoBackup()).catch(() => {}),
          import('./markdownFolder/folderMemory').then((m) => m.forgetFolder()).catch(() => {}),
        ]);
        clearPriorAccountChoices();
        dropMeaningIndex();
        try { localStorage.removeItem('privacynotes.lastSync'); } catch { /* ignore */ }
        try { sessionStorage.removeItem('privacynotes.lastSync'); } catch { /* ignore */ }
        resumeSync();
      } else {
        if (!(await flushPendingShareInbox())) throw new Error('share_inbox_not_cleared');
        clearSupabaseAuthKeys();
      }

      // Establish live sign-in and session seal BEFORE persistStoredPhrase
      // (persistStoredPhrase refuses writes whose phrase is not live).
      holdSessionSeal(trimmed);
      if (!adoptLiveSignIn(trimmed, since)) {
        logAuthEvent('auth:signin-overtaken');
        return { ok: false, error: i18n.t('auth:signIn.failedUnexpectedly') };
      }
      adoptSessionSeal(trimmed);
      releaseChangeHold();
      setTrustedDevice(true);

      try { localStorage.setItem(PUBKEY_OWNER_KEY, pubkey); } catch { /* ignore */ }
      await writeOwnerMirror(pubkey);
      await markLocalOnlyVault(pubkey);
      setSyncPaused(true);
      // Default website icons off on new local-only vaults (AFTER any
      // appearance reset in wipePrior above, which resets them to true).
      // Spec: docs/internal/specs/local-only-862.md (D2, section 5.1)
      setFavicons(false);
      trustAwareStorage.removeItem(OAUTH_FLAG_KEY);

      if (appLockArmed()) {
        logAuthEvent('auth:phrase-persist-skipped-applock');
      } else {
        logAuthEvent('auth:phrase-persisted', { by: 'local-only-create' });
        await persistStoredPhrase(trimmed);
      }

      writeCachedAccountFlags({
        pubkey,
        isPro: false,
        isEarlySupporter: false,
        isCustodial: false,
      });

      try {
        await seedOnboardingNotes(pubkey, since);
        saveLocalSettings({ ...loadLocalSettings(), welcomeNoteSeeded: true }, since);
      } catch (err) {
        console.warn('[auth] local-only seed failed:', err);
      }

      setRevalidationExpired(false);
      setAuth({
        status: 'authenticated',
        method: 'phrase',
        phrase: trimmed,
        pubkey,
        signingPubkey,
        encryptionKey,
        signingPrivateKey,
        fpPepper,
        deviceId: getDeviceId(pubkey),
        isPro: false,
        isEarlySupporter: false,
        isCustodial: false,
        localOnly: true,
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message || i18n.t('auth:signIn.failedUnexpectedly') };
    } finally {
      authInFlight.current = false;
      authenticatingRef.current = null;
    }
  }

  async function graduateLocalVault(opts: {
    enableSync: boolean;
  }): Promise<{ ok: true } | { ok: false; error: string }> {
    const current = authStateRef.current;
    if (current.status !== 'authenticated') {
      return { ok: false, error: i18n.t('auth:signIn.failedUnexpectedly') };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, error: i18n.t('settings:sync.localOnlyOfflineError') };
    }
    if (authInFlight.current) {
      return { ok: false, error: 'Sign-in is already in progress. Please try again.' };
    }
    if (opts.enableSync) {
      // Flush any recently deleted blobs still inside the 24h local grace
      // window BEFORE unpausing sync so deleted files never upload to R2.
      try {
        const { sweepLocalOnlyBlobGC } = await import('./imageGC');
        await sweepLocalOnlyBlobGC(Date.now(), 0);
      } catch {
        /* best-effort pre-graduation sweep */
      }
    }
    if (!current.localOnly) {
      if (opts.enableSync) {
        await clearNeverSynced();
        setSyncPaused(false);
      }
      return { ok: true };
    }
    return withBackendNetworkAllowed(async () => {
      try {
        const ran = await authenticateWithPhrase(
          current.phrase,
          current.method,
          false,
          undefined,
          false,
          undefined,
          undefined,
          true,
          { skipPasswordRemint: true, commitGraduation: { enableSync: opts.enableSync } },
        );
        if (!ran) {
          return { ok: false as const, error: 'Sign-in is already in progress. Please try again.' };
        }
        if (pendingGraduation.current?.pubkey === current.pubkey) {
          return { ok: false as const, error: i18n.t('security:deviceLimit.title') };
        }
        if (isLocalOnly()) {
          clearSupabaseAuthKeys();
          return { ok: false as const, error: i18n.t('auth:signIn.failedUnexpectedly') };
        }
        return { ok: true as const };
      } catch (err) {
        pendingGraduation.current = null;
        clearSupabaseAuthKeys();
        return {
          ok: false as const,
          error: (err as Error).message || i18n.t('auth:signIn.failedUnexpectedly'),
        };
      }
    });
  }

  function cancelLocalOnlyGraduation(): void {
    const current = authStateRef.current;
    if (current.status !== 'device_limit_reached' || !current.localOnly) return;
    const grad = pendingGraduation.current;
    pendingGraduation.current = null;
    const token = grad?.pubkey === current.pubkey ? grad.createdToken : null;
    dismissMfaPrompt();
    sessionRef.current = null;
    clearSupabaseAuthKeys();
    if (token && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      void withBackendNetworkAllowed(() =>
        supabase.auth.admin.signOut(token, 'local').catch(() => {}),
      );
    }
    const cached = readCachedAccountFlags(current.pubkey);
    const nextAuth: AuthState = {
      status: 'authenticated',
      method: current.method,
      phrase: current.phrase,
      pubkey: current.pubkey,
      signingPubkey: current.signingPubkey,
      encryptionKey: current.encryptionKey,
      signingPrivateKey: current.signingPrivateKey,
      fpPepper: current.fpPepper,
      deviceId: current.deviceId,
      isPro: cached?.isPro ?? false,
      isEarlySupporter: cached?.isEarlySupporter ?? false,
      isCustodial: cached?.isCustodial === true,
      localOnly: true,
    };
    authStateRef.current = nextAuth;
    setAuth((prev) =>
      prev.status === 'device_limit_reached' && prev.pubkey === current.pubkey
        ? nextAuth
        : prev,
    );
  }

  // ── A phrase the account replaced (phrase change, section 7) ──────
  //
  // Sync, the heartbeat and the settings pass report it (phraseReplaced.ts),
  // and so does `resolve` at sign-in (PhraseReplacedError). The vault gives
  // way to the screen that asks for the new phrase; nothing is wiped.
  // Spec: docs/internal/plans/phrase-change.md (2.4, section 7)
  type ReplacedState = Extract<AuthState, { status: 'phrase_replaced' }>;

  /** The state of an open vault whose phrase was replaced: its own keys
   *  stay registered, so its notes still read and export. */
  function replacedStateOf(open: Extract<AuthState, { status: 'authenticated' }>): ReplacedState {
    return { status: 'phrase_replaced', method: open.method, phrase: open.phrase, pubkey: open.pubkey, encryptionKey: open.encryptionKey, isCustodial: open.isCustodial };
  }

  /**
   * The state for a replaced phrase met at sign-in, from this device's own
   * data: whose notes are here, and the phrase's sync key and local key for
   * their export. The notes are this phrase's only when the owner marker (or
   * its mirror) names the account the phrase signed for. Registers nothing:
   * the caller does, once it knows no sign-out began meanwhile.
   */
  async function replacedStateFor(phrase: string, method: AuthMethod): Promise<{ state: ReplacedState; localKey: Uint8Array | null; epoch: number }> {
    const none = { state: { status: 'phrase_replaced', method, phrase, pubkey: null, encryptionKey: null, isCustodial: false } as ReplacedState, localKey: null, epoch: 1 };
    try {
      const seed = phraseToSeed(phrase);
      const { publicKey } = await deriveSigningKey(seed);
      const signingPubkey = bytesToHex(publicKey);
      const identity = (await readIdentityBinding(seed, signingPubkey)) ?? ownIdentity(signingPubkey);
      const accountId = identity.accountId;
      let owner: string | null = null;
      try { owner = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { /* unread: the mirror answers */ }
      if (owner === null) owner = await readOwnerMirror();
      if (owner !== accountId) return none;
      return {
        epoch: identity.epoch,
        state: {
          status: 'phrase_replaced',
          method,
          phrase,
          pubkey: accountId,
          encryptionKey: deriveEncryptionKey(seed),
          isCustodial: readCachedAccountFlags(accountId)?.isCustodial === true,
        },
        localKey: deriveLocalDataKey(seed),
      };
    } catch {
      return none;
    }
  }

  // The stamp taken as this tab met the change. A sign-out notice after it
  // means another tab signed out or adopted the new phrase, and this tab no
  // longer acts for the shared storage.
  const replacedStampRef = useRef<SignInStamp | null>(null);

  function enterPhraseReplaced(next: ReplacedState, source: string): void {
    logAuthEvent('auth:phrase-replaced', { source, held: next.pubkey !== null });
    // Nothing more goes out under the replaced phrase: sync stops, a pending
    // re-mint stands down, and the phrase stops being the live sign-in, so
    // work that began before this cannot write it back (liveSignIn.ts).
    suspendSync();
    cancelRemintRetry();
    dismissMfaPrompt();
    setRevalidationExpired(false);
    endLiveSignIn();
    replacedStampRef.current = signInStamp();
    if (next.pubkey !== null) markReplacedAccount(next.pubkey);
    setAuth(next);
  }

  /**
   * A replaced phrase met by a sign-in that `since` stamped. A tab already on
   * the screen for this device's notes keeps that state (a failed adoption
   * says so on the screen instead), and a sign-out during the derivation
   * keeps the signed-out screen with no key registered. Answers whether the
   * state was entered or kept.
   */
  async function enterPhraseReplacedFor(phrase: string, method: AuthMethod, since: SignInStamp): Promise<boolean> {
    const held = authStateRef.current;
    if (held.status === 'phrase_replaced' && held.pubkey !== null) return true;
    const { state, localKey, epoch } = await replacedStateFor(phrase, method);
    if (signedOutSince(since)) return false;
    if (localKey) {
      // A phrase of a later epoch opens the earlier rows through the ring this
      // device keeps, when it keeps one; without it the rows of the phrase's
      // own epoch still open, and the screen writes nothing.
      const ringOpened = epoch >= 2 && state.pubkey !== null && state.encryptionKey !== null &&
        (await takeCachedKeyRing({ account: state.pubkey, epoch, syncKey: state.encryptionKey, localKey }));
      if (signedOutSince(since)) return false;
      if (!ringOpened) registerLocalDataKey(localKey);
    }
    enterPhraseReplaced(state, 'sign-in');
    return true;
  }

  // The listeners below are registered once, so they read the state here.
  const authStateRef = useRef(auth);
  authStateRef.current = auth;

  /** A replaced phrase met by a background sign-in of the vault that is open:
   *  only while it is still that phrase's vault. */
  function phraseReplacedBehindVault(phrase: string, source: string): void {
    const open = authStateRef.current;
    if (open.status === 'authenticated' && open.phrase === phrase) enterPhraseReplaced(replacedStateOf(open), source);
  }

  /**
   * A report that the account replaced this phrase (phraseReplaced.ts). Each
   * one is a server answer (a refused write, the heartbeat, resolve) except
   * the settings pass's, which only read a row's `key_epoch` above this
   * device's. That column is a label the client writes, and a session without
   * the phrase could raise it on a server before migration 0127, which would
   * end every device's sign-in at its next pass. So that report ends the
   * sign-in only once resolve says the server retired this phrase; meanwhile
   * the pass keeps stopping before any write (userSettings.ts rowEpochUnknown).
   */
  function onReplacedReport(source: PhraseReplacedSource): void {
    const open = authStateRef.current;
    if (open.status !== 'authenticated') return;
    if (source !== 'settings') {
      enterPhraseReplaced(replacedStateOf(open), source);
      return;
    }
    void phraseWasReplaced(open.phrase).then((replaced) => {
      if (replaced) phraseReplacedBehindVault(open.phrase, source);
    });
  }

  useEffect(
    () => onPhraseReplaced(onReplacedReport),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Cross-tab account switch. localStorage is shared between tabs, so
  // another tab authenticating a different account silently takes
  // ownership of the Dexie database and the settings blob this tab is
  // still reading and writing. Left running, this tab writes its notes
  // into their database (LocalNote carries no owner column) where the
  // owning tab re-encrypts and pushes them under ITS pubkey, and its own
  // sync pushes their rows under ours. Drop to the signed-out screen the
  // moment the owner key changes: NotesView unmounts, which stops the
  // sync and heartbeat pollers. The wipe is NOT run - the local data
  // belongs to the new account now. See ownsLocalData.
  useEffect(() => {
    function onOwnerChange(e: StorageEvent) {
      if (e.key !== PUBKEY_OWNER_KEY || !e.newValue) return;
      // A pass from this tab's account can be in flight while the other
      // tab takes over the shared storage. The generation bump strips
      // it of its remaining writes (push boundaries, cursor persist);
      // the next authentication in this tab calls resumeSync.
      suspendSync();
      // A pending re-mint would authenticate into the storage the other
      // tab now owns.
      cancelRemintRetry();
      // Nor may this tab's account write its phrase over theirs, whether its
      // vault is open or its sign-in is still running. A marker put back to
      // this tab's own account takes nothing away.
      const mine = openPubkeyRef.current ?? authenticatingRef.current?.pubkey ?? null;
      if (mine !== null && mine !== e.newValue) endLiveSignIn();
      // The screen of a replaced phrase acts for the shared storage too (its
      // adoption signs older tabs out and its provider path removes the
      // doors), so it lets go the same way.
      setAuth((prev) =>
        (prev.status === 'authenticated' || prev.status === 'device_limit_reached' || prev.status === 'phrase_replaced') && prev.pubkey !== e.newValue
          ? { status: 'onboarding' }
          : prev,
      );
    }
    // Another tab of this browser signed out and wiped the storage this tab
    // reads. Follow it to the signed-out screen: left open, this tab's next
    // sync pass reads the emptied device as one with no door and writes the
    // phrase back. The other tab ran the wipe, so this one only lets go.
    function onSignOutElsewhere() {
      // Notices arrive late, and can arrive twice. A sign-in newer than every
      // notice stays, and so does an authentication that began after the
      // latest one. Older work in this tab is refused by the notice itself,
      // so nothing here has to end it.
      if (hasLiveSignIn()) return;
      const authenticating = authenticatingRef.current;
      if (authenticating && !signedOutSince(authenticating.stamp)) return;
      suspendSync();
      cancelRemintRetry();
      dismissMfaPrompt();
      setRevalidationExpired(false);
      sessionRef.current = null;
      // The other tab removed the shared copies. On a device the person did
      // not trust, each tab keeps its own phrase, session and PIN wrap in
      // its own memory (tabSecrets), which only this tab can reach, and an
      // older version kept them in sessionStorage.
      for (const store of [tabSecrets, sessionStorage]) {
        try {
          store.removeItem(PHRASE_STORAGE_KEY);
          store.removeItem(OAUTH_FLAG_KEY);
          store.removeItem('privacynotes.lastSync');
          for (let i = store.length - 1; i >= 0; i--) {
            const key = store.key(i);
            if (key?.startsWith('sb-')) store.removeItem(key);
          }
        } catch {
          /* storage unavailable: there is nothing to remove */
        }
      }
      clearTabPinWrapCopy();
      dropSessionSeal();
      // A tab on an older bundle signs out without knowing every door this
      // bundle writes (the bound biometric record came later), and the next
      // start would open the signed-out account through the one it left. So
      // this tab removes the doors it knows as well, on the same proof the
      // boot asks for: a notice can be late or replayed by a tab that was
      // frozen, and by then a newer sign-in can own the doors on disk.
      dropDoorsLeftBySignOut();
      setAuth((prev) =>
        prev.status === 'authenticated' || prev.status === 'device_limit_reached' || prev.status === 'phrase_replaced'
          ? { status: 'onboarding' }
          : prev,
      );
    }
    window.addEventListener('storage', onOwnerChange);
    const unwatch = watchSignOutsElsewhere(onSignOutElsewhere);
    return () => {
      window.removeEventListener('storage', onOwnerChange);
      unwatch();
    };
  }, []);

  const {
    registerOAuthListener,
    handleWebOAuthCallback,
    signInWithOAuth,
    signUpWithEmail,
    signInWithEmail,
    completeDesktopOAuth,
    retryOAuthHydration,
    abandonOAuthHydration,
  } = useOAuthFlows({
    authenticateWithPhrase,
    askAccountSwitch,
    setAuth,
    supabase,
    authInFlight,
    userAuthGen,
    vaultOpenRef,
    storageKey: AUTH_STORAGE_KEY,
  });

  /**
   * Older tabs of this browser still hold the replaced phrase: the sign-out
   * notice ends them, and the sign-in that follows takes its stamp after the
   * notice, because the notice moves this tab's own stamp too (liveSignIn.ts).
   * Spec: docs/internal/plans/phrase-change.md (6.6)
   */
  function endOlderTabs(): void {
    endLiveSignIn();
    announceSignOut();
    // This tab's own notice: it still holds the account, so a failed
    // adoption can be tried again.
    replacedStampRef.current = signInStamp();
  }

  /**
   * Whether this tab still acts for the replaced phrase's account: the shared
   * storage is that account's, and no other tab signed out or adopted the new
   * phrase since this tab met the change. A stale tab must not sign another
   * account's tabs out or remove its doors.
   */
  function holdsReplacedAccount(): boolean {
    return auth.status === 'phrase_replaced' && auth.pubkey !== null && ownsLocalData(auth.pubkey) &&
      replacedStampRef.current !== null && !signedOutSince(replacedStampRef.current);
  }

  async function adoptNewPhrase(phrase: string, trust: boolean, opts?: { switchConfirmed?: boolean }) {
    if (auth.status !== 'phrase_replaced') return { ok: false as const, reason: 'failed' as const };
    // With this account's notes here, only while the storage is still its.
    const holds = holdsReplacedAccount();
    if (auth.pubkey !== null && !holds) return { ok: false as const, reason: 'failed' as const };
    const trimmed = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!isValidPhrase(trimmed)) return { ok: false as const, reason: 'invalid' as const };
    if (await isRefusedPhrase(trimmed)) return { ok: false as const, reason: 'invalid' as const, error: i18n.t('auth:signIn.publicPhrase') };
    // A fresh answer: the phrase must be the account's current one, and the
    // answers of a minute ago can predate the change. No answer is a retry,
    // never the switch question, which would then speak on no evidence.
    forgetResolveAnswers();
    let answer: Awaited<ReturnType<typeof resolveSigningKey>> = null;
    try {
      const { privateKey, publicKey } = await deriveSigningKey(phraseToSeed(trimmed));
      answer = await resolveSigningKey(supabase, bytesToHex(publicKey), privateKey);
    } catch {
      answer = null;
    }
    if (answer === null) return { ok: false as const, reason: 'failed' as const };
    if (answer.status === 'retired' || answer.status === 'deleted') return { ok: false as const, reason: 'replaced' as const };
    // A phrase of another account, or a new one, takes this device's data
    // away: today's account-switch question comes first, with today's words.
    if (!opts?.switchConfirmed && (await switchWouldWipe(trimmed))) return { ok: false as const, reason: 'switch' as const };
    // Older tabs end only for this account's own storage.
    if (holds) endOlderTabs();
    const result = await signInWithPhrase(trimmed, trust);
    // A change this device sent and could not finish (its record holds the
    // new phrase only inside a door it cannot open now) is finished by this.
    if (result.ok && hasPendingPhraseChange()) {
      try {
        (await phraseChangeModule()).discardPendingPhraseChange();
      } catch {
        removePendingPhraseChange();
      }
    }
    if (result.ok) return { ok: true as const };
    return { ok: false as const, reason: result.phraseReplaced ? ('replaced' as const) : ('failed' as const), error: result.error };
  }

  async function adoptWithProvider(provider: OAuthProvider) {
    if (!holdsReplacedAccount()) return { ok: false as const, error: i18n.t('auth:signIn.failedUnexpectedly') };
    endOlderTabs();
    // The replaced phrase's doors open nothing the account takes, and a
    // phrase at rest is what the boot reads before a provider's return (the
    // mount order, refactor-auth.md), so they go before the redirect. The
    // notes, the settings and the owner marker stay: the provider brings the
    // new phrase from custody, and the first settings pass brings the PIN wrap.
    trustAwareStorage.removeItem(PHRASE_STORAGE_KEY);
    removeBiometricCredential();
    removePinWrappedPhrase();
    return signInWithOAuth(provider);
  }

  async function adoptWithEmail(email: string, password: string) {
    if (!holdsReplacedAccount()) return { ok: false as const, error: i18n.t('auth:signIn.failedUnexpectedly') };
    endOlderTabs();
    trustAwareStorage.removeItem(PHRASE_STORAGE_KEY);
    removeBiometricCredential();
    removePinWrappedPhrase();
    return signInWithEmail(email, password);
  }

  // The screen of a replaced phrase over a change this device sent and did
  // not finish: the record holds the new phrase (no armed lock), so it is
  // finished and adopted here instead of asked for. Once per entry; a record
  // under an armed lock waits for the PIN at the lock screen.
  // Spec: docs/internal/plans/phrase-change.md (2.4, 6.6)
  const replacedPubkey = auth.status === 'phrase_replaced' ? auth.pubkey : null;
  useEffect(() => {
    if (replacedPubkey === null || !hasPendingPhraseChange()) return;
    void (async () => {
      let phrase: string | null = null;
      try {
        phrase = await (await phraseChangeModule()).finishPendingPhraseChange(supabase, { writeStoredPhrase: true });
      } catch {
        phrase = null;
      }
      if (phrase && authStateRef.current.status === 'phrase_replaced') await adoptNewPhrase(phrase, isTrustedDevice());
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replacedPubkey]);

  // ── The phrase change on this device (section 5, 6.6) ──────────────

  // While a sent change waits for the sign-in with its new phrase: the hold
  // on this tab's replaced-phrase reports, which the server's answers to the
  // change itself would raise (phraseReplaced.ts). Released by that sign-in,
  // by a refusal, and by a sign-out.
  const changeHoldRef = useRef<(() => void) | null>(null);
  // Where a change that did not finish stopped: its answer was lost, or the
  // sign-in with the new phrase failed.
  const changeStageRef = useRef<'unknown' | 'sign_in' | null>(null);

  function releaseChangeHold(): void {
    changeHoldRef.current?.();
    changeHoldRef.current = null;
    changeStageRef.current = null;
  }

  async function phraseChangeActor(): Promise<ChangeActor | null> {
    const open = authStateRef.current;
    if (open.status !== 'authenticated' || isDemoMode()) return null;
    const { data } = await supabase.auth.getSession();
    const session = data.session;
    if (!session || jwtPayloadPubkey(session.access_token) !== open.pubkey) return null;
    const sessionId = jwtPayloadSessionId(session.access_token);
    if (!sessionId) return null;
    return {
      supabase,
      accessToken: session.access_token,
      authUid: session.user.id,
      sessionId,
      accountId: open.pubkey,
      epoch: currentKeyEpoch(),
      phrase: open.phrase,
      signingPrivateKey: open.signingPrivateKey,
      encryptionKey: open.encryptionKey,
    };
  }

  async function changePhrase(prepared: PreparedChange, keep: KeepList, state: ChangeState): Promise<PhraseChangeOutcome> {
    const pc = await phraseChangeModule();
    // A handover record left by a change the wizard gave up on: the boot or
    // the replaced screen settles that one first.
    if (changeStageRef.current !== null || hasPendingPhraseChange()) return { ok: false, reason: 'refused', code: 'phrase_change_in_progress' };
    const actor = await phraseChangeActor();
    if (!actor || actor.accountId !== prepared.accountId) return { ok: false, reason: 'refused', code: 'account_auth_required' };
    // Nothing more goes out under the replaced phrase from this tab, and the
    // server's answers to this tab's own change are not news of another's.
    releaseChangeHold();
    changeHoldRef.current = holdPhraseReplacedReports();
    suspendSync();
    cancelRemintRetry();
    let sent: Awaited<ReturnType<typeof pc.sendChange>>;
    try {
      sent = await pc.sendChange(actor, prepared, keep, state);
    } catch (err) {
      releaseChangeHold();
      resumeSync();
      return { ok: false, reason: 'refused', code: err instanceof pc.PhraseChangeError ? err.code : 'phrase_change_unavailable_now' };
    }
    if (sent.status === 'unknown') {
      changeStageRef.current = 'unknown';
      return { ok: false, reason: 'unknown' };
    }
    return finishChangeHere(prepared, sent.epoch);
  }

  /**
   * The change landed: the sequence of 6.6. The replaced phrase stops being
   * the live sign-in (a pass still running cannot write it back), the doors
   * of the new phrase land under a stamp taken after that, older tabs hear
   * the sign-out notice and leave, and the new phrase signs in with a stamp
   * taken after the notice. The handover record goes once it is live.
   */
  async function finishChangeHere(prepared: PreparedChange, epoch: number): Promise<PhraseChangeOutcome> {
    const pc = await phraseChangeModule();
    endLiveSignIn();
    pc.commitLocalDoors(prepared, signInStamp(), prepared.newSigningPubkey);
    // The binding record, before the sign-in that would write it: a sign-in
    // that fails here still leaves an armed lock that knows the new phrase.
    await pc.bindNewPhrase(prepared.newPhrase, { accountId: prepared.accountId, signingPubkey: prepared.newSigningPubkey, epoch: prepared.toEpoch });
    announceSignOut();
    forgetResolveAnswers();
    // The session the change revoked is not reused for the new phrase.
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      /* the password grant below replaces it */
    }
    return signInAfterChange(prepared, epoch);
  }

  async function signInAfterChange(prepared: PreparedChange, epoch: number): Promise<PhraseChangeOutcome> {
    const result = await signInWithPhrase(prepared.newPhrase, isTrustedDevice());
    if (!result.ok) {
      changeStageRef.current = 'sign_in';
      return { ok: false, reason: 'sign_in', error: result.error };
    }
    removePendingPhraseChange();
    releaseChangeHold();
    logAuthEvent('auth:phrase-changed', { epoch });
    return { ok: true, epoch };
  }

  /**
   * The wizard left while its change waited (review of v0.763.2, finding 12).
   * At `sign_in` the change landed: the hold goes and the tab reports its
   * phrase replaced, so the replaced screen finishes the change from the
   * handover record (or the PIN does, under an armed lock). Sync stays
   * stopped, as the replaced phrase must not write. At `unknown` the answer
   * was lost: the hold goes and sync resumes, so a change that landed meets
   * the tab at its next request or heartbeat, and one that did not leaves the
   * tab as it was. The handover record stays for the boot to settle.
   */
  function leavePhraseChange(): void {
    const stage = changeStageRef.current;
    if (stage === null) return;
    releaseChangeHold();
    if (stage === 'sign_in') reportPhraseReplaced('sign-in');
    else resumeSync();
  }

  async function finishPhraseChangeWithPin(pin: string): Promise<string | null> {
    if (!hasPendingPhraseChange()) return null;
    let phrase: string | null = null;
    try {
      phrase = await (await phraseChangeModule()).finishPendingPhraseChange(supabase, { pin });
    } catch {
      return null;
    }
    // Older tabs still hold the replaced phrase; the unlock's sign-in takes
    // its stamp after this notice (6.6).
    if (phrase) announceSignOut();
    return phrase;
  }

  async function continuePhraseChange(prepared: PreparedChange): Promise<PhraseChangeOutcome> {
    const pc = await phraseChangeModule();
    if (changeStageRef.current === 'sign_in') return signInAfterChange(prepared, prepared.toEpoch);
    if (changeStageRef.current !== 'unknown') return { ok: false, reason: 'refused', code: 'phrase_change_not_sent' };
    let sent: Awaited<ReturnType<typeof pc.confirmPendingChange>>;
    try {
      sent = await pc.confirmPendingChange(supabase, prepared);
    } catch (err) {
      releaseChangeHold();
      resumeSync();
      return { ok: false, reason: 'refused', code: err instanceof pc.PhraseChangeError ? err.code : 'phrase_change_unavailable_now' };
    }
    if (sent.status === 'unknown') return { ok: false, reason: 'unknown' };
    changeStageRef.current = null;
    return finishChangeHere(prepared, sent.epoch);
  }

  /**
   * Complete the custody choice for a new OAuth user.
   * Called from the KeyCustodyChoice onboarding component.
   * Spec: docs/contrib/custodial-key-spec.md (server encrypts the phrase with AES-256-GCM, key held outside the database)
   */
  async function completeCustodyChoice(
    choice: 'custodial' | 'self-custody',
    words: 12 | 24 = 12,
  ): Promise<{ ok: true; phrase: string } | { ok: false; error: string }> {
    return withBackendNetworkAllowed(async () => {
    if (auth.status !== 'oauth_custody_choice') {
      return { ok: false, error: 'Not in custody choice state.' };
    }
    const { accessToken, authUid } = auth;
    const isCustodial = choice === 'custodial';
    // Before the first await: the Back button signs out from this screen.
    const startedAt = signInStamp();

    try {
      // The length is the person's choice on the self-custody path; a
      // custodial account keeps the default (phrase-change.md, 2.2).
      const phrase = generatePhrase(isCustodial ? 12 : words);
      // A phrase generated this second owns nothing, so this asks
      // whether the account already on the device may be cleared. An
      // empty error is a decline rather than a failure: the choice
      // screen stays as it was and says nothing.
      if (await switchWouldWipe(phrase) && !(await askAccountSwitch())) {
        return { ok: false, error: '' };
      }
      // Pass the OAuth session explicitly so _authenticateWithPhrase
      // never falls through to signInAnonymously (#131). The phrase was
      // generated this second, so this is a fresh vault: seed during
      // authentication instead of after the first sync round trip.
      //
      // Self-custody until the server confirms it holds the phrase. The
      // custodial flag says the account can be recovered without the
      // phrase, and a flag raised before a store that then fails leaves
      // that claim on the device with nothing behind it: the phrase is
      // never shown and the sign-out reminder stays quiet. The store needs
      // the linked pubkey this call creates, so the order cannot be the
      // other way round; the flag is raised below, after the store, the
      // way adoptCustody in authCustody.ts does it.
      const authenticated = await authenticateWithPhrase(phrase, 'oauth', false, {
        accessToken,
        authUid,
      }, true, undefined, startedAt, true);
      // A swallowed call (mutex held by a concurrent handshake) must not
      // read as success: sessionRef would still carry the OTHER
      // handshake's token, and the store-custodial-phrase call below
      // derives its target account from exactly that token - overwriting
      // an unrelated account's custodial phrase with this one and
      // locking that account out of 1-click sign-in permanently.
      if (!authenticated) {
        throw new Error('Sign-in is already in progress. Please try again.');
      }
      logAuthEvent('auth:phrase-persisted', { by: 'oauth-custody' });
      await persistStoredPhrase(phrase);
      trustAwareStorage.setItem(OAUTH_FLAG_KEY, '1');

      if (isCustodial) {
        // Store phrase server-side for 1-click sign-in on future devices.
        // Use the refreshed access token from sessionRef (link-pubkey may
        // have triggered a session refresh during authenticateWithPhrase).
        const storeToken = sessionRef.current?.accessToken ?? accessToken;
        const storeUid = sessionRef.current?.authUid ?? authUid;
        // link-pubkey ran inside authenticateWithPhrase above, so the
        // pubkey is linked and the signature the endpoint now demands
        // can be produced. Derive the signing key from the phrase
        // rather than plumbing it out of the auth state.
        // The phrase was generated this second, so it is its own account
        // (identity.ts, freshVault): its key is the account id the cache
        // and the state below are keyed on, and the server checks that the
        // stored phrase derives the account's current signing key.
        // Spec: docs/internal/plans/phrase-change.md (4.6)
        const { privateKey: storeSigningKey, publicKey: storePublicKey } = await deriveSigningKey(
          phraseToSeed(phrase),
        );
        try {
          await adoptCustodyServer({
            supabase,
            accessToken: storeToken,
            authUid: storeUid,
            // A fresh phrase is its own account (see above).
            account: bytesToHex(storePublicKey),
            signingPrivateKey: storeSigningKey,
            phrase,
          });
        } catch (storeErr) {
          // The account is self-custody, because that is what it is: the
          // server holds no phrase, so a new device has nothing to sign in
          // with but the words (#131). The choice screen is gone by now,
          // so the phrase is shown the way the self-custody branch shows
          // it, and the one copy in existence gets seen.
          trustAwareStorage.setItem(SHOW_PHRASE_ONCE_KEY, '1');
          throw new Error(
            `Failed to store custodial phrase: ${(storeErr as Error).message}`,
          );
        }
        const storedPubkey = bytesToHex(storePublicKey);
        patchCachedCustodial(storedPubkey, true);
        setAuth((prev) =>
          prev.status === 'authenticated' && prev.pubkey === storedPubkey
            ? { ...prev, isCustodial: true }
            : prev,
        );
      } else {
        // Self-custody: show phrase once so user can write it down.
        trustAwareStorage.setItem(SHOW_PHRASE_ONCE_KEY, '1');
      }

      return { ok: true, phrase };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
    });
  }

  async function signOut(opts?: { keepUnsyncedNotes?: boolean }) {
    const curAuth = authStateRef?.current ?? auth;
    if (curAuth.status === 'device_limit_reached' && curAuth.localOnly) {
      cancelLocalOnlyGraduation();
      return;
    }
    dismissMfaPrompt();
    setRevalidationExpired(false);
    // Before anything else: a pending re-mint would authenticate this
    // phrase again minutes after the user signed out.
    cancelRemintRetry();
    // Also before the first await. Work that started while signed in can
    // end after the wipe below: a sync pass, a sign-in's own phrase write,
    // a revalidation. From here none of it may write the phrase back or
    // put the vault back on screen (liveSignIn.ts). The stale-tab exit
    // needs it too, so this tab's old account never writes over the new one.
    endLiveSignIn();
    // Stale tab: another tab signed a DIFFERENT account into this
    // browser after we authenticated, so the shared Dexie database and
    // localStorage now belong to that account. Everything below would
    // act on their data with our identity - the final sync would push
    // THEIR rows to OUR account, and the wipe would delete their notes,
    // settings and stored phrase. This path is reached without any user
    // intent: a revoked device (our row was revoked when they signed
    // out) makes the heartbeat force a sign-out here. Drop this tab's
    // own state and leave the shared storage alone.
    //
    // Keys are deliberately not zeroed: a sync may still be in flight in
    // this tab, and zeroing mid-write would push garbage ciphertext.
    // Dropping the state releases them for GC.
    //
    // The test reads the pubkey off whichever status carries one rather
    // than off `authenticated` alone, because the wipe below is what
    // needs protecting and every status reaches it. A device-cap sign-out
    // carries a pubkey and was skipping the check entirely; the custody
    // screen's Back button carries none and ran the full wipe on data it
    // never owned.
    const tabPubkey =
      auth.status === 'authenticated' || auth.status === 'device_limit_reached' || auth.status === 'phrase_replaced'
        ? auth.pubkey
        : null;
    if (tabPubkey === null || !ownsLocalData(tabPubkey)) {
      // A pass from OUR account may still be in flight in this tab; the
      // shared cursor now belongs to the other account, so that pass
      // must not persist into it. resumeSync() runs on the next
      // authentication.
      suspendSync();
      // A status with no pubkey owns no vault here, but the custody
      // choice does own the OAuth session that put it on screen: its
      // Back button has to end that session or the next boot lands on
      // the same screen. Ask the authority whether the live session is
      // still the one this status hydrated, so a tab whose account
      // another tab replaced cannot sign that account out.
      if (auth.status === 'oauth_custody_choice') {
        const { data } = await supabase.auth.getSession();
        if (data.session?.user.id === auth.authUid) {
          await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
          clearSupabaseAuthKeys();
        }
      }
      // This tab's own switch into another account met the device limit, so
      // the marker still names the prior account and the test above sends us
      // here. The phrase this sign-in stored and the session it minted are
      // the arriving account's, and the sign-out has to take them, or the next
      // start signs that account back in. Each copy goes only while it is
      // still this account's, store by store, so a newer sign-in and the
      // prior account keep theirs. The session is found by its stored token,
      // not through getSession, which answers null for an expired session it
      // cannot refresh while that session stays on disk. The prior account's
      // data, wraps and tabs are not this status's to touch.
      // The screen of a replaced phrase whose notes are not here (or not any
      // more): its stored copy would only bring the screen back at the next
      // start. Only while that copy is still this phrase.
      if (auth.status === 'phrase_replaced') {
        const { phrase } = auth;
        await removeMatchingCopies(PHRASE_STORAGE_KEY, async (value) =>
          (isWrappedEnvelope(value) ? await unwrapStoredEnvelope(value).catch(() => null) : value) === phrase);
      }
      if (auth.status === 'device_limit_reached' && pendingSwitchWipe.current?.pubkey === auth.pubkey) {
        pendingSwitchWipe.current = null;
        const { phrase, pubkey } = auth;
        await removeMatchingCopies(PHRASE_STORAGE_KEY, async (value) =>
          (isWrappedEnvelope(value) ? await unwrapStoredEnvelope(value).catch(() => null) : value) === phrase);
        const sessions = await removeMatchingCopies(AUTH_STORAGE_KEY, (value) => {
          const token = storedAccessToken(value);
          return token !== null && jwtPayloadPubkey(token) === pubkey;
        });
        // And its copy sealed under the arriving phrase's key (sessionSeal.ts).
        const arrivingKey = sessionSealKeyFor(phrase);
        const sealed = arrivingKey
          ? await removeMatchingCopies(sealedName(AUTH_STORAGE_KEY), (value) => {
            const opened = openSessionWith(AUTH_STORAGE_KEY, value, arrivingKey);
            const token = opened !== null ? storedAccessToken(opened) : null;
            return token !== null && jwtPayloadPubkey(token) === pubkey;
          })
          : [];
        const opened = sealed.map((v) => (arrivingKey ? openSessionWith(AUTH_STORAGE_KEY, v, arrivingKey) : null)).filter((v): v is string => v !== null);
        for (const value of [...sessions, ...opened]) {
          await supabase.auth.admin.signOut(storedAccessToken(value)!, 'local').catch(() => {});
        }
      }
      // The PIN wrap an untrusted tab keeps in its own sessionStorage is this
      // tab's account's, whoever owns the shared storage now.
      clearTabPinWrapCopy();
      sessionRef.current = null;
      // This return shows the sign-in screen WITHOUT clearing the phrase, so
      // it is one of the two ways an install ends up holding a phrase it is
      // not using. Name it, or the next report is another evening of
      // inference: the reason says which half of the test sent us here.
      // Spec: docs/internal/plans/oauth-redirect-binding-handoff.md (section 8.8)
      logAuthEvent('auth:signout-early-return', {
        reason: tabPubkey === null ? 'no-pubkey' : 'not-owner',
        status: auth.status,
      });
      setAuth({ status: 'onboarding' });
      return;
    }

    // This tab owns the shared storage, so it tells the others, before its
    // first await: the notice refuses their older work, so none of them
    // writes the phrase back after the wipe below, and each leaves the
    // vault. The stale-tab exit above must not say it, because the storage
    // belongs to the account another tab signed in.
    announceSignOut();
    // The mark that this sign-out began, with its first removal: a page that
    // ends before the last step below leaves it, and the next start finishes
    // the job (signOutFinish.ts, beta.privacynotes.app #211). A sign-in that
    // goes live meanwhile removes it, which the checks below read.
    const signOutMark = beginSignOutMark('signout');
    markPhoneShareInboxPending();
    // The credentials go now, not after the flush, which can run for ten
    // seconds: a tab that loads in that span must find no phrase to boot
    // from. The flush below reads the keys in memory, never these. Leaving
    // them behind on a shared computer would also let the previous user
    // unlock with a fingerprint or a PIN after signing out (gap #17).
    trustAwareStorage.removeItem(PHRASE_STORAGE_KEY);
    removeBiometricCredential();
    removePinWrappedPhrase();
    // A phrase change this device did not finish holds the new phrase.
    removePendingPhraseChange();
    releaseChangeHold();
    // Again, now that the credentials are gone: it reaches a tab that read
    // the phrase between the two lines, and it lands where a full store
    // refused the first one, because the removals freed the room.
    announceSignOut();
    // A phone's scheduled reminders carry this account's titles, and the OS
    // rings them whoever is signed in. They go now, while the map that names
    // them exists (the wipe below removes it), and no plan schedules behind
    // them, because the live sign-in ended above.
    await cancelPhoneReminders();
    // The flush below can outlive this function when it times out. Its
    // settings sync takes this stamp, which the notice at the end of the
    // sign-out makes stale, so a late answer writes nothing back.
    const flushStamp = signInStamp();

    // Best-effort final flush - push any dirty notes to the server
    // before wiping local data. Without this, notes created between the
    // last sync pass and sign-out are silently lost. flushOnly skips the
    // heartbeat gate on purpose: a revoked device fails that gate
    // (DeviceRevokedError) before the push phase ever runs. A device whose
    // row is gone while its session is not marked (it removed itself)
    // still writes, so its unsynced rows are saved. The server refuses the
    // session of a device that was removed from elsewhere, so that flush
    // fails and the forced sign-out keeps the unsynced rows on the device.
    // Also runs from the device-cap state - a blocked device can
    // carry dirty rows from an earlier authenticated life on this
    // browser, and link-pubkey has already stamped its session.
    const localOnlySession =
      (curAuth.status === 'authenticated' && curAuth.localOnly) || isLocalOnly() || isUnsyncedLocalVault();
    let flushSettled = true;
    if (!localOnlySession && (auth.status === 'authenticated' || auth.status === 'device_limit_reached')) {
      // Time-boxed so a cold or slow server can't stall the sign-out UI
      // forever. 2s keeps a clean sign-out snappy; with unsynced rows at
      // stake the budget widens to 10s - a batch of dirty notes pushes
      // as sequential requests and cannot fit in 2s, which used to
      // silently destroy the unsent tail. The revoke keeps the
      // "Registered devices" count from accumulating orphans on
      // sign-out/in. #119
      const timeout = (ms: number) =>
        new Promise<void>((resolve) => setTimeout(resolve, ms));
      // The confirm named the files this wipe destroys. Their entries go
      // with them, or the next sign-in pulls back entries that cannot open.
      if (!opts?.keepUnsyncedNotes) {
        await dropReferencesToBlobsOnlyHere().catch(() => {
          // A failed edit leaves the entries as they were; the wipe still runs.
        });
      }
      // A failed count is not an empty one: flush as if rows were waiting,
      // and never let a database hiccup stop the sign-out halfway.
      const dirtyCount = await countUnsyncedNotes().catch(() => 1);
      // A settings change waits for the next pass, up to 30 seconds, and the
      // wipe below removes the cache that holds it.
      const settingsDirty = hasUnpushedSettings();
      flushSettled = false;
      const work = (async () => {
        try {
          if (dirtyCount > 0) {
            // Retry while a regular sync pass holds the mutex - its own
            // push phase flushes the same rows, but don't rely on its
            // timing; wait for a slot and flush deterministically.
            for (let attempt = 0; attempt < 20; attempt++) {
              const r = await sync(supabase, auth.pubkey, auth.encryptionKey, auth.deviceId, undefined, undefined, undefined, { flushOnly: true });
              if (r.ran) break;
              await timeout(250);
            }
          }
          if (settingsDirty) await syncUserSettings(supabase, auth.pubkey, auth.encryptionKey, undefined, flushStamp);
        } catch {
          // Dead session or offline - nothing more this side can do;
          // the wipe below decides what survives.
        }
        if (curAuth.status === 'authenticated') {
          try {
            const session = await supabase.auth.getSession();
            const token = session.data.session?.access_token;
            const uid = session.data.session?.user.id;
            if (token && uid) {
              await revokeDevice({
                supabase,
                accessToken: token,
                authUid: uid,
                account: auth.pubkey,
                signingPrivateKey: auth.signingPrivateKey,
                targetDeviceId: auth.deviceId,
              });
            }
          } catch {
            // Don't block sign-out if revoke fails (offline, already
            // revoked via forceSignOut, etc.).
          }
        }
        flushSettled = true;
      })();
      await Promise.race([work, timeout(dirtyCount > 0 || settingsDirty ? 10000 : 2000)]);
    }

    // The flush can take ten seconds, and the storage this tab owned at the
    // start may have changed hands in that span: another tab signed in, this
    // account or another one. Everything below would remove that sign-in's
    // phrase, session and settings, and for another account wipe the notes
    // it just pulled (beta.privacynotes.app #213 item 4). So the question is
    // asked again: the owner marker for another account, the mark for any
    // sign-in that went live. The storage is theirs now; this tab only leaves.
    // The keys stay as they are for the same reason as the stale-tab exit.
    if (!ownsLocalData(tabPubkey) || !holdsSignOutMark(signOutMark)) {
      endSignOutMark(signOutMark);
      clearTabPinWrapCopy();
      sessionRef.current = null;
      logAuthEvent('auth:signout-early-return', { reason: 'taken-during-flush', status: auth.status });
      setAuth({ status: 'onboarding' });
      return;
    }

    // Best-effort zeroing of key material in memory before dropping refs.
    // JS can't guarantee the GC hasn't copied the buffers, but this
    // reduces the window of exposure to heap dumps. Skipped when the
    // flush above timed out and is still running: encryptNote with a
    // zeroed key would push undecryptable ciphertext over a good server
    // copy. Dropping the state releases the buffers for GC instead
    // (same trade as the stale-tab path at the top of this function).
    // A sign-out that keeps the unsynced notes keeps a settings change the
    // server has not seen too (folders, trackers, lists): it exists nowhere
    // else. Read before the local data key goes.
    const keepSettings = !!opts?.keepUnsyncedNotes && hasUnpushedSettings();
    if (flushSettled && (auth.status === 'authenticated' || auth.status === 'device_limit_reached')) {
      auth.encryptionKey.fill(0);
      auth.signingPrivateKey.fill(0);
      // Same guard: a still-running flush updates note rows, and under
      // sealed writes those updates need the local data key.
      clearLocalDataKey();
    }
    // A replaced phrase flushes nothing: the server takes no write from it.
    if (auth.status === 'phrase_replaced') {
      auth.encryptionKey?.fill(0);
      clearLocalDataKey();
    }

    // From here on the wipe is in progress: block new sync passes and
    // strip the in-flight one (if the flush above lost its mutex race
    // against it) of the right to persist cursor or heal state. Without
    // this, a pass outliving sign-out re-created privacynotes.lastSync
    // AFTER the removal below, and rows wiped locally but behind the
    // resurrected cursor were never re-pulled on the next same-user
    // sign-in. The finally guarantees resumeSync even when the wipe
    // throws (Dexie storage pressure, a blocked delete) - otherwise a
    // failed sign-out left a still-authenticated-looking tab whose
    // every sync pass silently no-oped. _authenticateWithPhrase also
    // calls resumeSync defensively.
    suspendSync();
    try {
      // Wipe secrets from both backing stores. The trust flag stays -
      // it's not a secret, just a UX preference, so the next sign-in
      // defaults to whatever the user last chose. Clearing it would
      // mean a user who bio-unlocked once, signed out, and re-signed-in
      // would default to untrusted (sessionStorage) and lose their
      // trusted-device convenience. See gap #28.
      logAuthEvent('auth:signout-wipe', { keepUnsynced: !!opts?.keepUnsyncedNotes });
      trustAwareStorage.removeItem(OAUTH_FLAG_KEY);
      trustAwareStorage.removeItem('privacynotes.lastSync');
      // Drop the fast-boot cache - a signed-out device must never boot
      // straight into the authenticated state. The registration marker
      // goes too so the next sign-in re-registers properly.
      clearCachedAccountFlags();
      clearRegistrationMarker();
      clearEverRegistered();
      clearReplacedAccount();
      clearLocalOnlyFlagsSync();
      // Drop the settings-panel figures (device list, quota, storage
      // subs) alongside the other account-scoped caches. Keyed by pubkey
      // so a stale entry could not be read by another account anyway,
      // but leaving it would keep a signed-out account's numbers on
      // disk for no reason. See accountPanelCache.ts.
      clearPanelCache();
      clearAccountScopedUiState();
      // The mass delete guard's hold names notes a forced sign-out keeps
      // (clearLocalDatabase below), so it stays with them; any other
      // sign-out wipes the notes and the hold together.
      if (!opts?.keepUnsyncedNotes) clearMassDeleteState();
      // The PIN hash/salt cache, lockout counters, and unlock marker are
      // account-scoped: the next account signing in on this browser must
      // not inherit them (the removed legacy-PIN migration once
      // resurrected exactly this cache into a new account's settings).
      clearPinCache();
      // Wipe notes + blob caches. Rows written under the seal are
      // ciphertext at rest and rows predating it are still plaintext,
      // and either way they are the prior account's data: leaving them
      // would also feed processPendingUploads on the next
      // sign-in. PUBKEY_OWNER_KEY survives so a same-user re-sign-in
      // skips the mismatch wipe; a different-user sign-in still gets
      // wiped via the check at the top of _authenticateWithPhrase.
      // Forced sign-outs pass keepUnsyncedNotes so dirty rows the flush
      // could not save survive until that same-user re-sign-in pushes
      // them (or the owner-mismatch wipe claims them).
      // A database that refuses the clear must not stop the rest: the tab
      // would stay on a vault whose sign-in has already ended, and whose
      // sync never runs again (liveSignIn.ts). What it leaves is sealed
      // under a key nobody holds any more.
      await clearLocalDatabase({ keepUnsyncedNotes: opts?.keepUnsyncedNotes }).catch((err: unknown) => {
        logAuthEvent('auth:signout-wipe-failed', { name: (err as Error | null)?.name });
      });
      await clearPhoneShareInbox();
      // The Smart connections index is memory of this tab, one vector per
      // note of the account that leaves; the next account's notes view
      // builds its own (beta.privacynotes.app #214 item 4).
      dropMeaningIndex();
      // Also clear the cached user-settings blob. Without this, signing
      // in as a different user in the same browser inherits the previous
      // user's `welcomeNoteSeeded: true` flag from localStorage, and the
      // welcome note never seeds for the new account. Another account's
      // sign-in still takes a kept cache with the owner-mismatch wipe. A kept
      // cache loses its PIN fields, and the tab's copy of them goes either way.
      clearLocalSettings(keepSettings);
      sessionRef.current = null;
      // scope MUST be 'local'. The supabase-js default is 'global',
      // which revokes the user's sessions on EVERY device server-side.
      // With this call wired into the SessionExpiredModal's only
      // button, the default turned each recovery into a fresh kill:
      // sign in again on one device, every other device's next token
      // refresh 400s (refresh_token_not_found), its modal pops, and
      // the loop repeats - fleet-wide, confirmed in the auth logs on
      // 2026-08-25 for multiple users. A voluntary single-device
      // sign-out seeded the same cascade. "Sign out everywhere" is a
      // deliberate feature if we ever want it, never a default.
      // A deadline, so a request that never answers (a token past its expiry
      // whose refresh hangs) cannot hold the sweep below for as long as the
      // browser keeps it (beta.privacynotes.app #211). The mark stays until
      // the request settles, and its late end sweeps again: the library can
      // write a refreshed session back before it gives up.
      if (localOnlySession) {
        // Local-only vaults hold no server session: skip the remote /logout
        // call and 4s deadline wait so sign-out stays instant and offline.
        clearSupabaseAuthKeys();
        announceSignOut();
        trustAwareStorage.removeItem(PHRASE_STORAGE_KEY);
        removeBiometricCredential();
        removePinWrappedPhrase();
        removePendingPhraseChange();
        clearLocalSettings(keepSettings);
        endSignOutMark(signOutMark);
        dropSessionSeal();
        setAuth({ status: 'onboarding' });
        return;
      }
      const remote = supabase.auth.signOut({ scope: 'local' });
      let remoteDeadline: ReturnType<typeof setTimeout> | undefined;
      const remoteAnswer = await Promise.race([
        remote.then((answer) => answer, () => ({ error: { name: 'AuthUnknownError' } })),
        new Promise<null>((resolve) => { remoteDeadline = setTimeout(() => resolve(null), 4000); }),
      ]);
      clearTimeout(remoteDeadline);
      const signOutError = remoteAnswer === null ? { name: 'deadline' } : remoteAnswer.error;
      // The call can decline and still report a clean sign-out: an access
      // token past its expiry whose refresh cannot reach the network returns
      // that error before auth-js reaches its own removal, leaving the
      // session on disk. The phrase is already gone by this point, so the
      // next boot cannot take the stored-phrase path and self-heal - it
      // hydrates whatever session it finds instead. The sweep is what makes
      // the removal independent of the network; the account-deletion path
      // has always done the same.
      if (signOutError) logAuthEvent('auth:signout-remote-failed', { name: signOutError.name });
      // The same question as after the flush, for the wait on the auth
      // server: a sign-in that went live meanwhile keeps its session,
      // phrase and settings, and no notice signs its tabs out.
      if (!ownsLocalData(tabPubkey) || !holdsSignOutMark(signOutMark)) {
        endSignOutMark(signOutMark);
        logAuthEvent('auth:signout-early-return', { reason: 'taken-during-remote', status: auth.status });
        setAuth({ status: 'onboarding' });
        return;
      }
      clearSupabaseAuthKeys();
      // The end, told and cleaned again. Work that began after the first
      // notice, such as a tab opened during the flush, could write a
      // credential meanwhile: this notice makes every stamp taken during the
      // sign-out stale, and the removals take what was written before it.
      // Notice first, so a write in between is refused or undone by its own
      // second check (liveSignIn.ts).
      announceSignOut();
      trustAwareStorage.removeItem(PHRASE_STORAGE_KEY);
      removeBiometricCredential();
      removePinWrappedPhrase();
      removePendingPhraseChange();
      clearLocalSettings(keepSettings);
      if (remoteAnswer !== null) {
        endSignOutMark(signOutMark);
        // Only now: auth-js read the session through the seal for /logout.
        dropSessionSeal();
      } else {
        void remote.then(() => {
          if (!holdsSignOutMark(signOutMark)) return;
          clearSupabaseAuthKeys();
          endSignOutMark(signOutMark);
          dropSessionSeal();
        }, () => {});
      }
      setAuth({ status: 'onboarding' });
    } finally {
      resumeSync();
    }
  }

  /**
   * Hard sign-out triggered by a server-side signal (e.g. device was
   * revoked from another device, caught via the heartbeat RPC). Same
   * cleanup as `signOut` plus a console log so the cause is traceable.
   */
  async function forceSignOut(reason?: string) {
    if (reason) console.info('[auth] forced sign-out:', reason);
    // Server-triggered - the user never chose data destruction, so
    // unsynced rows survive the wipe when the final flush cannot reach
    // the server. They push after the next same-pubkey sign-in.
    await signOut({ keepUnsyncedNotes: true });
  }

  const { releaseCustody, adoptCustody } = useCustody({ supabase, auth, setAuth });

  const { refreshProStatus } = useProStatus({
    supabase,
    auth,
    setAuth,
    retryRegistrationFromLimit,
  });

  return (
    <AuthContext.Provider
      value={{
        auth,
        supabase,
        signInWithPhrase,
        unlockLocally,
        createLocalVault,
        graduateLocalVault,
        revalidationExpired,
        signInWithOAuth,
        signUpWithEmail,
        signInWithEmail,
        completeDesktopOAuth,
        signOut,
        resolveDeviceLimit,
        cancelLocalOnlyGraduation,
        forceSignOut,
        refreshProStatus,
        completeCustodyChoice,
        retryOAuthHydration,
        abandonOAuthHydration,
        releaseCustody,
        adoptCustody,
        adoptNewPhrase,
        adoptWithProvider,
        adoptWithEmail,
        phraseChangeActor,
        loadPhraseChange: phraseChangeModule,
        changePhrase,
        continuePhraseChange,
        leavePhraseChange,
        finishPhraseChangeWithPin,
      }}
    >
      {children}
      <MfaPromptLayer request={mfaPrompt} />
      {switchAsk && (
        <ConfirmModal
          title={i18n.t('auth:signIn.switchTitle')}
          confirmLabel={i18n.t('auth:signIn.switchConfirm')}
          variant="info"
          onConfirm={() => answerAccountSwitch(true)}
          onClose={() => answerAccountSwitch(false)}
        >
          {i18n.t('auth:signIn.switchBody')}
        </ConfirmModal>
      )}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
