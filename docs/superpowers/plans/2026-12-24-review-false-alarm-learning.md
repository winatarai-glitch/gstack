# Review False-Alarm Learning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When the user answers "C) Not a problem here" to a `/review` or `/ship` finding, save a trusted lesson that the specialist which raised it (or the core pass) reads on every later review in this project.

**Architecture:** Two new template resolvers in `scripts/resolvers/learnings.ts`: `KNOWN_NON_ISSUES` (load lessons before the core pass) and `DISMISS_LEARNING` (write a lesson on answer C). The specialist dispatch prompt in `review-army.ts` gains a per-specialist lesson search. The shared cross-review dedup suppresses `dismissed` fingerprints like `skipped`. No changes to `bin/gstack-learnings-*`: the key prefix `not-a-bug-<specialist>-` is the filter.

**Tech Stack:** Bun, TypeScript template resolvers, bash bin scripts, `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-24-review-false-alarm-learning-design.md`

## Global Constraints

- Lesson shape (verbatim from spec): `{"skill":"review","type":"preference","key":"not-a-bug-<specialist>-<short-slug>","insight":"...","confidence":10,"source":"user-stated","files":["<path>"]}`. In `/ship` use `"skill":"ship"`.
- `<specialist>` is the finding's `specialist` field; `core` when absent (main critical / checklist pass).
- Insights are facts about the code, never instructions (the log sanitizer rejects "do not flag/report/mention").
- Option wording: `A) Fix  B) Skip (not now)  C) Not a problem here`.
- Review-log action for C is `"dismissed"`.
- Resolvers follow the existing host pattern: `ctx.host === 'codex' ? '$GSTACK_BIN' : ctx.paths.binDir`.
- Per CLAUDE.md: edit `.tmpl` + resolvers, then `bun run gen:skill-docs`; commit regenerated `SKILL.md` files in their own commit. Never `git add -A`; never stage `browse/dist/` or `design/dist/`.
- `bun test` must pass before every commit.

## Review Focus

1. **Instruction-phrased insight gets rejected** (`gstack-learnings-log` exits 1). Expected: the agent rephrases as a fact and retries once, and tells the user if it still fails; never drops the lesson silently. Test in Task 2.
2. **Finding with no `specialist` field** (core pass). Expected: key uses `core`, and the core pass loads `not-a-bug-core-`. Tests in Tasks 2 and 1.
3. **Specialist-name prefix collisions** in the search query (`not-a-bug-data` vs `not-a-bug-data-migration`). Expected: queries end in `-` so one specialist never loads another's lessons. Test in Task 1 and Task 3.
4. **Re-dismissing the same situation** creates a second entry with the same key. Expected: latest wins (existing dedup), only one lesson shown. Test in Task 1.
5. **Dismissed finding whose file later changes.** Expected: the branch-level suppression lifts (same rule as `skipped`); the project lesson still applies. Test in Task 4.

---

### Task 1: Pin the learnings behavior this feature relies on

Characterization tests only; they should pass against current code. If any fails, stop and report: the design's "no bin changes" assumption is wrong.

**Files:**
- Test: `test/learnings.test.ts` (new `describe('not-a-bug lessons', ...)` block, reusing `runLog` / `runSearch`)

**Interfaces:**
- Produces: nothing new; locks behavior of `gstack-learnings-log` and `gstack-learnings-search --type preference --query`.

- [ ] **Step 1: Write the tests**

```ts
describe('not-a-bug lessons', () => {
  const lesson = (key: string, insight: string) => JSON.stringify({
    skill: 'review', type: 'preference', key, insight,
    confidence: 10, source: 'user-stated', files: ['db/reports/a.sql'],
  });

  test('query with trailing hyphen isolates one specialist', () => {
    runLog(lesson('not-a-bug-security-raw-sql', 'Raw SQL in db/reports is read-only against a replica'));
    runLog(lesson('not-a-bug-data-migration-backfill', 'Backfills here run offline in maintenance windows'));
    runLog(lesson('not-a-bug-core-n-plus-one', 'Admin export loops are capped at 50 rows'));
    const out = runSearch('--type preference --query not-a-bug-security- --limit 10');
    expect(out).toContain('not-a-bug-security-raw-sql');
    expect(out).not.toContain('data-migration');
    expect(out).not.toContain('not-a-bug-core');
  });

  test('user-stated lesson is trusted and keeps confidence 10', () => {
    runLog(lesson('not-a-bug-core-n-plus-one', 'Admin export loops are capped at 50 rows'));
    const line = JSON.parse(fs.readFileSync(findLearningsFile()!, 'utf-8').trim());
    expect(line.trusted).toBe(true);
    expect(runSearch('--type preference --query not-a-bug-core-')).toContain('confidence: 10/10');
  });

  test('re-dismissing the same key shows only the latest insight', () => {
    runLog(lesson('not-a-bug-testing-snapshot', 'old reason'));
    runLog(lesson('not-a-bug-testing-snapshot', 'new reason'));
    const out = runSearch('--type preference --query not-a-bug-testing-');
    expect(out).toContain('new reason');
    expect(out).not.toContain('old reason');
  });

  test('instruction-phrased insight is rejected', () => {
    const r = runLog(lesson('not-a-bug-security-x', 'Do not flag raw SQL here'), { expectFail: true });
    expect(r.exitCode).not.toBe(0);
  });
});
```

- [ ] **Step 2: Run** `bun test test/learnings.test.ts` — Expected: all pass. (Re-dismiss test: if timestamps tie in "latest wins", add an explicit `ts` to each entry rather than changing bin code.)

- [ ] **Step 3: Commit**

```bash
git add test/learnings.test.ts
git commit -m "test: pin learnings behavior for not-a-bug lessons"
```

---

### Task 2: `KNOWN_NON_ISSUES` and `DISMISS_LEARNING` resolvers

**Files:**
- Modify: `scripts/resolvers/learnings.ts`
- Modify: `scripts/resolvers/index.ts` (register both)
- Test: `test/gen-skill-docs.test.ts` (new `describe('false-alarm learning resolvers', ...)`)

**Interfaces:**
- Produces: `generateKnownNonIssues(ctx: TemplateContext): string` → placeholder `{{KNOWN_NON_ISSUES}}`
- Produces: `generateDismissLearning(ctx: TemplateContext): string` → placeholder `{{DISMISS_LEARNING}}`

- [ ] **Step 1: Write the failing tests** (call the resolvers directly with a minimal `TemplateContext`, the way other resolver tests in this file build one; use `skillName: 'review'` and a codex variant)

```ts
describe('false-alarm learning resolvers', () => {
  test('KNOWN_NON_ISSUES loads core lessons with trailing hyphen', () => {
    const out = generateKnownNonIssues(ctx);
    expect(out).toContain('gstack-learnings-search --type preference --query "not-a-bug-core-" --limit 10');
    expect(out).toContain('Known non-issues');
  });
  test('DISMISS_LEARNING writes a trusted preference lesson', () => {
    const out = generateDismissLearning(ctx);
    expect(out).toContain('"type":"preference"');
    expect(out).toContain('"key":"not-a-bug-SPECIALIST-SHORT_SLUG"');
    expect(out).toContain('"source":"user-stated"');
    expect(out).toContain('"confidence":10');
    expect(out).toContain('"skill":"review"');
    expect(out).toMatch(/specialist.*field.*core/is);
  });
  test('DISMISS_LEARNING tells the agent to rephrase and retry on rejection', () => {
    const out = generateDismissLearning(ctx);
    expect(out).toMatch(/fact about the code/i);
    expect(out).toMatch(/rejected.*rephrase.*retry once/is);
    expect(out).toMatch(/tell the user/i);
  });
  test('codex host uses $GSTACK_BIN', () => {
    expect(generateDismissLearning(codexCtx)).toContain('$GSTACK_BIN/gstack-learnings-log');
    expect(generateKnownNonIssues(codexCtx)).toContain('$GSTACK_BIN/gstack-learnings-search');
  });
});
```

- [ ] **Step 2: Run** `bun test test/gen-skill-docs.test.ts -t "false-alarm"` — Expected: FAIL (not exported).

- [ ] **Step 3: Implement both in `scripts/resolvers/learnings.ts`, register in `index.ts`**

`generateKnownNonIssues`: heading "Known non-issues", the bash search block, and one sentence: these are situations the user confirmed are fine in this project; don't report core-pass findings that match them, and when one is suppressed print `Known non-issue applied: [key]`.

`generateDismissLearning`: heading "When the user answers C) Not a problem here", then: record the finding with action `dismissed`; derive `SPECIALIST` from the finding's `specialist` field (`core` if absent) and `SHORT_SLUG` from category + file stem (lowercase, `[a-z0-9-]`); ask one short follow-up only if the reason isn't clear; the log call using `"skill":"${ctx.skillName}"`; insight written as a fact about the code with an example pair (good: "Raw SQL in `db/reports/*.sql` is read-only and runs against a replica"; rejected: "Do not flag raw SQL"); if the log command is rejected, rephrase as a fact and retry once, and if it fails again tell the user the lesson wasn't saved.

- [ ] **Step 4: Run** `bun test test/gen-skill-docs.test.ts -t "false-alarm"` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/resolvers/learnings.ts scripts/resolvers/index.ts test/gen-skill-docs.test.ts
git commit -m "feat: resolvers for loading and writing not-a-bug lessons"
```

---

### Task 3: Specialists read their own lessons

**Files:**
- Modify: `scripts/resolvers/review-army.ts` (`generateSpecialistDispatch`)
- Test: `test/gen-skill-docs.test.ts` (same describe block)

**Interfaces:**
- Consumes: key convention `not-a-bug-<specialist>-` from Task 2.

- [ ] **Step 1: Write the failing test**

```ts
test('specialist dispatch loads per-specialist known non-issues', () => {
  const out = generateReviewArmy(ctx);
  expect(out).toContain('gstack-learnings-search --type preference --query "not-a-bug-{specialist}-" --limit 10');
  expect(out).toContain('Known non-issues in this project (confirmed by the user)');
  expect(out).toContain('Known non-issues: {non-issues or \'none\'}');
});
```

- [ ] **Step 2: Run** — Expected: FAIL.

- [ ] **Step 3: Implement.** In the "Each specialist subagent prompt" list, add item 4 after the pitfalls search: the search above, with `{specialist}` being the specialist's file name (`security`, `data-migration`, …). In the quoted subagent instructions, add before `CHECKLIST:` the line `Known non-issues in this project (confirmed by the user). Don't report findings that match these situations.` followed by `Known non-issues: {non-issues or 'none'}`. Renumber the following item.

- [ ] **Step 4: Run** `bun test test/gen-skill-docs.test.ts -t "false-alarm"` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/resolvers/review-army.ts test/gen-skill-docs.test.ts
git commit -m "feat: review specialists load their known non-issues"
```

---

### Task 4: Dedup suppresses `dismissed` like `skipped`

**Files:**
- Modify: `scripts/resolvers/review.ts` (`generateCrossReviewDedup`)
- Test: `test/gen-skill-docs.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
test('cross-review dedup suppresses skipped and dismissed, re-raises on change', () => {
  const out = generateCrossReviewDedup(ctx);
  expect(out).toContain('`action: "skipped"` or `action: "dismissed"`');
  expect(out).toContain('previously skipped or dismissed by user');
  expect(out).toMatch(/NOT in the changed-files set/);
  expect(out).toContain('never `fixed` or `auto-fixed`');
});
```

- [ ] **Step 2: Run** — Expected: FAIL.

- [ ] **Step 3: Implement.** Change the collect step to `action: "skipped"` or `action: "dismissed"`, the print line to "previously skipped or dismissed by user", and the "Only suppress" sentence to cover both. Leave the changed-file rule as is.

- [ ] **Step 4: Run** — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/resolvers/review.ts test/gen-skill-docs.test.ts
git commit -m "feat: dedup suppresses dismissed findings on the branch"
```

---

### Task 5: Wire into `/review` and `/ship` templates, regenerate

**Files:**
- Modify: `review/SKILL.md.tmpl`, `ship/SKILL.md.tmpl`
- Regenerate: every `SKILL.md` that `bun run gen:skill-docs` changes
- Test: `test/gen-skill-docs.test.ts`

**Interfaces:**
- Consumes: `{{KNOWN_NON_ISSUES}}`, `{{DISMISS_LEARNING}}` (Task 2); generated text from Tasks 3–4.

- [ ] **Step 1: Write the failing test** (reads generated files)

```ts
for (const skill of ['review', 'ship']) {
  test(`${skill}/SKILL.md offers C) Not a problem here and wires lessons`, () => {
    const c = fs.readFileSync(path.join(ROOT, skill, 'SKILL.md'), 'utf-8');
    expect(c).toContain('A) Fix  B) Skip (not now)  C) Not a problem here');
    expect(c).toContain('not-a-bug-core-');
    expect(c).toContain('"key":"not-a-bug-SPECIALIST-SHORT_SLUG"');
    expect(c).toContain(`"skill":"${skill}"`);
    expect(c).toContain('`"dismissed"` (user chose C');
  });
}
```

- [ ] **Step 2: Run** — Expected: FAIL.

- [ ] **Step 3: Edit templates.**
  - `review/SKILL.md.tmpl`: put `{{KNOWN_NON_ISSUES}}` right after `{{LEARNINGS_SEARCH}}` (before Step 4). In Step 5c, change options to `A) Fix  B) Skip (not now)  C) Not a problem here` (list bullet and both example items). Put `{{DISMISS_LEARNING}}` at the end of Step 5c. In the review-log `findings` ACTION list, add `` `"dismissed"` (user chose C in Step 5c) ``.
  - `ship/SKILL.md.tmpl` Step 9: put `{{KNOWN_NON_ISSUES}}` after item 1 (read checklist). Item 6 per-item options become the same three; add `{{DISMISS_LEARNING}}` after item 6. Item 8 summary becomes `(J fixed, L skipped, D dismissed)`. In the review-log ACTION list add `` `"dismissed"` (user chose C) ``.

- [ ] **Step 4: Regenerate and run everything**

Run: `bun run gen:skill-docs && bun test`
Expected: all pass, including skill validation. Check `git status` shows only `.tmpl`, resolver/test files already committed, and regenerated `SKILL.md` files (no `dist/` binaries staged).

- [ ] **Step 5: Commit in two parts**

```bash
git add review/SKILL.md.tmpl ship/SKILL.md.tmpl test/gen-skill-docs.test.ts
git commit -m "feat: offer 'Not a problem here' in review and ship questions"
git add $(git diff --name-only -- '*SKILL.md')
git commit -m "chore: regenerate SKILL.md files"
```

- [ ] **Step 6: Size check.** `bun run skill:check`; confirm `ship/SKILL.md` and `review/SKILL.md` did not cross the 160KB warning because of this change (expected growth: under 3KB each).
