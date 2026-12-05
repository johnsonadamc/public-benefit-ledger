// Runs the validator against the real data, then against deliberately broken
// copies, to prove each rule catches what it should.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRecords } from '../lib/ledger.mjs';
import { validate } from '../scripts/validate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pristine = loadRecords(path.join(root, 'data'));
const clone = () => structuredClone(pristine);
const find = (rs, id) => rs.find((r) => r.id === id);
const expectError = (rs, pattern) => {
  const { errors } = validate(rs);
  assert.ok(errors.some((e) => pattern.test(e)), `expected an error matching ${pattern}, got:\n${errors.join('\n') || '(none)'}`);
};

test('the committed data is valid', () => {
  const { errors } = validate(clone());
  assert.deepEqual(errors, []);
});

test('rejects a schema violation', () => {
  const rs = clone(); find(rs, 'f-efrf-amount').change_reason = 'maybe';
  expectError(rs, /schema/);
});

test('rejects a dangling reference', () => {
  const rs = clone(); find(rs, 'f-efrf-amount').citation_id = 'cit-nope';
  expectError(rs, /does not exist/);
});

test('rejects a real fact citing a non-primary source', () => {
  const rs = clone(); find(rs, 'src-anthropic-efrf-agenda').primary = false;
  expectError(rs, /not a primary source/);
});

test('rejects a link from the real layer to the demonstration layer', () => {
  const rs = clone(); find(rs, 'f-efrf-amount').citation_id = 'cit-demo-records';
  expectError(rs, /across layers/);
});

test('rejects a fact superseded twice', () => {
  const rs = clone();
  rs.push({ ...find(rs, 'f-pbf-equity-2026-11-18'), id: 'f-pbf-equity-dup' });
  expectError(rs, /superseded twice/);
});

test('rejects judgment words on the real layer', () => {
  const rs = clone(); find(rs, 'dq-efrf-awards').detail = 'Anthropic is overdue on this.';
  expectError(rs, /judgment word/);
});

test('rejects stage amounts that do not sum to the grant total', () => {
  const rs = clone(); find(rs, 'st-demo-kestrel-1').amount = 400000;
  expectError(rs, /sum to/);
});

test('rejects a release criterion the grantee does not control', () => {
  const rs = clone(); find(rs, 'cr-demo-kestrel-ontime-1').grantee_controls = 'no';
  expectError(rs, /grantee at least partly controls/);
});

test('rejects a released stage whose criteria were not met', () => {
  const rs = clone(); find(rs, 'st-demo-kestrel-3').state = 'released';
  find(rs, 'st-demo-kestrel-3').released_amount = 500000;
  expectError(rs, /criteria are not met/);
});

test('rejects a wrong pro-rata amount', () => {
  const rs = clone(); find(rs, 'st-demo-bellwind-2').released_amount = 600000;
  expectError(rs, /pro-rata release should be 492000/);
});

test('rejects an external trigger with no recorded event', () => {
  const rs = clone().filter((r) => r.id !== 'ev-demo-westwater-notice');
  find(rs, 'st-demo-westwater-1').state_event_ids = ['ev-demo-westwater-s1'];
  expectError(rs, /external trigger/);
});

test('rejects a displacement grant missing a core metric', () => {
  const rs = clone().filter((r) => r.id !== 'm-demo-kestrel-equal-pay');
  expectError(rs, /core metric "Share reemployed at equal or higher pay"/);
});

test('rejects conditions on an unrestricted grant', () => {
  const rs = clone(); const c = find(rs, 'cr-demo-sandhollow-narrative');
  Object.assign(c, { operator: 'at_least', metric_id: 'm-demo-sandhollow-served', threshold_fact_id: 'f-demo-sandhollow-anchor-total', period: '2026-Q2' });
  expectError(rs, /unrestricted grants may only require a report/);
});

test('rejects a decision without a rationale', () => {
  const rs = clone(); delete find(rs, 'ev-demo-kestrel-s3-withheld').rationale;
  expectError(rs, /need a rationale/);
});

test('rejects an AI-effect tag that does not quote the committer', () => {
  const rs = clone(); find(rs, 'src-anthropic-claude-corps').publisher_is_committer = false;
  expectError(rs, /committer’s own words/);
});
