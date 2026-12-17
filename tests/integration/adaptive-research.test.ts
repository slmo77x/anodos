import { describe, expect, it } from 'vitest';
import { rankAdaptive, suggestAdaptivePath } from '../support/adaptive-coach.js';
import {
  evaluateAdaptiveReplay, exercisePath, rankMetrics, replayInput,
} from '../support/research-recommendations.js';

const weak = { name: 'weak_topic', rating: 1550, attempts: 150, shift: 0 };

describe('Synthetic adaptive-coach research', () => {
  it('reproduces the old zero with relevant candidates and isolates the band and history effects', () => {
    for (const seed of [11, 29, 73]) {
      const legacy = evaluateAdaptiveReplay(seed, 'weak_topic', false, false);
      const wide = evaluateAdaptiveReplay(seed, 'weak_topic', false, true);
      const balanced = evaluateAdaptiveReplay(seed, 'weak_topic', true, false);
      expect(legacy.audit.relevantInPool).toBeGreaterThan(0);
      expect(legacy.rules.sampled.ndcg).toBe(0);
      expect(legacy.production.sampled.ndcg).toBe(0);
      expect(legacy.rules.expected.ndcg).toBeGreaterThan(0);
      expect(legacy.audit.historyDpRatings).toHaveLength(1);
      expect(balanced.audit.historyDpRatings).toHaveLength(8);
      expect(wide.audit.relevant).toEqual(legacy.audit.relevant);
      expect(wide.audit.dpMastery).toEqual(legacy.audit.dpMastery);
      expect(wide.audit.expectedInPool).toBeGreaterThan(legacy.audit.expectedInPool);
    }
  });

  it('treats no relevant item as undefined, discounts rank and never rewards duplicates', () => {
    expect(rankMetrics(['x'], new Map()).ndcg).toBeNull();
    const gains = new Map([['x', 1], ['y', .5]]);
    expect(rankMetrics(['x', 'y'], gains).ndcg).toBe(1);
    expect(rankMetrics(['x', 'x'], gains).ndcg).toBeLessThan(1);
    expect(rankMetrics(['x', 'x', 'y'], gains).ndcg).toBeLessThan(1);
    expect(rankMetrics(['q', 'y'], gains).ndcg).toBeLessThan(rankMetrics(['y'], gains).ndcg!);
  });

  it('leaves weaknesses unclaimed without evidence and reports an explicit contest preference', () => {
    const { input } = replayInput(11, { name: 'new', rating: 1000, attempts: 0, shift: 0 }, true, false);
    const beginner = rankAdaptive({ ...input, contestTopics: ['graphs'] });
    expect(beginner.length).toBeGreaterThan(0);
    expect(beginner.every((row) => row.evidence.weakGap === null && row.evidence.repeated === null)).toBe(true);
    expect(beginner.some((row) => row.targetTag === 'graphs' && row.components.contest > 0)).toBe(true);
    expect(suggestAdaptivePath(input)).toBeNull();
  });

  it('ignores future submissions, excludes solved questions, and does not rank catalog duplicates twice', () => {
    const { input } = replayInput(29, weak, true, false);
    const first = rankAdaptive(input)[0]!;
    const candidate = input.catalog.find((row) => row.problemKey === first.problemKey)!;
    const solved = {
      ...candidate, creationTimeSeconds: input.nowSec, cfSubmissionId: 91900, verdict: 'OK',
      problemName: candidate.name, problemRating: candidate.rating, participantType: 'PRACTICE',
      programmingLanguage: 'Synthetic',
    };
    const dup = { ...input, catalog: [candidate, ...input.catalog], submissions: [...input.submissions, solved] };
    expect(rankAdaptive(dup).map((row) => row.problemKey)).toEqual(rankAdaptive(input).map((row) => row.problemKey));
    solved.creationTimeSeconds -= 1;
    expect(rankAdaptive(dup).map((row) => row.problemKey)).not.toContain(candidate.problemKey);
  });

  it('moves the DP path up after two unique solves and down after two unresolved items', () => {
    const [first, solved, retried] = exercisePath();
    expect([first?.checkpoint.stage, solved?.checkpoint.stage, retried?.checkpoint.stage]).toEqual([0, 1, 0]);
    expect(solved?.evidence.successes).toBe(2);
    expect(retried?.evidence.struggles).toBe(2);
    expect(first?.ladder.every((rung, i, list) => i === 0 || rung.min > list[i - 1]!.max)).toBe(true);
    for (const key of first?.checkpoint.assigned.slice(0, 2) ?? []) {
      expect(retried?.checkpoint.assigned).not.toContain(key);
    }
  });
});
