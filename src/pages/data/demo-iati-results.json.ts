import { demoIati } from '../../lib/exports';
export const GET = () => new Response(JSON.stringify(demoIati(), null, 2), { headers: { 'Content-Type': 'application/json' } });
