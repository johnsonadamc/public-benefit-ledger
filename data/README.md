# Data

Each record is YAML and has `kind`, `id` and `layer`. IDs are permanent once published: pages and permalinks
depend on them. Kinds and their schemas are in `/schemas`.

| Kind | Prefix | What it is |
|---|---|---|
| organization | `org-` | Anyone who commits, holds, receives or reports |
| commitment | `cm-` | A dated promise to give, fund, do or disclose |
| fact | `f-` | One cited assertion about one field of one record |
| citation | `cit-` | Where exactly a fact is stated, with the exact quote |
| source | `src-` | A document |
| disclosure | `dq-` | A neutral open question, and what (if anything) answered it |
| event | `ev-` | A dated thing that happened, with a rationale for decisions |
| program, grant, stage, criterion, metric | `prg-`, `gr-`, `st-`, `cr-`, `m-` | Grant tracking (demonstration layer today) |
| indicator | `ind-` | A real public statistic shown as context, never a release criterion |

## Rules for changing data

- **Never edit a published fact's value.** Add a new fact with `supersedes_fact_id` and a `change_reason`
  (`update`, `correction` or `retraction`) and a `reason_note`.
- **Quote exactly.** `quote` must appear word for word in the source; the quote check fetches it.
- **Primary sources only** on the real layer: Anthropic's own pages and documents, and SEC filings.
- **Neutral words.** The validator rejects "late", "overdue", "on track" and similar on the real layer.
- **Disclosure items** move to `resolved` only when a primary source answers them; `pending_check` means a
  filing may answer the question and nobody has confirmed it yet.

## Layout choices

Real-layer records are one file per record so each pull request shows exactly which facts changed.
Demonstration grants keep a grant and all its parts (stages, criteria, measures with their measurements,
decisions) in one file, because they are written and reviewed together. Measurements are stored inside
their metric rather than as separate files; a value of `null` with a note means the group was too small to report.
