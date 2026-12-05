// Loads every YAML record under data/ and provides the calculations the site
// and the validator share. Totals and derived values are computed here, never
// stored, so they cannot drift from the facts they come from.
import fs from 'node:fs';
import path from 'node:path';
import * as jsyaml from 'js-yaml';
const yaml = jsyaml.load ? jsyaml : jsyaml.default;

export const KINDS = [
  'organization', 'source', 'citation', 'fact', 'commitment', 'disclosure', 'event',
  'program', 'grant', 'stage', 'criterion', 'metric', 'indicator',
];

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.ya?ml$/.test(e.name) ? [p] : [];
  });
}

/** Read records from disk. A file holds one record, or a list of records. */
export function loadRecords(dataDir) {
  const records = [];
  for (const file of walk(dataDir).sort()) {
    const doc = yaml.load(fs.readFileSync(file, 'utf8'), { schema: yaml.CORE_SCHEMA });
    const list = Array.isArray(doc) ? doc : [doc];
    list.forEach((r, i) => {
      if (r && typeof r === 'object') records.push({ ...r, __file: path.relative(dataDir, file), __index: i });
    });
  }
  return records;
}

export class Ledger {
  constructor(records) {
    this.records = records;
    this.byId = new Map();
    this.duplicates = [];
    this.byKind = Object.fromEntries(KINDS.map((k) => [k, []]));
    for (const r of records) {
      if (this.byId.has(r.id)) this.duplicates.push(r.id);
      this.byId.set(r.id, r);
      (this.byKind[r.kind] ??= []).push(r);
    }
    this.supersededBy = new Map();
    for (const f of this.byKind.fact) {
      if (f.supersedes_fact_id) this.supersededBy.set(f.supersedes_fact_id, f);
    }
  }

  static fromDir(dataDir) {
    return new Ledger(loadRecords(dataDir));
  }

  get(id) { return this.byId.get(id); }
  all(kind) { return this.byKind[kind] ?? []; }

  // ---------- facts ----------
  factsFor(subjectId) { return this.all('fact').filter((f) => f.subject_id === subjectId); }

  isCurrent(fact) { return !this.supersededBy.has(fact.id); }

  /** Current facts for a subject: not superseded and not retracted. */
  currentFacts(subjectId, field) {
    return this.factsFor(subjectId)
      .filter((f) => (field ? f.field === field : true))
      .filter((f) => this.isCurrent(f) && f.change_reason !== 'retraction')
      .sort((a, b) => a.as_of.localeCompare(b.as_of) || a.id.localeCompare(b.id));
  }

  /** The single current value of a field, or undefined. */
  current(subjectId, field) {
    const list = this.currentFacts(subjectId, field);
    return list[list.length - 1];
  }

  /** Every fact for a subject that was later superseded, newest first. */
  supersededFacts(subjectId) {
    return this.factsFor(subjectId)
      .filter((f) => !this.isCurrent(f) || f.change_reason === 'retraction')
      .sort((a, b) => b.as_of.localeCompare(a.as_of));
  }

  /** The chain of facts a given fact belongs to, oldest first. */
  chain(factId) {
    let f = this.get(factId);
    while (f?.supersedes_fact_id && this.get(f.supersedes_fact_id)) f = this.get(f.supersedes_fact_id);
    const out = [];
    while (f) { out.push(f); f = this.supersededBy.get(f.id); }
    return out;
  }

  citationOf(fact) { return this.get(fact.citation_id); }
  sourceOf(factOrCitation) {
    const cit = factOrCitation.kind === 'citation' ? factOrCitation : this.get(factOrCitation.citation_id);
    return cit ? this.get(cit.source_id) : undefined;
  }

  // ---------- real layer ----------
  commitments({ layer = 'real' } = {}) {
    return this.all('commitment').filter((c) => c.layer === layer)
      .sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.title.localeCompare(b.title));
  }

  disclosuresFor(subjectId) { return this.all('disclosure').filter((d) => d.subject_id === subjectId); }
  eventsFor(subjectId) {
    return this.all('event').filter((e) => e.subject_id === subjectId).sort((a, b) => a.date.localeCompare(b.date));
  }

  /** AI-effect tags for a real commitment, each backed by a fact; 'not_stated' when none. */
  aiEffects(subjectId) {
    const facts = this.currentFacts(subjectId, 'ai_effect');
    return facts.length ? facts : [{ value: 'not_stated', display: 'Not stated', synthetic: true }];
  }

  /** Sum of current USD amounts across company (not personal) commitments. */
  statedUsdTotal() {
    const inputs = this.commitments()
      .filter((c) => !c.related_pledge)
      .map((c) => this.current(c.id, 'amount'))
      .filter((f) => f && f.unit === 'USD' && typeof f.value === 'number');
    return { value: inputs.reduce((s, f) => s + f.value, 0), inputs };
  }

  /** A value this site calculates from facts. Always labeled as calculated. */
  derived(name) {
    const d = DERIVED[name];
    if (!d) throw new Error(`Unknown derived value ${name}`);
    const inputs = d.inputs.map(([subject, field]) => this.current(subject, field));
    if (inputs.some((f, i) => !f || typeof f.value !== 'number' || (d.units?.[i] && f.unit !== d.units[i]))) return undefined;
    return { name, label: d.label, formula: d.formula, unit: d.unit, inputs, value: d.calc(...inputs.map((f) => f.value)) };
  }

  // ---------- demonstration layer ----------
  grantTotal(grantId) { return this.current(grantId, 'total_amount')?.value; }
  stagesOf(grantId) { return this.all('stage').filter((s) => s.grant_id === grantId).sort((a, b) => a.sequence - b.sequence); }
  criteriaOf(stageId) { return this.all('criterion').filter((c) => c.stage_id === stageId); }
  metricsOf(grantId) { return this.all('metric').filter((m) => m.grant_id === grantId); }
  grantsOf(programId) { return this.all('grant').filter((g) => g.program_id === programId); }

  threshold(criterion) {
    if (!criterion.threshold_fact_id) return undefined;
    // Follow supersession so a renegotiated threshold is the one tested.
    const chain = this.chain(criterion.threshold_fact_id);
    return chain[chain.length - 1];
  }

  measurement(metricId, period) {
    return this.get(metricId)?.measurements?.find((m) => m.period === period);
  }

  /** Evaluate one criterion: { met, share, actual, threshold }. */
  evaluateCriterion(criterion, { eventsForGrant = [] } = {}) {
    if (criterion.operator === 'delivered') {
      const delivered = eventsForGrant.some((e) => e.event_type === 'report_received' && e.subject_id === criterion.stage_id);
      return { met: delivered, share: delivered ? 1 : 0 };
    }
    const t = this.threshold(criterion);
    const m = this.measurement(criterion.metric_id, criterion.period);
    if (!t || !m) return { met: false, share: 0, actual: m?.value, threshold: t?.value, missing: true };
    return evaluate(criterion.operator, m.value, t.value);
  }

  /** What the rules say a stage should be, from its criteria and events. */
  expectedStage(stage) {
    const grantEvents = this.all('event').filter((e) => e.subject_id === stage.grant_id || e.subject_id === stage.id);
    const criteria = this.criteriaOf(stage.id).filter((c) => !c.graduation);
    const results = criteria.map((c) => ({ criterion: c, ...this.evaluateCriterion(c, { eventsForGrant: grantEvents }) }));
    const override = grantEvents.find((e) => e.event_type === 'override' && e.subject_id === stage.id);
    let triggerMet = true;
    if (stage.release_trigger.type === 'external_event') {
      triggerMet = grantEvents.some((e) => e.event_type === stage.release_trigger.event_type);
    }
    return { ...stagePayout(stage, results, { triggerMet, override: Boolean(override) }), results, triggerMet, override };
  }

  releasedForGrant(grantId) {
    return this.stagesOf(grantId).reduce((s, st) => s + (st.released_amount ?? (st.state === 'released' ? st.amount : 0)), 0);
  }

  coreMetricNames() { return CORE_METRICS; }
}

export const CORE_METRICS = [
  'Time to reemployment',
  'Earnings recovery',
  'First-job entry rate, ages 22 to 25',
  'Share reemployed at equal or higher pay',
];

export const DISPLACEMENT_EFFECTS = ['layoff', 'reduced_entry_hiring', 'task_or_wage_change', 'regional_shock'];

export const AI_EFFECT_LABELS = {
  layoff: 'Layoffs',
  reduced_entry_hiring: 'Reduced hiring of new entrants',
  task_or_wage_change: 'Task or wage change',
  regional_shock: 'Regional shock',
  sharing_gains: "Sharing AI's gains",
  general_labor_disruption: 'Labor-market disruption (general)',
  not_stated: 'Not stated',
};

const DERIVED = {
  'pbf-value-at-ipo-price': {
    label: "Value of the Fund's shares at the IPO price",
    formula: 'Class N shares contributed × IPO price per share',
    unit: 'USD',
    inputs: [['cm-public-benefit-fund', 'equity'], ['org-anthropic', 'ipo_price']],
    units: ['class_n_shares', 'USD_per_share'],
    calc: (shares, price) => shares * price,
  },
  'pbf-first-milestone-price': {
    label: 'First share-price milestone for an additional contribution',
    formula: 'IPO price × 1.5 (a 50% rise, per the prospectus)',
    unit: 'USD per share',
    inputs: [['org-anthropic', 'ipo_price']],
    calc: (price) => Math.round(price * 1.5 * 100) / 100,
  },
};

export function evaluate(operator, actual, threshold) {
  if (operator === 'at_least') return { met: actual >= threshold, share: threshold > 0 ? Math.min(1, actual / threshold) : 1, actual, threshold };
  if (operator === 'at_most') return { met: actual <= threshold, share: actual > 0 ? Math.min(1, threshold / actual) : 1, actual, threshold };
  throw new Error(`Unknown operator ${operator}`);
}

/**
 * Payout rules.
 * threshold: all criteria met (or a documented override) releases the full amount; otherwise nothing.
 * pro_rata: amount × share achieved (lowest share across criteria), but nothing below the floor.
 * on_receipt: released when the required report is received.
 */
export function stagePayout(stage, results, { triggerMet = true, override = false } = {}) {
  if (!triggerMet) return { eligible: false, amount: 0, share: 0 };
  if (override) return { eligible: true, amount: stage.amount, share: 1 };
  const rule = stage.payout_rule.type;
  if (results.length === 0) return { eligible: true, amount: stage.amount, share: 1 };
  if (rule === 'pro_rata') {
    const share = Math.min(...results.map((r) => r.share));
    if (share < stage.payout_rule.floor_share) return { eligible: false, amount: 0, share };
    return { eligible: true, amount: Math.round(stage.amount * share), share };
  }
  const allMet = results.every((r) => r.met);
  return { eligible: allMet, amount: allMet ? stage.amount : 0, share: allMet ? 1 : 0 };
}

export function formatUsd(n, { compact = false } = {}) {
  if (n === undefined || n === null) return '';
  if (compact && n >= 1e9) return `$${(n / 1e9).toLocaleString('en-US', { maximumFractionDigits: 2 })} billion`;
  if (compact && n >= 1e6) return `$${(n / 1e6).toLocaleString('en-US', { maximumFractionDigits: 1 })} million`;
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: n % 1 ? 2 : 0 });
}

export function formatDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}
