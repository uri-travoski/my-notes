/**
 * Host detection for the marketing/app domain split.
 *
 * The app lives on use.privacynotes.app. The apex is the marketing
 * site, and it sends a signed-in visitor on to the app host, where they
 * sign in. One bundle, one deploy - behavior switches on the runtime
 * hostname, exactly like demo.ts does for try.privacynotes.app.
 *
 * This module intentionally imports NO app modules so early boot code
 * (main.tsx) can read it without dragging anything else in.
 *
 * worker.ts mirrors these hostnames by hand (separate bundle, cannot
 * import app code) - keep them in sync.
 *
 * Spec: docs/internal/domain-split.md (retirement phase, apex sunset model)
 */

import { getServerUrl } from './serverConfig';

/** Local self-hosted web origin (Vite / web UI). */
export const LOCAL_WEB_ORIGIN =
  ((typeof import.meta !== 'undefined' && (import.meta.env?.VITE_WEB_URL as string | undefined)) || '')
    .trim()
    .replace(/\/+$/, '') || 'http://localhost:5173';

/** The dedicated app host. */
const APP_HOSTNAME = 'localhost';
export const APP_ORIGIN = LOCAL_WEB_ORIGIN;

/** The web origin (canonical local or self-hosted base URL). */
export const APEX_ORIGIN = LOCAL_WEB_ORIGIN;

/** Self-hosted checkout / account origin (local web origin). */
export const PAY_ORIGIN = LOCAL_WEB_ORIGIN;

/** GitHub Releases URL for My Notes builds and manifests. */
export const RELEASES_ORIGIN = 'https://github.com/uri-travoski/my-notes/releases';

/** Local / self-hosted backend origin for map data. */
export const MAP_ORIGIN = 'http://localhost:8080';

/** Local / self-hosted backend origin for optional plugins. */
export const PLUGINS_ORIGIN = 'http://localhost:8080';

/** Active backend origin for file storage (from runtime Server URL setting). */
export function getFilesOrigin(): string {
  return getServerUrl();
}
export const FILES_ORIGIN = 'http://localhost:8080';

/** Self-hosted builds always run in self-hosted mode (`usesOfficialServer() === false`). */
const OFFICIAL_SYNC_HOSTNAME = '__self_hosted_only__';

export function usesOfficialServer(): boolean {
  return isOfficialSyncUrl(getServerUrl());
}

/** True when this address matches the legacy hosted sync host (always false for self-hosted URLs). */
export function isOfficialSyncUrl(url: string | undefined): boolean {
  try {
    return new URL(url ?? '').hostname === OFFICIAL_SYNC_HOSTNAME;
  } catch {
    return false;
  }
}

export const APP_STORE_ID = '6785958812';
export const APP_STORE_URL = 'https://github.com/uri-travoski/my-notes/releases';
export const PLAY_STORE_URL = 'https://github.com/uri-travoski/my-notes/releases';

let cachedApp: boolean | null = null;
let cachedApex: boolean | null = null;
let cachedBeta: boolean | null = null;

export const BETA_ORIGIN = LOCAL_WEB_ORIGIN;
export const BETA_DEMO_URL = `${LOCAL_WEB_ORIGIN}/?demo=1`;
export const BETA_CHANGELOG_URL = `${LOCAL_WEB_ORIGIN}/changelog`;

export function isBetaHost(): boolean {
  if (cachedBeta !== null) return cachedBeta;
  try {
    const host = typeof window !== 'undefined' ? window.location.hostname : '';
    cachedBeta =
      host === 'localhost' && new URLSearchParams(window.location.search).get('betahost') === '1';
  } catch {
    cachedBeta = false;
  }
  return cachedBeta;
}

export function isAppHost(): boolean {
  if (cachedApp !== null) return cachedApp;
  try {
    cachedApp =
      typeof window !== 'undefined' &&
      window.location.hostname === APP_HOSTNAME &&
      new URLSearchParams(window.location.search).get('apphost') === '1';
  } catch {
    cachedApp = false;
  }
  return cachedApp;
}

export function isApexHost(): boolean {
  if (cachedApex !== null) return cachedApex;
  try {
    cachedApex =
      typeof window !== 'undefined' &&
      window.location.hostname === 'localhost' &&
      new URLSearchParams(window.location.search).get('apexhost') === '1';
  } catch {
    cachedApex = false;
  }
  return cachedApex;
}
