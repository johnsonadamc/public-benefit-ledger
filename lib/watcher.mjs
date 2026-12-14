// Helpers shared by the source watcher (scripts/watch-sources.mjs), the
// validator and the site build. They read the watcher's memory and the list of
// expected disclosures; none of them changes ledger data.
import fs from 'node:fs';
import path from 'node:path';
import * as jsyaml from 'js-yaml';
import { loadRecords } from './ledger.mjs';

const yaml = jsyaml.load ? jsyaml : jsyaml.default;

/** Every source the watcher checks: watch/sources.yaml plus each cited anthropic.com page. */
export function watchList(root) {
  const extra = yaml.load(fs.readFileSync(path.join(root, 'watch/sources.yaml'), 'utf8'), { schema: yaml.CORE_SCHEMA });
  for (const s of extra) if (s.kind === 'edgar') s.cik = s.url.match(/CIK(\d+)/)[1];
  const fromLedger = loadRecords(path.join(root, 'data/real'))
    .filter((r) => r.kind === 'source' && /^https:\/\/www\.anthropic\.com\//.test(r.url ?? ''))
    .map((r) => ({ id: r.id, kind: 'page', title: r.title, url: r.url, ledger_source_id: r.id }));
  const urls = new Set(extra.map((s) => s.url));
  return [...extra, ...fromLedger.filter((s) => !urls.has(s.url))];
}

/**
 * What the watcher's memory says about freshness, for the site.
 * `state` is the parsed state.json; `titles` maps source id → title.
 * Returns { lastChecked, unreachable: [{ id, title, failures, lastOk, lastError }] }.
 * Sources no longer in the watch list are ignored.
 */
export function summarizeState(state, titles) {
  const entries = Object.entries(state ?? {}).filter(([id]) => titles[id] !== undefined);
  const lastChecked = entries.map(([, s]) => s.last_checked).filter(Boolean).sort().pop() ?? null;
  const unreachable = entries
    .filter(([, s]) => (s.failures ?? 0) > 0)
    .map(([id, s]) => ({ id, title: titles[id], failures: s.failures, lastOk: s.last_ok ?? null, lastError: s.last_error ?? null }))
    .sort((a, b) => b.failures - a.failures);
  return { lastChecked, unreachable };
}

/** Sources that have failed at least `min` checks in a row. */
export function brokenSources(state, titles, min) {
  return summarizeState(state, titles).unreachable.filter((s) => s.failures >= min);
}

/** watch/expected.yaml as a list (empty if the file is missing). */
export function loadExpected(root) {
  const p = path.join(root, 'watch/expected.yaml');
  if (!fs.existsSync(p)) return [];
  return yaml.load(fs.readFileSync(p, 'utf8'), { schema: yaml.CORE_SCHEMA }) ?? [];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Problems with watch/expected.yaml, checked against the ledger. Returns a list of messages. */
export function checkExpected(entries, ledger) {
  const errors = [];
  if (!Array.isArray(entries)) return ['watch/expected.yaml must be a list'];
  const ids = new Set();
  for (const e of entries) {
    const at = `watch/expected.yaml ${e?.id ?? '?'}`;
    if (!e?.id || !/^[a-z0-9-]+$/.test(e.id)) errors.push(`${at}: needs an id of lowercase letters, digits and hyphens`);
    if (ids.has(e?.id)) errors.push(`${at}: duplicate id`);
    ids.add(e?.id);
    if (!e?.what) errors.push(`${at}: needs "what"`);
    for (const f of ['stated', 'look_after']) if (!DATE.test(e?.[f] ?? '')) errors.push(`${at}: "${f}" must be a date like 2027-02-01`);
    if (e?.stated && e?.look_after && e.look_after <= e.stated) errors.push(`${at}: look_after must come after stated`);
    const cit = ledger.get(e?.created_by_citation_id);
    if (!cit || cit.kind !== 'citation') errors.push(`${at}: created_by_citation_id → ${e?.created_by_citation_id} is not a citation`);
    if (!['expected', 'published'].includes(e?.status)) errors.push(`${at}: status must be "expected" or "published"`);
    if (e?.status === 'published' && ledger.get(e.published_source_id)?.kind !== 'source') errors.push(`${at}: a published entry needs published_source_id pointing to a source`);
  }
  return errors;
}

/** Expected disclosures whose look-after date has arrived and that nobody has marked published. */
export function dueExpected(entries, today) {
  return (entries ?? []).filter((e) => e.status === 'expected' && e.look_after <= today);
}

/** True on the first Monday of a month (UTC). `date` is a Date. */
export function isFirstMondayOfMonth(date) {
  return date.getUTCDay() === 1 && date.getUTCDate() <= 7;
}
