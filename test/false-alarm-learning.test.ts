/**
 * False-alarm learning — "C) Not a problem here" in /review and /ship saves a
 * user-confirmed lesson that the specialist which raised the finding (or the
 * core pass) reads on every later review in the project.
 *
 * Spec: docs/superpowers/specs/2026-12-24-review-false-alarm-learning-design.md
 */
import { describe, test, expect } from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';
import type { TemplateContext } from '../scripts/resolvers/types';
import { HOST_PATHS } from '../scripts/resolvers/types';
import { generateKnownNonIssues, generateDismissLearning, generateLearningsSearch } from '../scripts/resolvers/learnings';
import { generateReviewArmy } from '../scripts/resolvers/review-army';
import { generateCrossReviewDedup } from '../scripts/resolvers/review';

function makeCtx(host: 'claude' | 'codex'): TemplateContext {
  return {
    skillName: 'review',
    tmplPath: 'review/SKILL.md.tmpl',
    host,
    paths: HOST_PATHS[host],
    preambleTier: 4,
  };
}

const ctx = makeCtx('claude');
const codexCtx = makeCtx('codex');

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

describe('specialist dispatch', () => {
  test('specialist dispatch loads per-specialist known non-issues', () => {
    const out = generateReviewArmy(ctx);
    expect(out).toContain('gstack-learnings-search --type preference --query "not-a-bug-{specialist}-" --limit 10');
    expect(out).toContain('Known non-issues in this project (confirmed by the user)');
    expect(out).toContain("Known non-issues: {non-issues or 'none'}");
  });
});

describe('cross-review dedup', () => {
  test('cross-review dedup suppresses skipped and dismissed, re-raises on change', () => {
    const out = generateCrossReviewDedup(ctx);
    expect(out).toContain('`action: "skipped"` or `action: "dismissed"`');
    expect(out).toContain('previously skipped or dismissed by user');
    expect(out).toMatch(/NOT in the changed-files set/);
    expect(out).toContain('never `fixed` or `auto-fixed`');
  });
});

const ROOT = path.resolve(import.meta.dir, '..');

describe('generated review and ship skills', () => {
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
});

describe('review fixes', () => {
  test('general learnings load excludes not-a-bug lessons (claude and codex)', () => {
    expect(generateLearningsSearch(ctx)).toContain('--exclude-key-prefix not-a-bug-');
    expect(generateLearningsSearch(codexCtx)).toContain('--exclude-key-prefix not-a-bug-');
  });

  test('specialists emit a fixed specialist id; design maps to design', () => {
    const out = generateReviewArmy(ctx);
    expect(out).toContain('Set `specialist` to your id exactly: {specialist}');
    expect(out).toContain('`design` for the design checklist');
  });

  test('red team loads its own known non-issues', () => {
    const out = generateReviewArmy(ctx);
    expect(out).toContain('--query "not-a-bug-red-team-" --limit 10');
    const red = out.slice(out.indexOf('### Red Team dispatch'));
    expect(red).toContain('Known non-issues');
  });

  test('DISMISS_LEARNING lists the silent rejection causes', () => {
    const out = generateDismissLearning(ctx);
    expect(out).toContain('rejects silently');
    expect(out).toMatch(/key.*letters, digits, hyphens/is);
    expect(out).toMatch(/word followed by a colon/i);
    expect(out).toContain("'\\''");
    expect(out).toContain('`red-team`');
  });
});
