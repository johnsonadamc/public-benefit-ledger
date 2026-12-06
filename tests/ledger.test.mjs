import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ledger, evaluate, stagePayout, formatUsd } from '../lib/ledger.mjs';

const base = { layer: 'real' };
const fx = (id, field, value, as_of, extra = {}) => ({ kind: 'fact', id, subject_id: 'cm-x', field, value, display: String(value), as_of, citation_id: 'cit-x', change_reason: 'new', ...base, ...extra });

test('current() follows supersession and ignores retractions', () => {
  const L = new Ledger([
    fx('f-a', 'amount', 100, '2026-01-01'),
    fx('f-b', 'amount', 150, '2026-02-01', { supersedes_fact_id: 'f-a', change_reason: 'update' }),
    fx('f-c', 'note', 'x', '2026-01-01'),
    fx('f-d', 'note', null, '2026-03-01', { supersedes_fact_id: 'f-c', change_reason: 'retraction' }),
  ]);
  assert.equal(L.current('cm-x', 'amount').id, 'f-b');
  assert.equal(L.current('cm-x', 'note'), undefined, 'a retracted field has no current value');
  assert.deepEqual(L.chain('f-a').map((f) => f.id), ['f-a', 'f-b']);
  assert.deepEqual(L.supersededFacts('cm-x').map((f) => f.id).sort(), ['f-a', 'f-c', 'f-d']);
});

test('stated USD total sums current company amounts and skips personal pledges', () => {
  const L = new Ledger([
    { kind: 'commitment', id: 'cm-x', title: 'X', layer: 'real' },
    { kind: 'commitment', id: 'cm-y', title: 'Y', layer: 'real' },
    { kind: 'commitment', id: 'cm-p', title: 'P', layer: 'real', related_pledge: true },
    fx('f-1', 'amount', 100, '2026-01-01', { unit: 'USD' }),
    fx('f-2', 'amount', 200, '2026-02-01', { unit: 'USD', supersedes_fact_id: 'f-1', change_reason: 'update' }),
    { ...fx('f-3', 'amount', 50, '2026-01-01', { unit: 'USD' }), subject_id: 'cm-y' },
    { ...fx('f-4', 'amount', 999, '2026-01-01', { unit: 'USD' }), subject_id: 'cm-p' },
  ]);
  assert.equal(L.statedUsdTotal().value, 250);
});

test('derived values need inputs in the expected unit', () => {
  const mk = (unit) => new Ledger([
    { ...fx('f-s', 'equity', 1000, '2026-11-18', { unit }), subject_id: 'cm-public-benefit-fund' },
    { ...fx('f-p', 'ipo_price', 83, '2026-11-18', { unit: 'USD_per_share' }), subject_id: 'org-anthropic' },
  ]);
  assert.equal(mk('class_n_shares').derived('pbf-value-at-ipo-price').value, 83000);
  assert.equal(mk('percent_of_shares').derived('pbf-value-at-ipo-price'), undefined, 'a percentage must not be multiplied by a price');
  assert.equal(mk('class_n_shares').derived('pbf-first-milestone-price').value, 124.5);
});

test('evaluate() handles at_least and at_most', () => {
  assert.deepEqual(evaluate('at_least', 82, 100), { met: false, share: 0.82, actual: 82, threshold: 100 });
  assert.equal(evaluate('at_least', 120, 100).share, 1);
  assert.equal(evaluate('at_most', 5, 10).met, true);
  assert.equal(evaluate('at_most', 20, 10).share, 0.5);
});

test('threshold payout is all or nothing', () => {
  const st = { amount: 1000, payout_rule: { type: 'threshold' } };
  assert.equal(stagePayout(st, [{ met: true, share: 1 }, { met: true, share: 1 }]).amount, 1000);
  assert.equal(stagePayout(st, [{ met: true, share: 1 }, { met: false, share: 0.97 }]).amount, 0);
  assert.equal(stagePayout(st, [{ met: false, share: 0.5 }], { override: true }).amount, 1000, 'a documented override releases');
});

test('pro-rata payout pays the share achieved, nothing below the floor', () => {
  const st = { amount: 600000, payout_rule: { type: 'pro_rata', floor_share: 0.5 } };
  assert.equal(stagePayout(st, [{ met: false, share: 0.82 }]).amount, 492000);
  assert.equal(stagePayout(st, [{ met: false, share: 0.49 }]).amount, 0);
  assert.equal(stagePayout(st, [{ met: false, share: 0.5 }]).amount, 300000, 'exactly at the floor pays the floor');
  assert.equal(stagePayout(st, [{ met: true, share: 1 }, { met: false, share: 0.7 }]).amount, 420000, 'the lowest share governs');
});

test('an external-event trigger blocks payout until the event is recorded', () => {
  const st = { amount: 300, payout_rule: { type: 'threshold' } };
  assert.equal(stagePayout(st, [], { triggerMet: false }).eligible, false);
  assert.equal(stagePayout(st, [], { triggerMet: true }).amount, 300);
});

test('expectedStage reads the renegotiated threshold, not the original', () => {
  const L = new Ledger([
    { kind: 'stage', id: 'st-1', grant_id: 'gr-1', sequence: 1, amount: 100, payout_rule: { type: 'threshold' }, release_trigger: { type: 'criteria' }, state: 'eligible', layer: 'demo' },
    { kind: 'criterion', id: 'cr-1', stage_id: 'st-1', operator: 'at_least', metric_id: 'm-1', threshold_fact_id: 'f-t0', period: '2026-Q3', layer: 'demo' },
    { kind: 'metric', id: 'm-1', grant_id: 'gr-1', measurements: [{ period: '2026-Q3', value: 2 }], layer: 'demo' },
    { kind: 'fact', id: 'f-t0', subject_id: 'cr-1', field: 'threshold', value: 3, as_of: '2025-07-01', layer: 'demo' },
    { kind: 'fact', id: 'f-t1', subject_id: 'cr-1', field: 'threshold', value: 2, as_of: '2026-03-18', supersedes_fact_id: 'f-t0', change_reason: 'update', layer: 'demo' },
  ]);
  const exp = L.expectedStage(L.get('st-1'));
  assert.equal(exp.eligible, true);
  assert.equal(exp.results[0].threshold, 2);
});

test('formatUsd', () => {
  assert.equal(formatUsd(200000000), '$200,000,000');
  assert.equal(formatUsd(70287799680, { compact: true }), '$70.29 billion');
  assert.equal(formatUsd(124.5), '$124.50');
});
