#!/usr/bin/env node
// Source watcher. Checks each watched source, compares it with the last run,
// and opens a GitHub issue for anything new or changed. It never edits ledger
// data: a weekly Claude task turns each issue into a pull request for review.
//
// Usage:
//   node scripts/watch-sources.mjs --state <dir> [--dry-run]
//   node scripts/watch-sources.mjs --state <dir> --heartbeat   (weekly checks)
//
// State lives in <dir>/state.json and <dir>/snapshots/, which the workflow keeps
// on the `watcher-state` branch. The first run of a source records a baseline
// and opens no issue.
//
// The heartbeat (Mondays) also reads <dir>/state.json and watch/expected.yaml:
// it alerts on sources that have failed several days running and on expected
// disclosures whose look-after date has passed, and on the first Monday of a
// month with nothing to report it posts a short "all quiet" note.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { decode } from 'html-entities';
import { watchList as listSources, brokenSources, loadExpected, dueExpected, isFirstMondayOfMonth } from '../lib/watcher.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// sec.gov refuses requests unless the user agent names a contact email.
const UA = process.env.SOURCE_USER_AGENT || 'Public Benefit Ledger pensacolaatlas@proton.me';
export const BROKEN_AFTER = 3; // consecutive failed runs before a source-broken issue
export const STALE_DAYS = 8; // source-change issues older than this trigger the heartbeat issue
const SITE_URL = 'https://public-benefit-ledger.vercel.app/';
const SITE_MARKER = 'not affiliated with';

// ---------- pure helpers (tested in tests/watch.test.mjs) ----------

/** Visible text of an HTML page, one block per line. Prefers <main> to skip navigation and footers. */
export function extractText(html) {
  const main = html.match(/<main[\s>][\s\S]*?<\/main>/i);
  let s = main ? main[0] : html;
  s = s.replace(/<(script|style|noscript|template|svg)[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<\/?(p|div|li|h[1-6]|tr|td|th|br|section|article|header|footer|ul|ol|table|blockquote)[^>]*>/gi, '\n');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decode(s);
  return s.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

/** Distinct same-site links on a listing page that match the pattern, in page order. */
export function indexLinks(html, pattern, ignore = []) {
  const re = new RegExp(pattern);
  const out = [];
  for (const m of html.matchAll(/href="([^"#?]+)"/g)) {
    const href = m[1].replace(/^https?:\/\/[^/]+/, '').replace(/\/$/, '');
    if (re.test(href) && !ignore.includes(href) && !out.includes(href)) out.push(href);
  }
  return out;
}

/** Recent filings of the watched forms from EDGAR's submissions JSON. */
export function edgarFilings(json, forms) {
  const r = json?.filings?.recent ?? {};
  const out = [];
  for (let i = 0; i < (r.accessionNumber ?? []).length; i++) {
    if (!forms.includes(r.form[i])) continue;
    out.push({ accession: r.accessionNumber[i], form: r.form[i], date: r.filingDate[i], doc: r.primaryDocument[i], description: r.primaryDocDescription?.[i] ?? '' });
  }
  return out;
}

export function edgarUrl(cik, f) {
  return `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${f.accession.replace(/-/g, '')}/${f.doc}`;
}

/** Lines added and removed between two snapshots (order-insensitive, which is enough for a summary). */
export function lineDiff(before, after, max = 40) {
  const a = new Set(before.split('\n'));
  const b = new Set(after.split('\n'));
  const added = [...b].filter((l) => !a.has(l));
  const removed = [...a].filter((l) => !b.has(l));
  return { added: added.slice(0, max), removed: removed.slice(0, max), more: Math.max(0, added.length - max) + Math.max(0, removed.length - max) };
}

/**
 * Compares one fetched result with saved state. Returns the new state for the
 * source and, if something changed, an issue to open. `result` is
 * { ok: true, kind, items | text | hash } or { ok: false, error }.
 */
export function compare(source, prev = {}, result, today) {
  const state = { ...prev, last_checked: today };
  if (!result.ok) {
    state.failures = (prev.failures ?? 0) + 1;
    state.last_error = result.error;
    const issue = state.failures === BROKEN_AFTER ? {
      label: 'source-broken',
      title: `Source could not be loaded: ${source.title}`,
      body: `The watcher could not load this source on ${BROKEN_AFTER} runs in a row. The page may have moved, or the host may refuse automated requests.\n\n` +
        `- Source: ${source.url}\n- Last error: \`${result.error}\`\n\n` +
        `If the host refuses GitHub's runners (sec.gov does this), check it by hand or from a Claude session whose environment allows it. This issue closes itself when the source loads again.`,
    } : null;
    return { state, issue };
  }
  state.failures = 0;
  state.last_ok = today;
  delete state.last_error;
  // A source the watcher has tracked but never loaded (every earlier check failed) is not new:
  // for EDGAR, list everything on its first successful load rather than silently baselining it.
  const neverLoaded = prev.last_checked !== undefined && prev.last_ok === undefined;
  const first = prev.seen === undefined && prev.hash === undefined && !(source.kind === 'edgar' && neverLoaded);

  if (source.kind === 'edgar' || source.kind === 'index') {
    const seen = new Set(prev.seen ?? []);
    const keyOf = (x) => (typeof x === 'string' ? x : x.accession);
    const fresh = result.items.filter((x) => !seen.has(keyOf(x)));
    state.seen = [...new Set([...(prev.seen ?? []), ...result.items.map(keyOf)])].slice(-500);
    if (first || fresh.length === 0) return { state, issue: null };
    const lines = source.kind === 'edgar'
      ? fresh.map((f) => `- ${f.form} filed ${f.date}${f.description ? ` (${f.description})` : ''}: ${edgarUrl(source.cik, f)}`)
      : fresh.map((href) => `- ${new URL(href, source.url).href}`);
    return {
      state,
      issue: {
        label: 'source-change',
        title: `${source.kind === 'edgar' ? 'New SEC filing' : 'New posts'}: ${source.title} (${today})`,
        body: `The watcher found ${fresh.length} new ${source.kind === 'edgar' ? 'filing(s)' : 'link(s)'} on ${source.url}:\n\n${lines.join('\n')}\n\n` +
          'Most will not be about public benefit commitments. The weekly update reads each one and either proposes ledger records in a pull request or closes this issue with a one-line reason.',
      },
    };
  }

  // page
  state.hash = result.hash;
  if (first || prev.hash === result.hash) return { state, issue: null, snapshot: result.text };
  let detail = 'The file changed (no text comparison for PDFs). Open it and compare with the cited quotes.';
  if (result.text != null && prev.text != null) {
    const d = lineDiff(prev.text, result.text);
    const fmt = (sign, ls) => ls.map((l) => `${sign} ${l.slice(0, 400)}`).join('\n');
    detail = '```diff\n' + [fmt('-', d.removed), fmt('+', d.added)].filter(Boolean).join('\n') + '\n```' + (d.more ? `\n…and ${d.more} more changed lines.` : '');
  }
  return {
    state,
    snapshot: result.text,
    issue: {
      label: 'source-change',
      title: `Page changed: ${source.title} (${today})`,
      body: `The text of ${source.url} changed since the last check.${source.ledger_source_id ? ` The ledger cites it as \`${source.ledger_source_id}\`.` : ''}\n\n${detail}\n\n` +
        'The weekly update checks whether any cited quote or figure is affected and proposes a pull request, or closes this issue with a one-line reason. Wording changes in navigation or related-post lists are usually not relevant.',
    },
  };
}

// ---------- I/O ----------

function watchList() {
  return listSources(root);
}

async function get(url) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { body: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') ?? '' };
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw last;
}

async function check(source) {
  try {
    const { body, type } = await get(source.url);
    if (source.kind === 'edgar') return { ok: true, items: edgarFilings(JSON.parse(body.toString('utf8')), source.forms) };
    const html = body.toString('utf8');
    if (source.kind === 'index') return { ok: true, items: indexLinks(html, source.link_pattern, source.ignore_links ?? []) };
    const pdf = type.includes('pdf') || body.subarray(0, 4).toString() === '%PDF';
    const text = pdf ? null : extractText(html);
    const hash = crypto.createHash('sha256').update(pdf ? body : text).digest('hex');
    return { ok: true, text, hash };
  } catch (e) {
    return { ok: false, error: String(e.message ?? e).slice(0, 200) };
  }
}

async function gh(method, endpoint, body) {
  const repo = process.env.GITHUB_REPOSITORY;
  const res = await fetch(`https://api.github.com/repos/${repo}/${endpoint}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'public-benefit-ledger-watcher' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`GitHub ${method} ${endpoint}: HTTP ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

async function openIssues(label) {
  return gh('GET', `issues?state=open&labels=${encodeURIComponent(label)}&per_page=100`);
}

async function fileIssue(issue, dryRun) {
  if (dryRun) { console.log(`\n[dry run] would open issue [${issue.label}] ${issue.title}\n${issue.body}\n`); return; }
  const existing = await openIssues(issue.label);
  const same = existing.find((i) => i.title === issue.title);
  if (same) { console.log(`issue already open: #${same.number}`); return; }
  const made = await gh('POST', 'issues', { title: issue.title, body: issue.body, labels: [issue.label] });
  console.log(`opened issue #${made.number}: ${issue.title}`);
}

async function closeBrokenIssue(source, dryRun) {
  if (dryRun) return;
  const title = `Source could not be loaded: ${source.title}`;
  for (const i of await openIssues('source-broken')) {
    if (i.title !== title) continue;
    await gh('POST', `issues/${i.number}/comments`, { body: 'The source loaded again, so this issue is closed automatically.' });
    await gh('PATCH', `issues/${i.number}`, { state: 'closed' });
    console.log(`closed issue #${i.number}`);
  }
}

/**
 * The heartbeat's findings, as plain data (tested in tests/watch.test.mjs).
 * Returns { problems: [string], expectedIssues: [issue], quiet: boolean }.
 */
export function heartbeatFindings({ state, titles, expected, staleIssues = [], siteProblem = null, today }) {
  const problems = [];
  if (staleIssues.length) problems.push(`${staleIssues.length} source-change issue(s) have been open more than ${STALE_DAYS} days (${staleIssues.map((i) => `#${i.number}`).join(', ')}). The weekly Claude update may have stopped: check its run history at claude.ai/code under scheduled tasks.`);
  if (siteProblem) problems.push(siteProblem);
  for (const s of brokenSources(state, titles, BROKEN_AFTER)) {
    problems.push(`${s.title} could not be loaded on the last ${s.failures} daily checks${s.lastError ? ` (last error: ${s.lastError})` : ''}${s.lastOk ? `; it last loaded on ${s.lastOk}` : '; it has not loaded since the watcher started tracking it'}. Changes to it are not being seen until this is fixed.`);
  }
  const expectedIssues = dueExpected(expected, today).map((e) => ({
    label: 'expected-disclosure',
    title: `Look for: ${e.what}`,
    body: `On ${e.stated}, Anthropic said this would be published (citation \`${e.created_by_citation_id}\`). The look-after date in \`watch/expected.yaml\` (${e.look_after}) has passed.\n\n` +
      'Check Anthropic\'s newsroom and SEC filings for it. If it has been published, add it with the ingest-source skill and set the entry to `status: published` with its `published_source_id`. If not, move `look_after` to the next date worth checking. The site keeps describing it neutrally as not yet disclosed either way.' +
      (e.note ? `\n\nNote on this entry: ${e.note}` : ''),
  }));
  return { problems, expectedIssues, quiet: problems.length === 0 && expectedIssues.length === 0 };
}

async function heartbeat(dryRun, stateDir) {
  const statePath = path.join(stateDir, 'state.json');
  const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : {};
  const titles = Object.fromEntries(watchList().map((s) => [s.id, s.title]));
  const expected = loadExpected(root);
  const now = new Date();
  const today = now.toISOString().slice(0, 10);

  const staleIssues = dryRun ? [] : (await openIssues('source-change')).filter((i) => Date.now() - Date.parse(i.created_at) > STALE_DAYS * 864e5);
  let siteProblem = null;
  try {
    const { body } = await get(SITE_URL);
    if (!body.toString('utf8').toLowerCase().includes(SITE_MARKER)) siteProblem = `${SITE_URL} loaded but the independence notice was not found on it.`;
  } catch (e) {
    siteProblem = `${SITE_URL} did not load: ${e.message}`;
  }

  const { problems, expectedIssues, quiet } = heartbeatFindings({ state, titles, expected, staleIssues, siteProblem, today });
  if (problems.length) await fileIssue({ label: 'watcher-alert', title: `Weekly check needs attention (${today})`, body: problems.map((p) => `- ${p}`).join('\n') }, dryRun);
  for (const issue of expectedIssues) await fileIssue(issue, dryRun);
  if (!quiet) return;
  console.log('heartbeat: all good');
  if (isFirstMondayOfMonth(now)) await allQuiet(today, Object.keys(titles).length, dryRun);
}

/** Opens and immediately closes a short note, so a quiet month still sends one notification. */
async function allQuiet(today, sourceCount, dryRun) {
  const title = `All quiet: monthly watcher check (${today.slice(0, 7)})`;
  const body = `Nothing needs you this month. None of the ${sourceCount} watched sources has failed ${BROKEN_AFTER} daily checks in a row, no source-change issue is waiting more than ${STALE_DAYS} days, no expected disclosure has passed its look-after date, and the live site loads with its independence notice.\n\nThis note closes itself. It is posted on the first Monday of each month so that silence from the watcher can be trusted.`;
  if (dryRun) { console.log(`\n[dry run] would post and close [all-quiet] ${title}\n${body}\n`); return; }
  const made = await gh('POST', 'issues', { title, body, labels: ['all-quiet'] });
  await gh('PATCH', `issues/${made.number}`, { state: 'closed' });
  console.log(`posted and closed #${made.number}: ${title}`);
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const stateDir = args[args.indexOf('--state') + 1];
  if (!args.includes('--state') || !stateDir) throw new Error('Pass --state <dir>');
  if (args.includes('--heartbeat')) return heartbeat(dryRun, stateDir);

  const statePath = path.join(stateDir, 'state.json');
  const snapDir = path.join(stateDir, 'snapshots');
  fs.mkdirSync(snapDir, { recursive: true });
  const all = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : {};
  const today = new Date().toISOString().slice(0, 10);

  for (const source of watchList()) {
    const prev = { ...(all[source.id] ?? {}) };
    const snapPath = path.join(snapDir, `${source.id}.txt`);
    if (fs.existsSync(snapPath)) prev.text = fs.readFileSync(snapPath, 'utf8');
    const result = await check(source);
    const { state, issue, snapshot } = compare(source, prev, result, today);
    delete state.text;
    all[source.id] = state;
    if (snapshot != null) fs.writeFileSync(snapPath, snapshot);
    console.log(`${result.ok ? 'ok    ' : 'FAILED'}  ${source.id}${result.ok ? '' : `  (${result.error}; ${state.failures} in a row)`}`);
    if (issue) await fileIssue(issue, dryRun);
    if (result.ok && prev.failures >= BROKEN_AFTER) await closeBrokenIssue(source, dryRun);
  }
  fs.writeFileSync(statePath, JSON.stringify(all, null, 2) + '\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
