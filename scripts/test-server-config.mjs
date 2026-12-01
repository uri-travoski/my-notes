#!/usr/bin/env node
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const serverConfigPath = fileURLToPath(new URL('../application/packages/web/src/serverConfig.ts', import.meta.url));
const src = readFileSync(serverConfigPath, 'utf8')
  .replace(/import\.meta\.env\.VITE_API_URL/g, 'globalThis.__TEST_ENV.VITE_API_URL')
  .replace(/import\.meta\.env\.VITE_SUPABASE_URL/g, 'globalThis.__TEST_ENV.VITE_SUPABASE_URL')
  .replace(/import\.meta\.env\.VITE_API_KEY/g, 'globalThis.__TEST_ENV.VITE_API_KEY')
  .replace(/import\.meta\.env\.VITE_SUPABASE_ANON_KEY/g, 'globalThis.__TEST_ENV.VITE_SUPABASE_ANON_KEY');

const bundled =
  stripTypeScriptTypes(src, { mode: 'strip' }).replace(/export\s+((?:async\s+)?function\s+)/g, '$1') +
  '\nmodule.exports = { normalizeServerUrl, getBuildDefaultServerUrl, getBuildDefaultAnonKey, getStoredServerUrl, getServerUrl, getServerAnonKey, setServerConfig, resetServerConfig, probeServerHealth };\n';

function loadModule(env = {}) {
  const store = new Map();
  const exp = {};
  const ctx = vm.createContext({
    URL,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    globalThis: { __TEST_ENV: env },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }),
    exports: exp,
    module: { exports: exp },
  });
  ctx.globalThis.fetch = ctx.fetch;
  ctx.globalThis.localStorage = ctx.localStorage;
  vm.runInContext(bundled, ctx);
  return { mod: ctx.module.exports, store };
}

test('normalizeServerUrl formats HTTP/HTTPS, ports, trailing slashes, and hostnames accurately', () => {
  const { mod } = loadModule();
  assert.equal(mod.normalizeServerUrl(''), '');
  assert.equal(mod.normalizeServerUrl('   https://notes.example.com///  '), 'https://notes.example.com');
  assert.equal(mod.normalizeServerUrl('http://localhost:8080/'), 'http://localhost:8080');
  assert.equal(mod.normalizeServerUrl('localhost:8080'), 'http://localhost:8080');
  assert.equal(mod.normalizeServerUrl('192.168.1.42:8080/sub/'), 'http://192.168.1.42:8080/sub');
  assert.equal(mod.normalizeServerUrl('notes.myserver.org/api/'), 'https://notes.myserver.org/api');
  assert.equal(mod.normalizeServerUrl('[::1]:8080'), 'http://[::1]:8080');
});

test('runtime localStorage override takes precedence over build-time env and resets cleanly', () => {
  const { mod } = loadModule({
    VITE_API_URL: 'https://build.example.com/',
    VITE_API_KEY: 'build-key-123',
  });
  assert.equal(mod.getServerUrl(), 'https://build.example.com');
  assert.equal(mod.getServerAnonKey(), 'build-key-123');

  mod.setServerConfig('10.0.0.5:8080/', 'runtime-key-999');
  assert.equal(mod.getServerUrl(), 'http://10.0.0.5:8080');
  assert.equal(mod.getServerAnonKey(), 'runtime-key-999');

  mod.resetServerConfig();
  assert.equal(mod.getServerUrl(), 'https://build.example.com');
  assert.equal(mod.getServerAnonKey(), 'build-key-123');
});

test('legacy VITE_SUPABASE_* env fallback and offline fallback work when VITE_API_* omitted', () => {
  const withLegacy = loadModule({ VITE_SUPABASE_URL: 'https://legacy.example.com', VITE_SUPABASE_ANON_KEY: 'legacy-key' }).mod;
  assert.equal(withLegacy.getServerUrl(), 'https://legacy.example.com');
  assert.equal(withLegacy.getServerAnonKey(), 'legacy-key');

  const noEnv = loadModule({}).mod;
  assert.equal(noEnv.getServerUrl(), 'http://localhost:8080');
  assert.equal(noEnv.getServerAnonKey(), 'mynotes-selfhosted-anon-key');
});

test('probeServerHealth rejects unrelated 200 OK text services and accepts My Notes JSON healthz', async () => {
  const plainTextMock = await (async () => {
    const store = new Map();
    const exp = {};
    const ctx = vm.createContext({
      URL,
      localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
      globalThis: { __TEST_ENV: {} },
      fetch: async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token o'); } }),
      exports: exp,
      module: { exports: exp },
    });
    vm.runInContext(bundled, ctx);
    return ctx.module.exports.probeServerHealth('http://localhost:8080');
  })();
  assert.equal(plainTextMock.ok, false);

  const validMock = await loadModule({}).mod.probeServerHealth('http://localhost:8787');
  assert.equal(validMock.ok, true);
});
