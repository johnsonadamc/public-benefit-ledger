import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractText, indexLinks, edgarFilings, edgarUrl, lineDiff, compare, heartbeatFindings, BROKEN_AFTER } from '../scripts/watch-sources.mjs';
import { summarizeState, checkExpected, dueExpected, isFirstMondayOfMonth } from '../lib/watcher.mjs';
import { Ledger } from '../lib/ledger.mjs';

const page = { id: 'p', kind: 'page', title: 'A page', url: 'https://www.anthropic.com/news/x' };
const today = '2026-12-06';

test('extractText keeps the main content and drops scripts and navigation', () => {
  const html = '<nav>Menu</nav><main><h1>Title</h1><p>One &amp; two</p><script>x()</script></main><footer>F</footer>';
  assert.equal(extractText(html), 'Title\nOne & two');
});

test('indexLinks finds distinct matching links and skips ignored ones', () => {
  const html = '<a href="/news/a">a</a><a href="/news/a">again</a><a href="https://www.anthropic.com/news/b/">b</a><a href="/news/announcements">x</a><a href="/careers">c</a>';
  assert.deepEqual(indexLinks(html, '^/news/[a-z0-9-]+$', ['/news/announcements']), ['/news/a', '/news/b']);
});

test('edgarFilings keeps only watched forms and builds the document link', () => {
  const json = { filings: { recent: { accessionNumber: ['0001-26-000001', '0001-26-000002'], form: ['8-K', '3'], filingDate: ['2026-12-01', '2026-12-02'], primaryDocument: ['a.htm', 'b.xml'] } } };
  const f = edgarFilings(json, ['8-K']);
  assert.equal(f.length, 1);
  assert.equal(edgarUrl('0002130357', f[0]), 'https://www.sec.gov/Archives/edgar/data/2130357/000126000001/a.htm');
});

test('lineDiff lists added and removed lines', () => {
  assert.deepEqual(lineDiff('a\nb', 'a\nc'), { added: ['c'], removed: ['b'], more: 0 });
});

test('the first check of a page records a baseline and opens no issue', () => {
  const r = compare(page, {}, { ok: true, text: 'hello', hash: 'h1' }, today);
  assert.equal(r.issue, null);
  assert.equal(r.state.hash, 'h1');
});

test('a changed page opens a source-change issue with the changed lines', () => {
  const r = compare(page, { hash: 'h1', text: 'old line' }, { ok: true, text: 'new line', hash: 'h2' }, today);
  assert.equal(r.issue.label, 'source-change');
  assert.match(r.issue.body, /- old line/);
  assert.match(r.issue.body, /\+ new line/);
  assert.equal(compare(page, { hash: 'h2' }, { ok: true, text: 'new line', hash: 'h2' }, today).issue, null, 'unchanged page');
});

test('an index opens an issue only for links not seen before', () => {
  const idx = { id: 'n', kind: 'index', title: 'News', url: 'https://www.anthropic.com/news' };
  assert.equal(compare(idx, {}, { ok: true, items: ['/news/a'] }, today).issue, null, 'baseline');
  const r = compare(idx, { seen: ['/news/a'] }, { ok: true, items: ['/news/a', '/news/b'] }, today);
  assert.match(r.issue.body, /https:\/\/www\.anthropic\.com\/news\/b/);
  assert.doesNotMatch(r.issue.body, /news\/a\b/);
});

test('EDGAR filings are listed when the source first loads after only failed checks', () => {
  const edgar = { id: 'e', kind: 'edgar', title: 'SEC filings', url: 'https://data.sec.gov/x.json', cik: '0002130357' };
  const items = [{ accession: '0001-26-000009', form: '8-K', date: '2026-11-25', doc: 'a.htm', description: '' }];
  assert.equal(compare(edgar, {}, { ok: true, items }, today).issue, null, 'a brand-new source still records a baseline');
  const r = compare(edgar, { last_checked: '2026-12-05', failures: 10, last_error: 'HTTP 403' }, { ok: true, items }, today);
  assert.match(r.issue.body, /8-K filed 2026-11-25/);
  assert.deepEqual(r.state.seen, ['0001-26-000009']);
});

test('a source-broken issue opens once, on the third failure in a row, and success resets the count', () => {
  let prev = {};
  const issues = [];
  for (let i = 0; i < BROKEN_AFTER + 2; i++) {
    const r = compare(page, prev, { ok: false, error: 'HTTP 403' }, today);
    if (r.issue) issues.push(r.issue);
    prev = r.state;
  }
  assert.equal(issues.length, 1);
  assert.equal(issues[0].label, 'source-broken');
  assert.equal(compare(page, prev, { ok: true, text: 't', hash: 'h' }, today).state.failures, 0);
});

test('a successful check records the day it last loaded, and a failure keeps it', () => {
  const ok = compare(page, {}, { ok: true, text: 't', hash: 'h' }, '2026-12-06').state;
  assert.equal(ok.last_ok, '2026-12-06');
  const failed = compare(page, ok, { ok: false, error: 'HTTP 500' }, '2026-12-07').state;
  assert.equal(failed.last_ok, '2026-12-06');
  assert.equal(failed.last_checked, '2026-12-07');
});

const titles = { sec: 'SEC filings', news: 'Newsroom' };
const state = {
  sec: { last_checked: '2026-12-14', failures: 9, last_error: 'HTTP 403' },
  news: { last_checked: '2026-12-14', failures: 0, last_ok: '2026-12-14' },
  retired: { last_checked: '2026-12-20', failures: 4 },
};

test('summarizeState gives the latest check and lists sources that did not load, ignoring sources no longer watched', () => {
  const s = summarizeState(state, titles);
  assert.equal(s.lastChecked, '2026-12-14');
  assert.deepEqual(s.unreachable.map((u) => [u.id, u.failures, u.lastOk]), [['sec', 9, null]]);
  assert.deepEqual(summarizeState({}, titles), { lastChecked: null, unreachable: [] });
});

const expected = [
  { id: 'a', what: 'Fund governance', created_by_citation_id: 'cit-x', stated: '2026-10-18', look_after: '2027-02-01', status: 'expected' },
  { id: 'b', what: 'Report', created_by_citation_id: 'cit-x', stated: '2026-10-18', look_after: '2027-01-01', status: 'published', published_source_id: 'src-x' },
];

test('dueExpected lists only unpublished entries whose look-after date has arrived', () => {
  assert.deepEqual(dueExpected(expected, '2027-01-31'), []);
  assert.deepEqual(dueExpected(expected, '2027-02-01').map((e) => e.id), ['a']);
});

test('the heartbeat alerts on a source broken three days running and on a due expected disclosure', () => {
  const r = heartbeatFindings({ state, titles, expected, today: '2027-02-08' });
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /SEC filings could not be loaded on the last 9 daily checks \(last error: HTTP 403\)/);
  assert.equal(r.expectedIssues.length, 1);
  assert.equal(r.expectedIssues[0].label, 'expected-disclosure');
  assert.equal(r.expectedIssues[0].title, 'Look for: Fund governance');
  assert.equal(r.quiet, false);
});

test('the heartbeat is quiet when nothing is broken or due, and a short failure streak is not an alert', () => {
  const calm = { sec: { failures: BROKEN_AFTER - 1 }, news: { failures: 0 } };
  const r = heartbeatFindings({ state: calm, titles, expected, today: '2026-12-21' });
  assert.deepEqual(r, { problems: [], expectedIssues: [], quiet: true });
  assert.equal(heartbeatFindings({ state: calm, titles, expected: [], siteProblem: 'site down', today: '2026-12-21' }).quiet, false);
});

test('the all-quiet note is posted only on the first Monday of a month', () => {
  assert.equal(isFirstMondayOfMonth(new Date('2027-01-04T11:17:00Z')), true);
  assert.equal(isFirstMondayOfMonth(new Date('2027-01-11T11:17:00Z')), false);
  assert.equal(isFirstMondayOfMonth(new Date('2027-01-05T11:17:00Z')), false);
});

test('checkExpected rejects broken entries in watch/expected.yaml', () => {
  const L = new Ledger([
    { kind: 'citation', id: 'cit-x', layer: 'real', source_id: 'src-x', locator: 'x', quote: 'exact words here' },
    { kind: 'source', id: 'src-x', layer: 'real' },
  ]);
  assert.deepEqual(checkExpected(expected, L), []);
  const bad = [
    { id: 'Bad Id', what: 'x', created_by_citation_id: 'cit-missing', stated: '2026-10-18', look_after: '2026-10-01', status: 'late' },
    { ...expected[0] }, { ...expected[0] },
    { ...expected[1], published_source_id: undefined },
  ];
  const errs = checkExpected(bad, L).join('\n');
  for (const want of [/needs an id/, /not a citation/, /look_after must come after stated/, /status must be/, /duplicate id/, /published entry needs published_source_id/]) assert.match(errs, want);
});
