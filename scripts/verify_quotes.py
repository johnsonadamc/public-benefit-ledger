#!/usr/bin/env python3
"""Check that every citation's quote appears, word for word, in its source.

Fetches each source once (HTML or PDF), extracts its text, normalizes
whitespace, quotation marks and dashes, and looks for each quote.

Exit codes: 0 = every reachable quote found; 1 = a quote is missing from a
source that loaded; 2 = with --strict, a source could not be loaded.

Usage: python3 scripts/verify_quotes.py [--strict] [--only src-id,...] [--context "phrase"]
"""
import argparse, hashlib, html, io, json, os, re, sys, time, unicodedata, urllib.request
from html.parser import HTMLParser
from pathlib import Path

try:
    import yaml
except ImportError:
    sys.exit('Needs PyYAML: pip install pyyaml pypdf')

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / '.cache' / 'sources'
# sec.gov refuses requests unless the user agent names a contact email.
UA = os.environ.get('SOURCE_USER_AGENT') or 'Public Benefit Ledger pensacolaatlas@proton.me'


class TextExtractor(HTMLParser):
    SKIP = {'script', 'style', 'noscript', 'template', 'svg'}
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.skip = [], 0
    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP: self.skip += 1
        elif tag in ('br', 'p', 'div', 'li', 'td', 'th', 'tr', 'h1', 'h2', 'h3', 'h4'): self.parts.append(' ')
    def handle_endtag(self, tag):
        if tag in self.SKIP and self.skip: self.skip -= 1
        elif tag in ('p', 'div', 'li', 'td', 'th', 'tr'): self.parts.append(' ')
    def handle_data(self, data):
        if not self.skip: self.parts.append(data)


def normalize(s):
    s = unicodedata.normalize('NFKC', html.unescape(s))
    s = re.sub(r'[‘’‚‛′`]', "'", s)
    s = re.sub(r'[“”„″]', '"', s)
    s = re.sub(r'[‐-―−]', '-', s)
    s = s.replace('­', '')
    s = re.sub(r'\s+', ' ', s)
    # Inline tags can split a phrase from its punctuation ("$200 million ." ).
    s = re.sub(r' ([.,;:!?)\]])', r'\1', s)
    s = re.sub(r'([(\[$]) ', r'\1', s)
    return s.strip().lower()


def load_yaml_records(base):
    out = []
    for p in sorted(base.rglob('*.yaml')):
        doc = yaml.safe_load(p.read_text())
        for r in (doc if isinstance(doc, list) else [doc]):
            if isinstance(r, dict): out.append(r)
    return out


def fetch(source):
    url = source['url']
    CACHE.mkdir(parents=True, exist_ok=True)
    key = hashlib.sha256(url.encode()).hexdigest()[:16]
    cached = CACHE / f'{key}.txt'
    if cached.exists() and time.time() - cached.stat().st_mtime < 6 * 3600:
        return cached.read_text()
    last = None
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': '*/*'})
            with urllib.request.urlopen(req, timeout=60) as r:
                body = r.read()
                ctype = r.headers.get('Content-Type', '')
            break
        except Exception as e:  # network errors are reported, not fatal
            last = e
            time.sleep(2 * (attempt + 1))
    else:
        raise RuntimeError(f'{type(last).__name__}: {last}')
    if source.get('format') == 'pdf' or 'pdf' in ctype or body[:4] == b'%PDF':
        from pypdf import PdfReader
        text = ' '.join((pg.extract_text() or '') for pg in PdfReader(io.BytesIO(body)).pages)
    else:
        ex = TextExtractor()
        ex.feed(body.decode('utf-8', errors='replace'))
        text = ' '.join(ex.parts)
    cached.write_text(text)
    return text


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--strict', action='store_true', help='fail if a source cannot be loaded')
    ap.add_argument('--only', help='comma-separated source ids')
    ap.add_argument('--context', action='append', default=[], help='print text around a phrase (research aid)')
    ap.add_argument('--context-chars', type=int, default=700)
    ap.add_argument('--json', help='write a JSON report to this path')
    args = ap.parse_args()

    records = load_yaml_records(ROOT / 'data')
    sources = {r['id']: r for r in records if r.get('kind') == 'source'}
    citations = [r for r in records if r.get('kind') == 'citation' and r.get('quote')]
    only = set(args.only.split(',')) if args.only else None

    report = {'checked': 0, 'found': 0, 'missing': [], 'unreachable': {}}
    texts = {}
    for sid, src in sorted(sources.items()):
        if src.get('illustrative') or not src.get('url') or (only and sid not in only):
            continue
        try:
            texts[sid] = normalize(fetch(src))
            print(f'loaded  {sid}  ({len(texts[sid]):,} chars)')
        except Exception as e:
            report['unreachable'][sid] = str(e)
            print(f'UNREACHABLE  {sid}: {e}')
            if os.environ.get('GITHUB_ACTIONS'):
                print(f'::warning title=Source not reachable::{sid}: {e} (check its quotes by hand)')

    for phrase in args.context:
        n = normalize(phrase)
        for sid, t in texts.items():
            for m in re.finditer(re.escape(n), t):
                a = max(0, m.start() - args.context_chars); b = m.end() + args.context_chars
                print(f'\n--- context: "{phrase}" in {sid} at {m.start()} ---\n{t[a:b]}\n')

    for c in sorted(citations, key=lambda c: c['id']):
        sid = c['source_id']
        if sid not in texts:
            continue
        report['checked'] += 1
        if normalize(c['quote']) in texts[sid]:
            report['found'] += 1
        else:
            report['missing'].append({'citation': c['id'], 'source': sid, 'quote': c['quote']})
            print(f'MISSING  {c["id"]} in {sid}: "{c["quote"]}"')
            if os.environ.get('GITHUB_ACTIONS'):
                # Shown on the pull request, so a missing quote is visible without opening the log.
                t = texts[sid]
                print(f'::error title=Quote not found::{c["id"]} not found in {sid} '
                      f'(page text loaded: {len(t):,} chars, starting "{t[:160]}")')

    print(f"\n{report['found']} of {report['checked']} quotes found; "
          f"{len(report['missing'])} missing; {len(report['unreachable'])} sources unreachable.")
    if args.json:
        Path(args.json).write_text(json.dumps(report, indent=2))
    if report['missing']:
        return 1
    if args.strict and report['unreachable']:
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
