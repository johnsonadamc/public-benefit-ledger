#!/usr/bin/env node
// Validates every data file: JSON Schema for each record, then the ledger's
// integrity rules. Exits non-zero on any error. Run: npm run validate
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { Ledger, loadRecords, KINDS, CORE_METRICS, DISPLACEMENT_EFFECTS } from '../lib/ledger.mjs';
import { loadExpected, checkExpected } from '../lib/watcher.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function validate(records) {
  const errors = [];
  const err = (r, msg) => errors.push(`${r?.__file ?? '?'} ${r?.id ?? ''}: ${msg}`);

  // 1. Schemas
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  const schemaDir = path.join(root, 'schemas');
  for (const f of fs.readdirSync(schemaDir)) ajv.addSchema(JSON.parse(fs.readFileSync(path.join(schemaDir, f), 'utf8')));
  for (const r of records) {
    if (!KINDS.includes(r.kind)) { err(r, `unknown kind "${r.kind}"`); continue; }
    const { __file, __index, ...clean } = r;
    if (!ajv.validate(r.kind, clean)) for (const e of ajv.errors) err(r, `schema: ${e.instancePath || '/'} ${e.message}`);
  }
  const L = new Ledger(records);
  for (const id of L.duplicates) err(L.get(id), 'duplicate id');

  // 2. References resolve, to the right kind
  const refs = {
    organization: { parent_id: 'organization' },
    citation: { source_id: 'source' },
    fact: { citation_id: 'citation', supersedes_fact_id: 'fact' },
    commitment: { committer_id: 'organization', manager_id: 'organization', parent_commitment_id: 'commitment' },
    disclosure: { created_by_citation_id: 'citation', resolved_by_fact_id: 'fact' },
    event: { citation_id: 'citation', actor_id: 'organization' },
    program: { commitment_id: 'commitment' },
    grant: { program_id: 'program', grantee_id: 'organization', approval_event_id: 'event', follows_grant_id: 'grant' },
    stage: { grant_id: 'grant' },
    criterion: { stage_id: 'stage', metric_id: 'metric', threshold_fact_id: 'fact' },
    metric: { grant_id: 'grant', program_id: 'program', target_fact_id: 'fact' },
    indicator: { citation_id: 'citation' },
  };
  for (const r of records) {
    for (const [field, kind] of Object.entries(refs[r.kind] ?? {})) {
      if (r[field] === undefined) continue;
      const t = L.get(r[field]);
      if (!t) err(r, `${field} → ${r[field]} does not exist`);
      else if (t.kind !== kind) err(r, `${field} → ${r[field]} is a ${t.kind}, expected ${kind}`);
    }
    for (const id of r.state_event_ids ?? []) if (L.get(id)?.kind !== 'event') err(r, `state_event_ids → ${id} is not an event`);
    for (const id of r.context_indicator_ids ?? []) if (L.get(id)?.kind !== 'indicator') err(r, `context_indicator_ids → ${id} is not an indicator`);
    for (const id of r.checked_sources ?? []) if (L.get(id)?.kind !== 'source') err(r, `checked_sources → ${id} is not a source`);
    if ((r.kind === 'fact' || r.kind === 'disclosure' || r.kind === 'event') && !L.get(r.subject_id)) err(r, `subject_id → ${r.subject_id} does not exist`);
  }

  // 3. Layers never link to each other (context may be linked from demo, never the reverse)
  const layerOf = (id) => L.get(id)?.layer;
  for (const r of records) {
    const linked = Object.keys(refs[r.kind] ?? {}).map((f) => r[f]).concat(r.subject_id ?? [], r.state_event_ids ?? []).filter(Boolean);
    for (const id of linked) {
      const other = layerOf(id);
      if (!other || other === r.layer) continue;
      err(r, `links across layers: ${r.layer} record → ${other} record ${id}`);
    }
    for (const id of r.context_indicator_ids ?? []) if (r.layer !== 'demo') err(r, 'only demonstration grants show context indicators');
    if (r.kind === 'organization' && (r.layer === 'demo') !== r.illustrative) err(r, 'illustrative must be true exactly on the demonstration layer');
    if (r.kind === 'source' && (r.layer === 'demo') !== r.illustrative) err(r, 'illustrative must be true exactly on the demonstration layer');
  }

  // 4. Citations: real and context facts cite primary sources with an exact quote
  for (const c of L.all('citation')) {
    if (c.layer !== 'demo' && !c.quote) err(c, 'real and context citations need an exact quote');
  }
  for (const f of L.all('fact')) {
    const src = L.sourceOf(f);
    if (!src) continue;
    if (f.layer === 'real' && !src.primary) err(f, `cites ${src.id}, which is not a primary source`);
    if (f.layer === 'demo' && !src.illustrative) err(f, 'demonstration facts must cite the fictional records source');
  }

  // 5. Facts are append-only: supersession stays within one subject and field, no forks, no cycles
  const seenSup = new Map();
  for (const f of L.all('fact')) {
    if (!f.supersedes_fact_id) continue;
    const old = L.get(f.supersedes_fact_id);
    if (!old) continue;
    if (old.subject_id !== f.subject_id || old.field !== f.field) err(f, `supersedes ${old.id}, which is about a different subject or field`);
    if (old.as_of > f.as_of) err(f, `supersedes a later fact (${old.as_of})`);
    if (seenSup.has(old.id)) err(f, `${old.id} is superseded twice (also by ${seenSup.get(old.id)})`);
    seenSup.set(old.id, f.id);
  }
  for (const f of L.all('fact')) {
    const seen = new Set([f.id]); let x = f;
    while (x?.supersedes_fact_id) { if (seen.has(x.supersedes_fact_id)) { err(f, 'supersession cycle'); break; } seen.add(x.supersedes_fact_id); x = L.get(x.supersedes_fact_id); }
  }

  // 6. Neutral language on the real layer
  const banned = /\b(late|overdue|on track|off track|failed to|broken promise|reneged|behind schedule|missed|delinquent|stalled|finally)\b/i;
  for (const r of records.filter((x) => x.layer === 'real')) {
    for (const field of ['summary', 'display', 'question', 'detail', 'reason_note', 'condition', 'description']) {
      if (typeof r[field] === 'string' && banned.test(r[field])) err(r, `judgment word in ${field}: "${r[field].match(banned)[0]}"`);
    }
  }

  // 7. AI-effect lens on the real layer must quote the committer's own words
  for (const f of L.all('fact').filter((x) => x.layer === 'real' && (x.field === 'ai_effect' || x.field === 'affected_group'))) {
    const src = L.sourceOf(f);
    if (src && !src.publisher_is_committer) err(f, 'AI-effect tags must cite the committer’s own words');
  }

  // 8. Disclosure items
  for (const d of L.all('disclosure')) {
    if (d.status === 'resolved' && d.resolved_by_fact_id && L.get(d.resolved_by_fact_id)?.subject_id !== d.subject_id) err(d, 'resolved by a fact about a different subject');
  }

  // 9. Grant tracking rules
  for (const g of L.all('grant')) {
    const stages = L.stagesOf(g.id);
    const total = L.grantTotal(g.id);
    if (total === undefined) err(g, 'no current total_amount fact');
    if (!stages.length) err(g, 'no stages');
    const sum = stages.reduce((s, x) => s + x.amount, 0);
    if (total !== undefined && sum !== total) err(g, `stage amounts sum to ${sum}, grant total is ${total}`);
    stages.forEach((s, i) => { if (s.sequence !== i + 1) err(s, `stage sequence should be ${i + 1}`); });

    const tags = g.ai_effect;
    if (g.funding_model !== 'research' && tags.some((t) => DISPLACEMENT_EFFECTS.includes(t))) {
      const names = L.metricsOf(g.id).filter((m) => m.core_set === 'ai_transition').map((m) => m.name);
      for (const n of CORE_METRICS) if (!names.includes(n)) err(g, `displacement grant must report core metric "${n}"`);
    }
    if (g.funding_model === 'unrestricted') {
      for (const s of stages) for (const c of L.criteriaOf(s.id)) if (c.operator !== 'delivered') err(c, 'unrestricted grants may only require a report');
    }
    if (g.follows_grant_id) {
      const prev = L.get(g.follows_grant_id);
      const graduated = L.eventsFor(prev?.id).some((e) => e.event_type === 'graduated');
      if (!graduated) err(g, 'a follow-on grant needs a graduated event on the earlier grant');
    }
  }
  const order = ['none', 'pilot', 'promising', 'moderate', 'strong'];
  for (const g of L.all('grant').filter((x) => x.follows_grant_id)) {
    const prev = L.get(g.follows_grant_id);
    if (prev && order.indexOf(g.evidence_level) <= order.indexOf(prev.evidence_level)) err(g, 'a graduated follow-on grant should carry a higher evidence level');
  }

  for (const s of L.all('stage')) {
    const exp = L.expectedStage(s);
    const criteria = L.criteriaOf(s.id);
    for (const c of criteria) {
      if (c.grantee_controls === 'no' && !c.graduation) err(c, 'a release criterion must be something the grantee at least partly controls');
      const m = c.metric_id && L.get(c.metric_id);
      if (m && m.level === 'context') err(c, 'a context metric can never be a release criterion');
      if (m && m.grant_id !== s.grant_id) err(c, 'criterion uses a metric from another grant');
    }
    if (s.release_trigger.type === 'external_event' && ['released', 'eligible', 'partly_released'].includes(s.state) && !exp.triggerMet) {
      err(s, `external trigger "${s.release_trigger.event_type}" has no recorded event`);
    }
    if (s.payout_rule.type === 'threshold' || s.payout_rule.type === 'on_receipt') {
      if (['released', 'eligible'].includes(s.state) && !exp.eligible) err(s, `state is ${s.state} but criteria are not met and there is no override event`);
      if (s.state === 'withheld' && exp.eligible) err(s, 'state is withheld but every criterion is met');
      if (s.state === 'released' && (s.released_amount ?? s.amount) !== s.amount) err(s, 'a threshold stage releases its full amount or nothing');
    }
    if (s.payout_rule.type === 'pro_rata' && ['released', 'partly_released'].includes(s.state)) {
      if (s.released_amount !== exp.amount) err(s, `pro-rata release should be ${exp.amount} (share ${exp.share.toFixed(3)}), recorded ${s.released_amount}`);
      if (s.state === 'released' && exp.share < 1) err(s, 'partial share recorded as fully released');
    }
    if (['released', 'partly_released', 'withheld'].includes(s.state) && !(s.state_event_ids ?? []).length) err(s, `a ${s.state} stage needs the event that records the decision`);
    for (const id of s.state_event_ids ?? []) {
      const e = L.get(id);
      if (e && ['withheld', 'partly_released', 'override', 'renegotiated'].includes(e.event_type) && !e.rationale) err(e, 'decision events need a rationale');
    }
  }

  // 10. Context indicators
  for (const m of L.all('metric').filter((x) => x.level === 'context')) {
    if (m.grantee_controls !== 'no') err(m, 'context metrics have grantee_controls "no"');
  }
  for (const i of L.all('indicator')) {
    const src = L.sourceOf(L.get(i.citation_id) ?? {});
    if (src && !src.primary) err(i, 'context indicators must cite the official publisher');
  }

  return { errors, ledger: L };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const records = loadRecords(path.join(root, 'data'));
  const { errors, ledger } = validate(records);
  errors.push(...checkExpected(loadExpected(root), ledger));
  const count = (k) => ledger.all(k).length;
  console.log(`Checked ${records.length} records: ${count('commitment')} commitments, ${count('fact')} facts, ${count('citation')} citations, ${count('grant')} grants, ${count('stage')} stages, ${count('metric')} metrics.`);
  if (errors.length) {
    console.error(`\n${errors.length} problem${errors.length > 1 ? 's' : ''}:\n` + errors.map((e) => `  ✗ ${e}`).join('\n'));
    process.exit(1);
  }
  console.log('✓ All records valid.');
}
