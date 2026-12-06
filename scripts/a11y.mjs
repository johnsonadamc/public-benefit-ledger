#!/usr/bin/env node
// Accessibility check: serves dist/ and runs axe-core (WCAG 2.2 A and AA rules)
// on every built page. Needs Playwright with Chromium:
//   npm i --no-save playwright && npx playwright install --with-deps chromium
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');

const types = { '.html': 'text/html', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.csv': 'text/csv' };
const server = http.createServer((req, res) => {
  let p = path.join(dist, decodeURI(req.url.split('?')[0]));
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(p)] ?? 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
}).listen(0);
const base = `http://localhost:${server.address().port}`;

const pages = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : e.name === 'index.html' && pages.push('/' + path.relative(dist, path.dirname(p)).replace(/\\/g, '/')); } })(dist);

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let failures = 0;
for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
  const page = await browser.newPage({ viewport });
  for (const p of pages) {
    await page.goto(base + (p.endsWith('/') ? p : p + '/'));
    await page.addScriptTag({ content: axeSource });
    const result = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }));
    for (const v of result.violations) {
      failures++;
      console.error(`✗ ${p} [${viewport.width}px] ${v.id} (${v.impact}): ${v.help}\n    ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join('\n    ')}`);
    }
  }
  await page.close();
}
await browser.close();
server.close();
if (failures) { console.error(`\n${failures} accessibility problem(s) across ${pages.length} pages.`); process.exit(1); }
console.log(`✓ axe-core found no WCAG A/AA problems on ${pages.length} pages at desktop and phone widths.`);
