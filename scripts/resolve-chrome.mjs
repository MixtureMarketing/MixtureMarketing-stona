#!/usr/bin/env node
// MIX-2554 r2 (R2-1): wypisuje ścieżkę Chrome dla Lighthouse (stdout), rc 0.
// Brak przeglądarki = JEDNA linia na stderr z listą prób, rc 3 (bez śladu stosu).
// Źródła i kolejność: scripts/lib/chromeResolver.mjs. CHROME_RESOLVE_ZRODLA=env,puppeteer,install,system
// zawęża źródła (np. bez pobierania: env,puppeteer,system). Pamięć pobrania: .cache/chrome/ w repo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveChrome, zrodlaZEnv } from './lib/chromeResolver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, '.cache', 'chrome');

function isExec(p) {
  try {
    if (!fs.statSync(p).isFile()) return false;
    fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function puppeteerPath() {
  const p = await import('puppeteer');
  return p.default.executablePath();
}

// Odpowiednik `npx @puppeteer/browsers install chrome@stable --path .cache/chrome` (pakiet lokalny,
// zależność puppeteer), bez wyjścia na stdout (stdout = tylko ścieżka).
async function install() {
  const b = await import('@puppeteer/browsers');
  const platform = b.detectBrowserPlatform();
  if (!platform) throw new Error('nieznana platforma');
  const buildId = await b.resolveBuildId(b.Browser.CHROME, platform, 'stable');
  const r = await b.install({ browser: b.Browser.CHROME, buildId, cacheDir: CACHE });
  return r.executablePath;
}

try {
  const r = await resolveChrome({
    env: process.env,
    isExec,
    puppeteerPath,
    install,
    zrodla: zrodlaZEnv(process.env.CHROME_RESOLVE_ZRODLA),
  });
  if (!r.path) {
    process.stderr.write(
      `resolve-chrome: brak Chrome/Chromium; próbowano: ${r.tried.join('; ')}\n`,
    );
    process.exit(3);
  }
  process.stderr.write(`resolve-chrome: ${r.source}: ${r.path}\n`);
  process.stdout.write(`${r.path}\n`);
} catch (e) {
  process.stderr.write(`resolve-chrome: błąd: ${String(e?.message ?? e).split('\n')[0]}\n`);
  process.exit(3);
}
