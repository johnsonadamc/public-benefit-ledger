#!/usr/bin/env node
// Runs before the site build. Copies the source watcher's memory (state.json on
// the `watcher-state` branch) to .cache/watcher-state.json so the site can say
// when sources were last checked. If it cannot be fetched, the build goes on
// and the site simply leaves that line out; it never shows a guessed date.
//
// WATCHER_STATE_URL overrides where it is read from (for example a local file
// path when testing).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, '.cache', 'watcher-state.json');
const from = process.env.WATCHER_STATE_URL || 'https://raw.githubusercontent.com/johnsonadamc/public-benefit-ledger/watcher-state/state.json';

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.rmSync(out, { force: true }); // never build from an older copy
try {
  const text = /^https?:/.test(from)
    ? await fetch(from, { signal: AbortSignal.timeout(15_000) }).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); })
    : fs.readFileSync(from, 'utf8');
  JSON.parse(text); // must be valid JSON
  fs.writeFileSync(out, text);
  console.log(`watcher state: copied from ${from}`);
} catch (e) {
  console.warn(`watcher state: could not read ${from} (${e.message}); the site will not show when sources were last checked.`);
}
