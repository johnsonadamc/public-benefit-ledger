import { realLedger } from '../../lib/exports';
export const GET = () => new Response(JSON.stringify(realLedger(), null, 2), { headers: { 'Content-Type': 'application/json' } });
