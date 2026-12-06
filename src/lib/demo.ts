import { ledger } from './data';

export const WHEN = [
  { key: 'before', label: 'Before job loss' },
  { key: 'during', label: 'During' },
  { key: 'after', label: 'After' },
  { key: 'throughout', label: 'Throughout' },
];
export const STATE_LABEL: Record<string, string> = { planned: 'Planned', eligible: 'Eligible for release', released: 'Released', partly_released: 'Partly released', withheld: 'Withheld', cancelled: 'Cancelled' };
export const MODEL_LABEL: Record<string, string> = { staged: 'Staged', unrestricted: 'Unrestricted', outcomes_based: 'Outcomes-based', research: 'Research milestones' };
export const EVIDENCE_LABEL: Record<string, string> = { none: 'None', pilot: 'Pilot', promising: 'Promising', moderate: 'Moderate', strong: 'Strong' };
export const PAYOUT_LABEL = (s: any) => s.payout_rule.type === 'pro_rata'
  ? `Pro rata to the share achieved, nothing below ${Math.round(s.payout_rule.floor_share * 100)}%`
  : s.payout_rule.type === 'on_receipt' ? 'Paid when the required report is received' : 'All or nothing: every criterion must be met';
export const TRIGGER_LABEL = (s: any) => s.release_trigger.type === 'date' ? 'On the planned date' : s.release_trigger.type === 'criteria' ? 'When its criteria are met' : `Outside event: ${s.release_trigger.description}`;

export const programs = () => ledger.all('program').sort((a: any, b: any) => (a.order ?? 9) - (b.order ?? 9));
export const grants = () => ledger.all('grant');
export const totals = () => {
  const gs = grants();
  return {
    committed: ledger.current('cm-demo-bayline-fund', 'amount')?.value ?? 0,
    awarded: gs.reduce((s: number, g: any) => s + ledger.grantTotal(g.id), 0),
    released: gs.reduce((s: number, g: any) => s + ledger.releasedForGrant(g.id), 0),
    grants: gs.length,
  };
};
export const latest = (metric: any) => [...(metric?.measurements ?? [])].reverse().find((m: any) => m.value !== null);
export const thresholdsFor = (metric: any) => ledger.all('criterion').filter((c: any) => c.metric_id === metric.id).map((c: any) => {
  const t = ledger.threshold(c); return t ? { value: t.value, label: `${c.graduation ? 'graduation' : 'criterion'} ${t.value}${metric.unit === '%' ? '%' : ''}` } : null;
}).filter(Boolean);
