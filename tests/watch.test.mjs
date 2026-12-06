import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractText, indexLinks, edgarFilings, edgarUrl, lineDiff, compare, BROKEN_AFTER } from '../scripts/watch-sources.mjs';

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
