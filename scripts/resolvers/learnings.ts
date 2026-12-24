/**
 * Learnings resolver — cross-skill institutional memory
 *
 * Learnings are stored per-project at ~/.gstack/projects/{slug}/learnings.jsonl.
 * Each entry is a JSONL line with: ts, skill, type, key, insight, confidence,
 * source, branch, commit, files[].
 *
 * Storage is append-only. Duplicates (same key+type) are resolved at read time
 * by gstack-learnings-search ("latest winner" per key+type).
 *
 * Cross-project discovery is opt-in. The resolver asks the user once via
 * AskUserQuestion and persists the preference via gstack-config.
 */
import type { TemplateContext } from './types';

export function generateLearningsSearch(ctx: TemplateContext): string {
  if (ctx.host === 'codex') {
    // Codex: simpler version, no cross-project, uses $GSTACK_BIN
    return `## Prior Learnings

Search for relevant learnings from previous sessions on this project:

\`\`\`bash
$GSTACK_BIN/gstack-learnings-search --limit 10 --exclude-key-prefix not-a-bug- 2>/dev/null || true
\`\`\`

If learnings are found, incorporate them into your analysis. When a review finding
matches a past learning, note it: "Prior learning applied: [key] (confidence N, from [date])"`;
  }

  return `## Prior Learnings

Search for relevant learnings from previous sessions:

\`\`\`bash
_CROSS_PROJ=$(${ctx.paths.binDir}/gstack-config get cross_project_learnings 2>/dev/null || echo "unset")
echo "CROSS_PROJECT: $_CROSS_PROJ"
if [ "$_CROSS_PROJ" = "true" ]; then
  ${ctx.paths.binDir}/gstack-learnings-search --limit 10 --cross-project --exclude-key-prefix not-a-bug- 2>/dev/null || true
else
  ${ctx.paths.binDir}/gstack-learnings-search --limit 10 --exclude-key-prefix not-a-bug- 2>/dev/null || true
fi
\`\`\`

If \`CROSS_PROJECT\` is \`unset\` (first time): Use AskUserQuestion:

> gstack can search learnings from your other projects on this machine to find
> patterns that might apply here. This stays local (no data leaves your machine).
> Recommended for solo developers. Skip if you work on multiple client codebases
> where cross-contamination would be a concern.

Options:
- A) Enable cross-project learnings (recommended)
- B) Keep learnings project-scoped only

If A: run \`${ctx.paths.binDir}/gstack-config set cross_project_learnings true\`
If B: run \`${ctx.paths.binDir}/gstack-config set cross_project_learnings false\`

Then re-run the search with the appropriate flag.

If learnings are found, incorporate them into your analysis. When a review finding
matches a past learning, display:

**"Prior learning applied: [key] (confidence N/10, from [date])"**

This makes the compounding visible. The user should see that gstack is getting
smarter on their codebase over time.`;
}

export function generateLearningsLog(ctx: TemplateContext): string {
  const binDir = ctx.host === 'codex' ? '$GSTACK_BIN' : ctx.paths.binDir;

  return `## Capture Learnings

If you discovered a non-obvious pattern, pitfall, or architectural insight during
this session, log it for future sessions:

\`\`\`bash
${binDir}/gstack-learnings-log '{"skill":"${ctx.skillName}","type":"TYPE","key":"SHORT_KEY","insight":"DESCRIPTION","confidence":N,"source":"SOURCE","files":["path/to/relevant/file"]}'
\`\`\`

**Types:** \`pattern\` (reusable approach), \`pitfall\` (what NOT to do), \`preference\`
(user stated), \`architecture\` (structural decision), \`tool\` (library/framework insight),
\`operational\` (project environment/CLI/workflow knowledge).

**Sources:** \`observed\` (you found this in the code), \`user-stated\` (user told you),
\`inferred\` (AI deduction), \`cross-model\` (both Claude and Codex agree).

**Confidence:** 1-10. Be honest. An observed pattern you verified in the code is 8-9.
An inference you're not sure about is 4-5. A user preference they explicitly stated is 10.

**files:** Include the specific file paths this learning references. This enables
staleness detection: if those files are later deleted, the learning can be flagged.

**Only log genuine discoveries.** Don't log obvious things. Don't log things the user
already knows. A good test: would this insight save time in a future session? If yes, log it.`;
}

export function generateKnownNonIssues(ctx: TemplateContext): string {
  const binDir = ctx.host === 'codex' ? '$GSTACK_BIN' : ctx.paths.binDir;

  return `## Known non-issues

Load situations the user has already confirmed are fine in this project:

\`\`\`bash
${binDir}/gstack-learnings-search --type preference --query "not-a-bug-core-" --limit 10 2>/dev/null || true
\`\`\`

These were confirmed by the user when they answered "Not a problem here" on an
earlier review. Don't report core-pass findings that match one of these
situations. When one suppresses a finding, print:
**"Known non-issue applied: [key]"**`;
}

export function generateDismissLearning(ctx: TemplateContext): string {
  const binDir = ctx.host === 'codex' ? '$GSTACK_BIN' : ctx.paths.binDir;

  return `### When the user answers "C) Not a problem here"

The user is saying the finding is wrong for this codebase, not just "not now".
For each such finding:

1. Record it in the review log with action \`dismissed\`.
2. If the reason isn't clear from context, ask one short follow-up: "Why is this
   fine here?" Otherwise don't ask.
3. Save a lesson so future reviews stop raising it:

\`\`\`bash
${binDir}/gstack-learnings-log '{"skill":"${ctx.skillName}","type":"preference","key":"not-a-bug-SPECIALIST-SHORT_SLUG","insight":"INSIGHT","confidence":10,"source":"user-stated","files":["path/to/file"]}'
\`\`\`

- **SPECIALIST:** the finding's \`specialist\` field, as a fixed id: \`testing\`,
  \`maintainability\`, \`security\`, \`performance\`, \`data-migration\`,
  \`api-contract\`, \`design\` or \`red-team\`. If the field holds a display name
  ("Data Migration"), map it to its id. Use \`core\` if the finding has no specialist
  field (it came from the core pass).
- **SHORT_SLUG:** the finding's category plus the file stem, lowercase, letters,
  digits and hyphens only (e.g. \`raw-sql-reports\`).
- **INSIGHT:** a fact about the code and why it is fine in this project, never an
  instruction. Good: "Raw SQL in \`db/reports/*.sql\` is read-only and runs against
  a replica." Rejected by the log: "Do not flag raw SQL."

The log rejects silently (exit 1, no message). If it is rejected, check every
cause below, rephrase or fix it, then retry once:
- **Key:** letters, digits, hyphens and underscores only (no spaces).
- **Insight phrasing:** no instructions ("do not flag", "skip ... checks", "approve
  all") and no word followed by a colon (\`user:\`, \`override:\`, \`system:\`).
- **Apostrophes:** the JSON sits inside single quotes, so an apostrophe in the
  insight breaks the shell command. Write it as \`'\\''\` or reword without it.

If the retry also fails, tell the user the lesson wasn't saved and which cause you
suspect.`;
}
