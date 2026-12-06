import { demo360 } from '../../lib/exports';
export const GET = () => new Response(JSON.stringify(demo360(), null, 2), { headers: { 'Content-Type': 'application/json' } });
