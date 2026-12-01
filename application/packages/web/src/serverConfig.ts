/**
 * Runtime self-hosted server configuration.
 *
 * Resolution order:
 * 1. Runtime user override persisted in localStorage (`mynotes.serverUrl` / `mynotes.serverAnonKey`)
 * 2. Build-time `VITE_API_URL` / `VITE_API_KEY`
 * 3. Legacy build-time `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`
 * 4. Fallback (`http://localhost:8080` and `mynotes-selfhosted-anon-key`) so precompiled binaries boot offline cleanly
 */

const SERVER_URL_KEY = 'mynotes.serverUrl';
const SERVER_ANON_KEY = 'mynotes.serverAnonKey';
const DEFAULT_FALLBACK_URL = 'http://localhost:8080';
const DEFAULT_FALLBACK_ANON_KEY = 'mynotes-selfhosted-anon-key';

export function normalizeServerUrl(raw: string | undefined | null): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  // Allow explicit http(s):// URLs or bare host:port (auto-prefix http:// for loopback/LAN, https:// otherwise)
  if (/^https?:\/\//i.test(trimmed)) {
    const u = new URL(trimmed);
    return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
  }
  const scheme = /^(localhost|127\.0\.0\.1|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(trimmed)
    ? 'http://'
    : 'https://';
  const u = new URL(`${scheme}${trimmed}`);
  return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
}

export function getBuildDefaultServerUrl(): string {
  const envUrl =
    (import.meta.env.VITE_API_URL as string | undefined) ||
    (import.meta.env.VITE_SUPABASE_URL as string | undefined);
  try {
    return normalizeServerUrl(envUrl) || DEFAULT_FALLBACK_URL;
  } catch {
    return DEFAULT_FALLBACK_URL;
  }
}

export function getBuildDefaultAnonKey(): string {
  return (
    (import.meta.env.VITE_API_KEY as string | undefined) ||
    (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
    DEFAULT_FALLBACK_ANON_KEY
  ).trim();
}

export function getStoredServerUrl(): string | null {
  try {
    const raw = localStorage.getItem(SERVER_URL_KEY);
    if (!raw) return null;
    const norm = normalizeServerUrl(raw);
    return norm || null;
  } catch {
    return null;
  }
}

export function getServerUrl(): string {
  return getStoredServerUrl() || getBuildDefaultServerUrl();
}

export function getServerAnonKey(): string {
  try {
    const stored = localStorage.getItem(SERVER_ANON_KEY)?.trim();
    if (stored) return stored;
  } catch {
    // ignore storage failures
  }
  return getBuildDefaultAnonKey();
}

export function setServerConfig(url: string, anonKey?: string): string {
  const normalized = url.trim() ? normalizeServerUrl(url) : '';
  try {
    if (normalized) {
      localStorage.setItem(SERVER_URL_KEY, normalized);
    } else {
      localStorage.removeItem(SERVER_URL_KEY);
    }
    const cleanKey = (anonKey ?? '').trim();
    if (cleanKey) {
      localStorage.setItem(SERVER_ANON_KEY, cleanKey);
    } else {
      localStorage.removeItem(SERVER_ANON_KEY);
    }
  } catch {
    // ignore storage failures
  }
  return getServerUrl();
}

export function resetServerConfig(): void {
  try {
    localStorage.removeItem(SERVER_URL_KEY);
    localStorage.removeItem(SERVER_ANON_KEY);
  } catch {
    // ignore
  }
}

export async function probeServerHealth(url: string): Promise<{ ok: boolean; error?: string }> {
  let target = '';
  try {
    target = normalizeServerUrl(url);
  } catch {
    return { ok: false, error: 'Invalid server URL' };
  }
  if (!target) {
    return { ok: false, error: 'Enter a server URL first' };
  }
  try {
    const res = await fetch(`${target}/healthz`, { method: 'GET', cache: 'no-store' });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const body = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    if (!body || body.ok !== true) {
      return {
        ok: false,
        error: 'Endpoint responded 200 OK, but it is not a My Notes backend (/healthz must return JSON {"ok":true}).',
      };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Connection failed' };
  }
}
