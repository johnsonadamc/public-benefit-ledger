import { factsCsv } from '../../lib/exports';
export const GET = () => new Response(factsCsv(), { headers: { 'Content-Type': 'text/csv; charset=utf-8' } });
