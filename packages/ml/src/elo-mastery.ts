import type { CfSubmissionRecord } from '@anodos/shared';
import type { MlFeedbackEventRecord, MlTopicMasteryRecord } from '@anodos/local-core';
import type { TopicMasteryState } from './types.js';

const DEFAULT_PRIOR_UNCERTAINTY = 180;
const MIN_UNCERTAINTY = 32;
const DEFAULT_HALF_LIFE_DAYS = 10;
const MIN_HALF_LIFE_DAYS = 4;
const MAX_HALF_LIFE_DAYS = 90;

export function normalizeTag(raw: string): string {
  return raw.trim().toLowerCase();
}

export function expectedEloProbability(masteryRating: number, problemRating: number): number {
  const exponent = (problemRating - masteryRating) / 400;
  return 1 / (1 + Math.pow(10, Math.max(-6, Math.min(6, exponent))));
}

/**
 * Spaced-repetition forgetting probability D(t, now) in [0, 1].
 * 0 = practiced just now; approaches 1 as elapsed days exceed topic half-life H_t.
 */
export function computeTagDecay(
  mastery: Pick<TopicMasteryState, 'halfLifeDays' | 'lastEventSec'>,
  nowSec: number,
): number {
  if (mastery.lastEventSec <= 0 || nowSec <= mastery.lastEventSec) return 0;
  const elapsedDays = Math.max(0, (nowSec - mastery.lastEventSec) / 86_400);
  const halfLife = Math.max(MIN_HALF_LIFE_DAYS, mastery.halfLifeDays);
  const retention = Math.pow(2, -elapsedDays / halfLife);
  return Math.max(0, Math.min(1, 1 - retention));
}

/**
 * Shannon entropy (in bits) across solved problem tags.
 * Measures topic diversity so profiles with 30 solves of a single tag do not trigger premature ML-2.
 */
export function computeTopicEntropy(tagCounts: Map<string, number>): number {
  let total = 0;
  for (const c of tagCounts.values()) {
    if (c > 0) total += c;
  }
  if (total <= 0) return 0;
  let entropy = 0;
  for (const c of tagCounts.values()) {
    if (c <= 0) continue;
    const p = c / total;
    entropy -= p * Math.log2(p);
  }
  return Number(entropy.toFixed(4));
}

export function createInitialTopicMastery(tag: string, priorRating: number): TopicMasteryState {
  return {
    tag: normalizeTag(tag),
    masteryRating: priorRating,
    uncertainty: DEFAULT_PRIOR_UNCERTAINTY,
    halfLifeDays: DEFAULT_HALF_LIFE_DAYS,
    attemptsCount: 0,
    solvedCount: 0,
    lastEventSec: 0,
  };
}

/**
 * Single sequential Elo + Half-Life update for one problem outcome on all its tags.
 */
export function applyMasteryOutcome(
  masteries: Map<string, TopicMasteryState>,
  input: {
    tags: string[];
    problemRating: number | null;
    outcomeScore: number; // 1.0 clean solve, 0.78 struggled solve, 0.15 failed/too_hard, 1.05 too_easy
    solved: boolean;
    timestampSec: number;
    priorRating: number;
  },
): void {
  const effectiveRating = input.problemRating ?? input.priorRating;
  const uniqueTags = Array.from(new Set(input.tags.map(normalizeTag).filter(Boolean)));
  if (uniqueTags.length === 0) return;

  for (const tag of uniqueTags) {
    const current = masteries.get(tag) ?? createInitialTopicMastery(tag, input.priorRating);
    const expected = expectedEloProbability(current.masteryRating, effectiveRating);
    const kFactor = Math.max(14, Math.min(48, 16 + 0.14 * current.uncertainty));
    const clampedScore = Math.max(0, Math.min(1, input.outcomeScore));
    const nextRating = Math.max(
      600,
      Math.min(3500, current.masteryRating + kFactor * (clampedScore - expected)),
    );
    const nextUncertainty = Math.max(MIN_UNCERTAINTY, current.uncertainty * 0.92);

    let nextHalfLife = current.halfLifeDays;
    if (input.solved && input.outcomeScore >= 0.9) {
      nextHalfLife = Math.min(MAX_HALF_LIFE_DAYS, current.halfLifeDays * 1.35);
    } else if (input.solved) {
      nextHalfLife = Math.min(MAX_HALF_LIFE_DAYS, current.halfLifeDays * 1.12);
    } else {
      nextHalfLife = Math.max(MIN_HALF_LIFE_DAYS, current.halfLifeDays * 0.78);
    }

    masteries.set(tag, {
      tag,
      masteryRating: Math.round(nextRating),
      uncertainty: Number(nextUncertainty.toFixed(2)),
      halfLifeDays: Number(nextHalfLife.toFixed(2)),
      attemptsCount: current.attemptsCount + 1,
      solvedCount: current.solvedCount + (input.solved ? 1 : 0),
      lastEventSec: Math.max(current.lastEventSec, input.timestampSec),
    });
  }
}

export interface MasteryTimelineEvent {
  problemKey: string;
  problemRating: number | null;
  tags: string[];
  outcomeScore: number;
  solved: boolean;
  timestampSec: number;
}

/**
 * Strictly chronological (zero-future-leakage) per-topic Elo mastery computation.
 * Only processes submissions and explicit feedback events with `timestampSec < cutoffSec`.
 */
export function computeChronologicalMastery(input: {
  submissions: CfSubmissionRecord[];
  feedbackEvents: MlFeedbackEventRecord[];
  priorRating: number;
  cutoffSec?: number;
}): Map<string, TopicMasteryState> {
  const cutoff = input.cutoffSec ?? Number.POSITIVE_INFINITY;
  const masteries = new Map<string, TopicMasteryState>();

  // Filter strictly before cutoff and sort ascending by timestamp
  const validSubs = input.submissions
    .filter((s) => s.creationTimeSeconds < cutoff)
    .sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds || a.cfSubmissionId - b.cfSubmissionId);

  // Track problem-level attempt counts sequentially without looking into the future
  const failedBeforeSolve = new Map<string, number>();
  const alreadySolved = new Set<string>();
  const failedUpdated = new Set<string>();

  const timeline: MasteryTimelineEvent[] = [];

  for (const sub of validSubs) {
    if (alreadySolved.has(sub.problemKey)) continue;
    if (sub.verdict === 'OK') {
      const priorFails = failedBeforeSolve.get(sub.problemKey) ?? 0;
      const outcomeScore = priorFails <= 1 ? 1.0 : priorFails <= 3 ? 0.82 : 0.72;
      alreadySolved.add(sub.problemKey);
      timeline.push({
        problemKey: sub.problemKey,
        problemRating: sub.problemRating,
        tags: sub.tags,
        outcomeScore,
        solved: true,
        timestampSec: sub.creationTimeSeconds,
      });
    } else if (sub.verdict && sub.verdict !== 'TESTING' && sub.verdict !== 'COMPILATION_ERROR') {
      const nextFails = (failedBeforeSolve.get(sub.problemKey) ?? 0) + 1;
      failedBeforeSolve.set(sub.problemKey, nextFails);
      // After 2 failed attempts without AC yet, log a failure pressure update once per problem
      if (nextFails === 2 && !failedUpdated.has(sub.problemKey)) {
        failedUpdated.add(sub.problemKey);
        timeline.push({
          problemKey: sub.problemKey,
          problemRating: sub.problemRating,
          tags: sub.tags,
          outcomeScore: 0.15,
          solved: false,
          timestampSec: sub.creationTimeSeconds,
        });
      }
    }
  }

  for (const fb of input.feedbackEvents) {
    if (fb.createdAtSec >= cutoff) continue;
    if (fb.eventType === 'too_hard') {
      timeline.push({
        problemKey: fb.problemKey,
        problemRating: fb.problemRating,
        tags: fb.tags,
        outcomeScore: 0.1,
        solved: false,
        timestampSec: fb.createdAtSec,
      });
    } else if (fb.eventType === 'too_easy') {
      timeline.push({
        problemKey: fb.problemKey,
        problemRating: fb.problemRating !== null ? fb.problemRating + 150 : null,
        tags: fb.tags,
        outcomeScore: 1.0,
        solved: true,
        timestampSec: fb.createdAtSec,
      });
    } else if (fb.eventType === 'solved_clean') {
      timeline.push({
        problemKey: fb.problemKey,
        problemRating: fb.problemRating,
        tags: fb.tags,
        outcomeScore: 1.0,
        solved: true,
        timestampSec: fb.createdAtSec,
      });
    } else if (fb.eventType === 'solved_struggled') {
      timeline.push({
        problemKey: fb.problemKey,
        problemRating: fb.problemRating,
        tags: fb.tags,
        outcomeScore: 0.78,
        solved: true,
        timestampSec: fb.createdAtSec,
      });
    }
  }

  timeline.sort((a, b) => a.timestampSec - b.timestampSec);

  for (const ev of timeline) {
    applyMasteryOutcome(masteries, {
      tags: ev.tags,
      problemRating: ev.problemRating,
      outcomeScore: ev.outcomeScore,
      solved: ev.solved,
      timestampSec: ev.timestampSec,
      priorRating: input.priorRating,
    });
  }

  return masteries;
}

export function toTopicMasteryRecords(
  handleLower: string,
  masteries: Map<string, TopicMasteryState>,
  updatedAt: string,
): MlTopicMasteryRecord[] {
  return [...masteries.values()]
    .sort((a, b) => a.tag.localeCompare(b.tag))
    .map((m) => ({
      handleLower,
      tag: m.tag,
      masteryRating: m.masteryRating,
      uncertainty: m.uncertainty,
      halfLifeDays: m.halfLifeDays,
      attemptsCount: m.attemptsCount,
      solvedCount: m.solvedCount,
      lastEventSec: m.lastEventSec,
      updatedAt,
    }));
}
