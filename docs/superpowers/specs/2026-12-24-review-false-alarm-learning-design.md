# Review specialists learn from false alarms — design

Status: proposed, awaiting approval
Size: small change (short design)

## Intent

`/review` (and `/ship`, which shares the same specialist step) already runs a
team of parallel specialist reviewers. They keep raising the same false alarms
across branches, because nothing turns "you were wrong here" into something
they read next time. Goal: when the user rejects a finding as wrong for this
codebase, every future review in this project stops raising it.

## Goals / non-goals / anti-goals

- **Goal:** a finding the user marks as "not a problem here" becomes a lesson
  the specialist that raised it reads on every later review in this project.
- **Non-goal:** catching more real bugs (option B, deferred).
- **Non-goal:** learning from auto-fixed findings. They are never shown as a
  question, so a wrong auto-fix leaves no signal. Known limit.
- **Anti-goal:** a lesson the user never confirmed. Only an explicit user
  choice creates one; nothing is inferred from plain "Skip".
- **Anti-goal:** a lesson that silences a real risk class wholesale. Lessons
  describe the specific situation, not a blanket "never flag X".

## Approaches considered

1. **Ask why at skip time (chosen).** Add a third answer to each review
   question; that answer writes a user-confirmed lesson. Clean, trusted signal;
   one extra choice per question.
2. Infer lessons from repeated skips in review history. No new question, but
   "Skip" mixes "wrong" with "not now", so it learns wrong lessons; inferred
   lessons decay and are untrusted.
3. Specialists log their own lessons. Dropped: they finish before the user
   decides anything.

## Design

**1. New answer in the review questions.** In `/review` Step 5c
(`review/SKILL.md.tmpl`) and `/ship`'s equivalent (`ship/SKILL.md.tmpl`, the
"A) Fix  B) Skip" item), each item becomes:
`A) Fix  B) Skip (not now)  C) Not a problem here`.
On C, the agent asks nothing more unless the reason isn't clear from context;
one short follow-up ("why is this fine here?") is allowed.

**2. Lesson written on C.** One call per dismissed finding:

```
gstack-learnings-log '{"skill":"review","type":"preference",
  "key":"not-a-bug-<specialist>-<short-slug>",
  "insight":"<what the code does and why it is fine in this project>",
  "confidence":10,"source":"user-stated","files":["<path>"]}'
```

- `<specialist>` = the finding's `specialist` field; `core` for findings from
  the main critical pass.
- `source: user-stated` makes it trusted and exempt from confidence decay
  (existing behavior of `gstack-learnings-log` / `-search`).
- The insight must be phrased as a fact about the code, not an instruction.
  `gstack-learnings-log` rejects text matching "do not flag/report", so
  "Raw SQL in `db/reports/*.sql` is read-only and runs against a replica"
  works; "Do not flag raw SQL" is rejected.

**3. Specialists read their lessons.** In the dispatch prompt
(`generateSpecialistDispatch` in `scripts/resolvers/review-army.ts`), next to
the existing pitfalls search, add:

```
gstack-learnings-search --type preference --query "not-a-bug-<specialist>" --limit 10
```

and a prompt section: "Known non-issues in this project (confirmed by the
user). Don't report findings that match these situations: {lessons or 'none'}".
The key prefix doubles as the filter, so `gstack-learnings-search` needs no
changes. The main critical pass reads `not-a-bug-core` the same way.

**4. Review log.** Dismissed findings are recorded with
`"action":"dismissed"` in the `findings` array, and the Step 5.0 / 9.3
cross-review dedup (`scripts/resolvers/review.ts`) suppresses `dismissed`
fingerprints the same way it suppresses `skipped`.

## Tests (free tier)

- `gen-skill-docs` / skill-validation: generated `/review` and `/ship` contain
  the C option, the `not-a-bug-` log call, and the specialist search line.
- `gstack-learnings-search --type preference --query not-a-bug-security`
  returns only security lessons (fixture JSONL).
- Learnings-log rejects an instruction-phrased insight (existing behavior,
  pinned by a test so a later sanitizer change can't silently break this).

## Left to the builder

- Exact wording of the C option and follow-up question.
- Slug derivation for the key (from category + path stem is fine).
- Whether `gstack-specialist-stats` should stop counting dismissed findings
  as hits (a specialist that only produces false alarms currently looks
  useful). Recommended follow-up, not in this change.
