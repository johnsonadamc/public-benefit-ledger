# Public Benefit Ledger

An independent, unofficial, read-only record of Anthropic's public benefit commitments. Every figure links
to the exact words in a primary source that support it. Not affiliated with, endorsed by or produced by Anthropic.

The site has two layers that never link to each other:

- **Real layer.** Anthropic's money and equity commitments, from its own announcements and SEC filings only,
  with a neutral list of what has not been disclosed. Phase 1 covers the Public Benefit Fund, the Economic
  Futures Research Fund, Claude Corps, the employee equity match and, as related personal pledges, the
  co-founders' pledges.
- **Demonstration layer.** A fictional AI transition portfolio in Pensacola, Florida, labeled on every screen,
  showing staged grants, release criteria, outcome measures and decisions end to end.

## The one idea

The ledger records **assertions, not current values**. A fact says who stated what, where, when, in what exact
words. When a statement changes, a new fact supersedes the old one and both stay visible. Totals are never
stored; they are calculated at build time and labeled as calculations.

## How it is checked

Every pull request runs:

| Check | What it enforces |
|---|---|
| `npm run validate` | JSON Schema for every record; references resolve; no links between layers; real facts cite primary sources; supersession is clean; no judgment words; AI-effect tags quote Anthropic; stage amounts sum to grant totals; released stages met their criteria; pro-rata amounts are right; no release criterion the grantee cannot control; displacement grants report the four core measures |
| `npm test` | Unit tests for every calculation, and a test per rule proving it rejects a broken record |
| `npm run build` | Builds the site, then checks every page has the independence notice, every demonstration page has the illustrative banner, no real page names a fictional organization, and every internal link resolves |
| `scripts/a11y.mjs` | axe-core WCAG 2.2 A/AA checks on every page, at desktop and phone widths |
| `scripts/verify_quotes.py` | Fetches each source and confirms each quotation appears word for word |

## How updates arrive

1. **Every day**, the `Watch sources` workflow checks Anthropic's SEC filings, the Anthropic newsroom, every
   cited anthropic.com page, the Public Benefit Report and the extra items in `watch/sources.yaml`. For
   anything new or changed it opens an issue labeled `source-change`, with the changed lines. It never
   edits ledger data. Its memory is kept on the `watcher-state` branch.
2. **Once a week**, a Claude Code scheduled task follows `.claude/skills/ingest-source` to turn each issue
   into a pull request with exact quotes, or closes it with a one-line reason.
3. **You** review the pull request and its preview, and merge it.

Alerts: a source that fails three days running opens a `source-broken` issue (sec.gov often refuses
GitHub's servers, so expect one for it). On Mondays a heartbeat opens a `watcher-alert` issue if
`source-change` issues sit open more than 8 days, any source is still failing after three days, or the live
site stops loading. It also opens an `expected-disclosure` issue for each entry in `watch/expected.yaml`
whose look-after date has passed. On the first Monday of a month with nothing to report, it posts a
self-closing `all-quiet` note, so silence from the watcher can be trusted.

Freshness: every build copies the watcher's memory from the `watcher-state` branch, so the site shows
"Sources last checked" (the latest daily check, as of that build) beside "Records last updated" (the
latest review of the records), and names any source that could not be reached.

## Repository layout

```
data/real/       Real-layer records, one YAML file per record (see data/README.md)
data/demo/       Fictional portfolio: one file per grant, holding its stages, criteria, measures and decisions
data/context/    Real public statistics shown beside the demonstration as dated context
schemas/         JSON Schema for each record kind
lib/ledger.mjs   Loads records; all calculations (current facts, totals, stage eligibility, pro-rata)
scripts/         Validation, quote checking, source watcher, post-build and accessibility checks
watch/           Extra sources the watcher checks daily, and disclosures Anthropic said are coming
src/             The Astro site (pages, layout, components)
tests/           node:test tests
.claude/skills/  Instructions Claude follows to turn a changed source into a pull request
```

## Working on it in the browser

Open the repository in a GitHub Codespace (Code → Codespaces → Create), then:

```
npm ci
npm run check      # validate, test and build
npm run dev        # live preview; Codespaces offers to open the forwarded port
```

Or ask Claude Code on the web to make a change; it follows `CLAUDE.md`.

## Licenses

Code: MIT. Data written for this ledger: CC BY 4.0 (see `data/LICENSE.md`). Quotations remain the property of
their sources and are used as citations.
