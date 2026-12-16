import fs from 'node:fs';
import path from 'node:path';
import { Ledger, AI_EFFECT_LABELS, formatUsd, formatDate } from '../../lib/ledger.mjs';
import { watchList, summarizeState } from '../../lib/watcher.mjs';

export const ledger: any = Ledger.fromDir(path.resolve(process.cwd(), 'data'));
export { AI_EFFECT_LABELS, formatUsd, formatDate };

export const SITE = {
  name: 'Public Benefit Ledger',
  maintainer: 'Adam Johnson',
  repo: 'https://github.com/johnsonadamc/public-benefit-ledger',
  issues: 'https://github.com/johnsonadamc/public-benefit-ledger/issues/new/choose',
};

/** The most recent date any real-layer disclosure item was checked. */
export const lastChecked: string = ledger.all('disclosure').map((d: any) => d.last_checked).sort().pop();

/** The most recent date a person reviewed the records: a disclosure item checked or a source retrieved. */
export const recordsUpdated: string = [
  ...ledger.all('disclosure').filter((d: any) => d.layer === 'real').map((d: any) => d.last_checked),
  ...ledger.all('source').filter((s: any) => s.layer === 'real').map((s: any) => s.retrieved_at),
].filter(Boolean).sort().pop();

/**
 * What the daily source watcher last recorded, copied in at build time by
 * scripts/fetch-watcher-state.mjs. Null when that copy was not available.
 */
function readWatcher() {
  const p = path.resolve(process.cwd(), '.cache/watcher-state.json');
  if (!fs.existsSync(p)) return null;
  const titles = Object.fromEntries(watchList(process.cwd()).map((s: any) => [s.id, s.title]));
  return summarizeState(JSON.parse(fs.readFileSync(p, 'utf8')), titles);
}
export const watcher: { lastChecked: string | null; unreachable: any[] } | null = readWatcher();

export const base = (p: string) => (p.startsWith('/') ? p : `/${p}`);
export const factUrl = (id: string) => `/facts/${id}/`;
export const commitmentUrl = (id: string) => `/commitments/${id}/`;
export const sourceUrl = (id: string) => `/sources/#${id}`;
export const grantUrl = (id: string) => `/demo/grants/${id}/`;

const DOC_TYPE: Record<string, string> = {
  announcement: 'Anthropic announcement',
  sec_filing: 'SEC filing',
  report: 'Report',
  job_posting: 'Job posting',
  statistical_release: 'Statistical release',
  research_paper: 'Research paper',
  demo_document: 'Fictional document',
};
export const docTypeLabel = (t: string) => DOC_TYPE[t] ?? t;

/** Link to the source, scrolled to the quote where the browser supports text fragments. */
export function quoteLink(url: string, quote?: string) {
  if (!url || !quote || url.includes('#')) return url;
  const words = quote.replace(/\s+/g, ' ').trim().split(' ');
  const enc = (s: string) => encodeURIComponent(s).replace(/-/g, '%2D').replace(/,/g, '%2C');
  const frag = words.length <= 10 ? enc(words.join(' ')) : `${enc(words.slice(0, 5).join(' '))},${enc(words.slice(-5).join(' '))}`;
  return `${url}#:~:text=${frag}`;
}

export const FIELD_LABELS: Record<string, string> = {
  equity: 'Equity',
  escalator: 'Further contributions',
  escalator_trigger: 'Trigger for further contributions',
  ownership: 'Ownership',
  legal_form: 'Legal form',
  use_restriction: 'Restriction on use',
  possible_uses: 'Possible uses named',
  ai_effect: 'AI effect named',
  affected_group: 'Who it is for',
  amount: 'Amount',
  typical_grant_size: 'Typical grant size',
  minimum_grant: 'Minimum grant',
  eligibility: 'Who can apply',
  grantee_sharing: 'Expectation of grantees',
  geography: 'Geography',
  research_priorities: 'Research priorities',
  fellows: 'Fellows',
  host_organizations: 'Host nonprofits',
  fellow_salary: 'Fellow salary',
  fellowship_length: 'Fellowship length',
  cohort_1: 'First cohort',
  later_cohorts: 'Later cohorts',
  employer_of_record: 'Employer of record',
  evaluator: 'Measurement and evaluation',
  measurement: 'Stated measurement plan',
  program: 'How it works',
  participation: 'Participation',
  pledge: 'Pledge',
  members: 'Co-founders',
  ipo_price: 'IPO price',
  stated_share_for_public_good: 'Combined share for the public good, as stated',
  total_amount: 'Total amount',
  threshold: 'Threshold',
  target: 'Target',
};
export const fieldLabel = (f: string) => FIELD_LABELS[f] ?? f.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
