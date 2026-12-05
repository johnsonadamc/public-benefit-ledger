#!/usr/bin/env node
// Post-build checks on the generated site:
//  - every page carries the independence disclaimer in header and footer
//  - every demonstration page carries the illustrative banner
//  - no real-layer page names a fictional organization
//  - internal links resolve
//  - no page loads third-party scripts
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRecords } from '../lib/ledger.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const pages = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : p.endsWith('.html') && pages.push(p); } })(dist);

const fictional = loadRecords(path.join(root, 'data')).filter((r) => r.kind === 'organization' && r.illustrative).map((r) => r.name);
const errors = [];
const exists = (href) => {
  const clean = decodeURI(href.split('#')[0].split('?')[0]);
  const p = path.join(dist, clean);
  return fs.existsSync(p) && (fs.statSync(p).isFile() || fs.existsSync(path.join(p, 'index.html')));
};
for (const file of pages) {
  const rel = '/' + path.relative(dist, file);
  const html = fs.readFileSync(file, 'utf8');
  if (!html.includes('data-disclaimer="header"') || !html.includes('data-disclaimer="footer"')) errors.push(`${rel}: missing the independence disclaimer`);
  const isDemo = html.includes('data-layer="demo"');
  if (isDemo && !html.includes('data-demo-banner')) errors.push(`${rel}: demonstration page without the illustrative banner`);
  if (!isDemo && !rel.startsWith('/404')) {
    const text = html.replace(/<[^>]+>/g, ' ');
    for (const n of fictional) if (text.includes(n)) errors.push(`${rel}: real-layer page names fictional organization "${n}"`);
  }
  if (/<script[^>]+src=["']https?:/i.test(html)) errors.push(`${rel}: loads a third-party script`);
  for (const m of html.matchAll(/href="(\/[^"]*)"/g)) if (!exists(m[1])) errors.push(`${rel}: broken internal link ${m[1]}`);
}
if (errors.length) { console.error(errors.map((e) => `✗ ${e}`).join('\n')); process.exit(1); }
console.log(`✓ ${pages.length} pages: disclaimer present, demonstration pages labeled, internal links resolve.`);
