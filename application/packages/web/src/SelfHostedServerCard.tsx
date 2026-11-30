import { useState } from 'react';
import {
  getBuildDefaultAnonKey,
  getBuildDefaultServerUrl,
  getServerAnonKey,
  getServerUrl,
  probeServerHealth,
  resetServerConfig,
  setServerConfig,
} from './serverConfig';
import { ArrowsClockwise, Check, HardDrives } from './icons';
import { Button } from './ui/Button';

interface Props {
  compact?: boolean;
}

export function SelfHostedServerCard({ compact = false }: Props) {
  const [url, setUrl] = useState(() => getServerUrl());
  const [anonKey, setAnonKey] = useState(() => getServerAnonKey());
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);
  const [expanded, setExpanded] = useState(!compact);

  const buildDefaultUrl = getBuildDefaultServerUrl();
  const buildDefaultKey = getBuildDefaultAnonKey();
  const dirty = url.trim() !== getServerUrl() || anonKey.trim() !== getServerAnonKey();

  async function handleTest() {
    setTesting(true);
    setStatus(null);
    const res = await probeServerHealth(url);
    setTesting(false);
    if (res.ok) {
      setStatus({ kind: 'ok', msg: 'Connected cleanly (/healthz OK).' });
    } else {
      setStatus({ kind: 'err', msg: res.error || 'Could not reach server.' });
    }
  }

  function handleSave() {
    try {
      const saved = setServerConfig(url, anonKey === buildDefaultKey ? '' : anonKey);
      setUrl(saved);
      setStatus({ kind: 'ok', msg: 'Saved. Reloading to apply server endpoint…' });
      window.setTimeout(() => window.location.reload(), 300);
    } catch {
      setStatus({ kind: 'err', msg: 'Invalid URL. Enter an http:// or https:// address.' });
    }
  }

  function handleReset() {
    resetServerConfig();
    setUrl(buildDefaultUrl);
    setAnonKey(buildDefaultKey);
    setStatus({ kind: 'ok', msg: 'Reset to default server. Reloading…' });
    window.setTimeout(() => window.location.reload(), 300);
  }

  if (compact && !expanded) {
    return (
      <div className="rounded-lg border border-[var(--wl-line)] bg-[var(--wl-bg)] px-4 py-2.5 flex items-center justify-between gap-3 text-small">
        <span className="inline-flex items-center gap-2 text-[var(--wl-sub)] min-w-0">
          <HardDrives aria-hidden="true" className="shrink-0" />
          <span className="truncate">
            Self-Hosted Server: <strong className="font-mono text-xs text-[var(--wl-ink)]">{getServerUrl()}</strong>
          </span>
        </span>
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="shrink-0 text-xs font-medium text-accent hover:underline"
        >
          Configure
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-divider bg-surface-1 p-4 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 text-body font-semibold text-pn">
            <HardDrives aria-hidden="true" className="shrink-0" />
            Self-Hosted Server URL
          </div>
          <p className="text-meta text-pn-sub mt-0.5">
            Point My Notes at your self-hosted PostgreSQL 18 backend, or use Offline / Local-Only mode without a server.
          </p>
        </div>
        {compact && (
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="text-meta text-pn-sub hover:text-pn"
          >
            Hide
          </button>
        )}
      </div>

      <div className="space-y-2">
        <label className="block">
          <span className="text-meta text-pn-sub block mb-1">Server URL</span>
          <input
            type="url"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setStatus(null);
            }}
            placeholder="https://notes.yourdomain.com or http://localhost:8080"
            className="w-full rounded-md border border-divider bg-surface-0 px-3 py-2 text-small font-mono text-pn focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </label>

        <div>
          <button
            type="button"
            onClick={() => setShowKey((v) => !v)}
            className="text-meta text-pn-sub hover:text-pn underline"
          >
            {showKey ? 'Hide API / Anon Key' : 'Advanced: API / Anon Key'}
          </button>
          {showKey && (
            <label className="block mt-2">
              <span className="text-meta text-pn-sub block mb-1">Server API Key (`ANON_KEY`)</span>
              <input
                type="text"
                value={anonKey}
                onChange={(e) => {
                  setAnonKey(e.target.value);
                  setStatus(null);
                }}
                placeholder={buildDefaultKey}
                className="w-full rounded-md border border-divider bg-surface-0 px-3 py-2 text-small font-mono text-pn focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </label>
          )}
        </div>
      </div>

      {status && (
        <p className={`text-meta flex items-center gap-1.5 ${status.kind === 'ok' ? 'text-success' : 'text-danger'}`}>
          {status.kind === 'ok' && <Check aria-hidden="true" className="shrink-0" />}
          <span>{status.msg}</span>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          icon={<ArrowsClockwise aria-hidden="true" />}
          onClick={handleTest}
          disabled={testing}
        >
          {testing ? 'Testing…' : 'Test Connection'}
        </Button>
        <Button
          variant="primary"
          icon={<Check aria-hidden="true" />}
          onClick={handleSave}
          disabled={!dirty && url.trim() === getServerUrl() && status?.kind !== 'ok'}
        >
          Save &amp; Reconnect
        </Button>
        <Button
          variant="secondary"
          icon={<ArrowsClockwise aria-hidden="true" />}
          onClick={handleReset}
        >
          Reset Default
        </Button>
      </div>
    </div>
  );
}
