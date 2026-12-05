import { ledger } from './data';

const strip = ({ __file, __index, ...r }: any) => r;
export const FICTIONAL = 'Illustrative data. These organizations and figures are fictional. Produced by the Public Benefit Ledger demonstration portfolio; not affiliated with Anthropic.';

export function realLedger() {
  const real = ledger.records.filter((r: any) => r.layer === 'real').map(strip);
  return {
    about: 'Public Benefit Ledger: an independent, unofficial record of Anthropic’s public benefit commitments. Not affiliated with Anthropic. Facts are assertions from primary sources; superseded facts are kept.',
    license: 'Data written for this ledger: CC BY 4.0. Quotations remain the property of their sources.',
    generated: new Date().toISOString().slice(0, 10),
    current: Object.fromEntries(ledger.commitments().map((c: any) => [c.id, Object.fromEntries(ledger.currentFacts(c.id).map((f: any) => [f.field, { value: f.value, unit: f.unit, display: f.display, fact_id: f.id }]))])),
    records: real,
  };
}

const csvCell = (v: any) => { const s = v === undefined || v === null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function factsCsv() {
  const cols = ['fact_id', 'subject_id', 'field', 'value', 'unit', 'display', 'as_of', 'current', 'change_reason', 'supersedes_fact_id', 'quote', 'locator', 'source_title', 'source_url', 'source_published'];
  const rows = ledger.all('fact').filter((f: any) => f.layer === 'real').map((f: any) => {
    const c = ledger.get(f.citation_id); const s = ledger.get(c.source_id);
    return [f.id, f.subject_id, f.field, f.value, f.unit, f.display, f.as_of, ledger.isCurrent(f) && f.change_reason !== 'retraction', f.change_reason, f.supersedes_fact_id, c.quote, c.locator, s.title, s.url, s.published_date];
  });
  return [cols, ...rows].map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}

const PREFIX = '360G-demo-bayline';
export function demo360() {
  const funder = ledger.get('org-demo-bayline');
  return {
    _note: FICTIONAL,
    _format: 'Follows the 360Giving Data Standard field names (https://standard.threesixtygiving.org). Not published to the 360Giving registry.',
    grants: ledger.all('grant').map((g: any) => {
      const r = ledger.get(g.grantee_id); const p = ledger.get(g.program_id); const appr = ledger.get(g.approval_event_id);
      return {
        id: `${PREFIX}-${g.id}`,
        title: g.title,
        description: `${g.description} ${FICTIONAL}`,
        currency: g.currency,
        amountAwarded: ledger.grantTotal(g.id),
        amountDisbursed: ledger.releasedForGrant(g.id),
        awardDate: appr.date,
        plannedDates: [{ startDate: g.planned_start, endDate: g.planned_end }],
        recipientOrganization: [{ id: `XI-DEMO-${r.id}`, name: r.name, city: r.city }],
        fundingOrganization: [{ id: `XI-DEMO-${funder.id}`, name: funder.name }],
        grantProgramme: [{ code: p.id, title: p.name }],
        beneficiaryLocation: [{ name: g.beneficiary_location, countryCode: 'US' }],
        classifications: g.ai_effect.map((t: string) => ({ vocabulary: 'public-benefit-ledger:ai_effect', code: t })),
        fundingModel: g.funding_model,
        dataSource: 'https://github.com/johnsonadamc/public-benefit-ledger',
      };
    }),
  };
}

const PERIOD = (p: string) => {
  const [y, q] = p.split('-'); const n = Number(q.slice(1));
  if (q.startsWith('Q')) { const sm = (n - 1) * 3 + 1; const em = sm + 2; const last = new Date(Date.UTC(+y, em, 0)).getUTCDate(); return [`${y}-${String(sm).padStart(2, '0')}-01`, `${y}-${String(em).padStart(2, '0')}-${last}`]; }
  return q === 'H1' ? [`${y}-01-01`, `${y}-06-30`] : [`${y}-07-01`, `${y}-12-31`];
};
export function demoIati() {
  return {
    _note: FICTIONAL,
    _format: 'Mirrors the IATI Standard results structure (https://iatistandard.org/en/iati-standard/203/activity-standard/iati-activities/iati-activity/result/) in JSON. Result type 1 = output, 2 = outcome. Indicator measure 1 = unit, 2 = percentage.',
    activities: ledger.all('grant').map((g: any) => ({
      'iati-identifier': `${PREFIX}-${g.id}`,
      title: g.title,
      result: ledger.metricsOf(g.id).filter((m: any) => m.measurements.length).map((m: any) => ({
        type: m.level === 'outcome' || m.level === 'impact' ? 2 : 1,
        title: m.name,
        indicator: [{
          measure: m.measure_type === 'percentage' ? 2 : 1,
          ascending: m.direction === 'higher_is_better' ? 1 : 0,
          title: m.name,
          description: m.definition,
          reference: m.framework_ref ? [{ vocabulary: '99', code: m.framework_ref, 'indicator-uri': m.framework_url }] : [],
          baseline: m.baseline ? { year: Number(m.baseline.period.slice(0, 4)), value: m.baseline.value } : undefined,
          period: m.measurements.filter((x: any) => x.value !== null).map((x: any) => { const [s, e] = PERIOD(x.period); return { 'period-start': s, 'period-end': e, actual: { value: x.value } }; }),
        }],
      })),
    })),
  };
}
