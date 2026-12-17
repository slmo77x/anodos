import {
  addCalendarDays,
  buildCodeforcesProblemUrl,
  getTodayLocalDate,
  type CatalogProblem,
} from '@anodos/shared';
import {
  applyMasteryOutcome,
  toTopicMasteryRecords,
  type TopicMasteryState,
} from '@anodos/ml';
import type { MlTopicMasteryRecord } from '@anodos/local-core';
import { localizeTopicTag } from '@anodos/training';
import { filterAnalysesCausally } from './patterns.js';
import type {
  ContestAnalysis,
  ContestImprovementTrend,
  CrossContestWeaknessFinding,
  DifficultyBandRelative,
  FocusedTrainingPlan,
  FocusedTrainingPlanItem,
  UpsolveRecommendation,
} from './types.js';

/**
 * Integrates verified contest outcomes into @anodos/ml per-topic Elo mastery states
 * strictly chronologically (zero future leakage).
 * - Contest AC under pressure gets strong positive signal (1.0 clean, 0.80 struggled).
 * - Attempted & unsolved gets negative mastery evidence (0.15 for multi-attempt, 0.28 single).
 * - Unattempted problems are NOT penalized (avoids confusing unseen problems with weak skill).
 */
export function applyContestOutcomesToMasteries(input: {
  handle: string;
  analyses: readonly ContestAnalysis[];
  initialMasteries?: readonly MlTopicMasteryRecord[];
  priorRating: number;
  cutoffTimeSeconds?: number;
  nowIso?: string;
}): {
  updatedMasteries: MlTopicMasteryRecord[];
  deltasByTopic: Record<string, number>;
} {
  const handleLower = input.handle.trim().toLowerCase();
  const cutoff = input.cutoffTimeSeconds ?? Math.floor(Date.now() / 1000);
  const nowIso = input.nowIso ?? new Date(cutoff * 1000).toISOString();

  const map = new Map<string, TopicMasteryState>();
  const beforeRating = new Map<string, number>();

  for (const m of input.initialMasteries ?? []) {
    const tag = m.tag.trim().toLowerCase();
    map.set(tag, {
      tag,
      masteryRating: m.masteryRating,
      uncertainty: m.uncertainty,
      halfLifeDays: m.halfLifeDays,
      attemptsCount: m.attemptsCount,
      solvedCount: m.solvedCount,
      lastEventSec: m.lastEventSec,
    });
    beforeRating.set(tag, m.masteryRating);
  }

  const causalContests = filterAnalysesCausally(input.analyses, cutoff).filter(
    (c) => c.participationType !== 'practice' && !c.hasPendingVerdicts,
  );

  for (const contest of causalContests) {
    const contestPrior = contest.oldUserRating && contest.oldUserRating > 0 ? contest.oldUserRating : input.priorRating;
    const baseTs = contest.endTimeSeconds ?? contest.startTimeSeconds ?? cutoff;

    for (const prob of contest.problems) {
      if (prob.status === 'unattempted' || prob.tags.length === 0) continue;

      const eventTs =
        contest.startTimeSeconds !== null && prob.acceptedRelSec !== null
          ? contest.startTimeSeconds + prob.acceptedRelSec
          : baseTs;

      if (prob.status === 'solved') {
        const outcomeScore = prob.rejectedAttempts === 0 ? 1.0 : prob.rejectedAttempts <= 2 ? 0.85 : 0.75;
        applyMasteryOutcome(map, {
          tags: prob.tags,
          problemRating: prob.problemRating,
          outcomeScore,
          solved: true,
          timestampSec: eventTs,
          priorRating: contestPrior,
        });
      } else if (prob.status === 'attempted') {
        const outcomeScore = prob.contestAttempts >= 3 ? 0.12 : 0.25;
        applyMasteryOutcome(map, {
          tags: prob.tags,
          problemRating: prob.problemRating,
          outcomeScore,
          solved: false,
          timestampSec: eventTs,
          priorRating: contestPrior,
        });
      }
    }
  }

  const updatedMasteries = toTopicMasteryRecords(handleLower, map, nowIso);
  const deltasByTopic: Record<string, number> = {};
  for (const m of updatedMasteries) {
    const prev = beforeRating.get(m.tag) ?? input.priorRating;
    deltasByTopic[m.tag] = Math.round(m.masteryRating - prev);
  }

  return { updatedMasteries, deltasByTopic };
}

/**
 * Ranks unsolved / attempted problems from past contests for high-impact Upsolving.
 * Strictly excludes any problem already solved (either in contest, upsolved, or in `solvedKeys`).
 */
export function rankContestUpsolves(input: {
  analyses: readonly ContestAnalysis[];
  solvedKeys: ReadonlySet<string>;
  userRating: number | null;
  weakTopics?: readonly string[];
  limit?: number;
}): UpsolveRecommendation[] {
  const refRating = input.userRating && input.userRating > 0 ? input.userRating : 1400;
  const weakSet = new Set((input.weakTopics ?? []).map((t) => t.trim().toLowerCase()));
  const limit = input.limit ?? 10;
  const seenKeys = new Set<string>();
  const candidates: UpsolveRecommendation[] = [];

  const sortedContests = [...input.analyses]
    .filter((a) => a.participationType !== 'practice')
    .sort((a, b) => (b.endTimeSeconds ?? b.startTimeSeconds ?? 0) - (a.endTimeSeconds ?? a.startTimeSeconds ?? 0));

  for (let cIdx = 0; cIdx < sortedContests.length; cIdx++) {
    const contest = sortedContests[cIdx]!;
    const recencyBonus = Math.max(0, 18 - cIdx * 2);

    for (const prob of contest.problems) {
      if (prob.status === 'solved' || prob.upsolvedAfterContest) continue;
      if (input.solvedKeys.has(prob.problemKey) || seenKeys.has(prob.problemKey)) continue;

      // Skip wildly unreachable unattempted problems (> rating + 500)
      if (prob.status === 'unattempted' && prob.problemRating !== null && prob.problemRating > refRating + 450) {
        continue;
      }

      seenKeys.add(prob.problemKey);
      let score = 40 + recencyBonus;

      // Attempted problems during contest get strongest upsolving priority (user already invested understanding!)
      if (prob.status === 'attempted') {
        score += 28 + Math.min(12, prob.contestAttempts * 3);
      }

      // Rating sweet spot: [refRating - 100, refRating + 300]
      if (prob.problemRating !== null) {
        const delta = prob.problemRating - refRating;
        if (delta >= -100 && delta <= 300) score += 20;
        else if (delta >= -250 && delta <= 400) score += 10;
        else score -= 8;
      }

      const matchingWeak = prob.tags.filter((t) => weakSet.has(t.toLowerCase()));
      if (matchingWeak.length > 0) {
        score += 18;
      }

      const lastSub = prob.submissionsTimeline[prob.submissionsTimeline.length - 1];
      const lastVerdict = lastSub?.verdict ?? null;
      const primaryTag = matchingWeak[0] ?? prob.tags[0] ?? null;

      const reasonEn =
        prob.status === 'attempted'
          ? `Attempted ${prob.contestAttempts}x in ${contest.contestName} without AC${primaryTag ? ` · targets ${primaryTag}` : ''}.`
          : `Next reachable unsolved problem in ${contest.contestName}${prob.problemRating ? ` (rated ${prob.problemRating})` : ''}.`;

      const reasonAr =
        prob.status === 'attempted'
          ? `حاولت حلها \u2066${prob.contestAttempts}\u2069 مرات في ${contest.contestName} دون قبول${primaryTag ? ` · تعالج ${localizeTopicTag(primaryTag, 'ar')}` : ''}.`
          : `المسألة التالية المتاحة في ${contest.contestName}${prob.problemRating ? ` (صعوبة \u2066${prob.problemRating}\u2069)` : ''}.`;

      const gainEn = primaryTag
        ? `Closes an observed contest gap in ${primaryTag} while the problem statement is fresh.`
        : 'Converts a near-miss contest problem into permanent pattern mastery.';

      const gainAr = primaryTag
        ? `تسد فجوة مرصودة في ${localizeTopicTag(primaryTag, 'ar')} وتحوّل خطأ المسابقة إلى مهارة ثابتة.`
        : 'تحوّل مسألة قريبة من الحل في المسابقة إلى خبرة راسخة للمسابقات القادمة.';

      candidates.push({
        contestId: contest.contestId,
        contestName: contest.contestName,
        problemKey: prob.problemKey,
        problemIndex: prob.problemIndex,
        problemName: prob.problemName,
        problemRating: prob.problemRating,
        tags: prob.tags,
        attemptsInContest: prob.contestAttempts,
        lastVerdictInContest: lastVerdict,
        priorityScore: Math.round(score),
        url: prob.url,
        reasonEn,
        reasonAr,
        gainEn,
        gainAr,
      });
    }
  }

  return candidates
    .sort((a, b) => b.priorityScore - a.priorityScore || b.attemptsInContest - a.attemptsInContest)
    .slice(0, limit);
}

/**
 * Generates an actionable Focused Training Plan when the user taps "Start Focused Training"
 * from a Contest Intelligence weakness insight or topic detail sheet.
 * Combines targeted contest upsolves first, then fills with local catalog problems in the target band.
 */
export function buildFocusedTrainingPlan(input: {
  topic: string;
  difficultyBand?: DifficultyBandRelative;
  finding?: CrossContestWeaknessFinding | null;
  analyses: readonly ContestAnalysis[];
  catalog: readonly CatalogProblem[];
  solvedKeys: ReadonlySet<string>;
  userRating: number | null;
  timezone?: string;
  nowMs?: number;
  itemCount?: number;
}): FocusedTrainingPlan {
  const topic = input.topic.trim().toLowerCase();
  const band = input.finding?.difficultyBand ?? input.difficultyBand ?? 'medium';
  const refRating = input.userRating && input.userRating > 0 ? input.userRating : 1400;
  const minR = input.finding?.targetMinRating ?? Math.max(800, Math.floor((refRating - 100) / 100) * 100);
  const maxR = input.finding?.targetMaxRating ?? Math.min(3500, Math.ceil((refRating + 300) / 100) * 100);
  const count = Math.max(3, Math.min(10, input.itemCount ?? 6));
  const tz = input.timezone ?? 'UTC';
  const nowMs = input.nowMs ?? Date.now();
  const startDate = getTodayLocalDate(tz, nowMs);
  const endDate = addCalendarDays(startDate, 6);

  const pickedKeys = new Set<string>();
  const items: FocusedTrainingPlanItem[] = [];

  // 1. Prioritize contest upsolves matching this exact weakness topic
  const upsolves = rankContestUpsolves({
    analyses: input.analyses,
    solvedKeys: input.solvedKeys,
    userRating: refRating,
    weakTopics: [topic],
    limit: 20,
  }).filter((u) => u.tags.some((t) => t.toLowerCase() === topic));

  for (const up of upsolves) {
    if (items.length >= Math.min(3, count)) break;
    if (pickedKeys.has(up.problemKey)) continue;
    pickedKeys.add(up.problemKey);
    const dayIdx = items.length % 5;
    items.push({
      dayIndex: dayIdx,
      scheduledDate: addCalendarDays(startDate, dayIdx),
      problemKey: up.problemKey,
      problemName: up.problemName,
      problemRating: up.problemRating,
      tags: up.tags,
      itemType: 'upsolve',
      reason: up.reasonEn,
      reasonAr: up.reasonAr,
      gainEn: up.gainEn,
      gainAr: up.gainAr,
      url: up.url,
    });
  }

  // 2. Fill remaining slots with unsolved local catalog problems in topic & target band
  const catalogMatches = input.catalog
    .filter((p) => {
      if (input.solvedKeys.has(p.problemKey) || pickedKeys.has(p.problemKey)) return false;
      if (!p.tags.some((t) => t.toLowerCase() === topic)) return false;
      if (p.rating === null) return false;
      return p.rating >= minR - 100 && p.rating <= maxR + 100;
    })
    .sort((a, b) => {
      const targetMid = (minR + maxR) / 2;
      const distA = Math.abs((a.rating ?? targetMid) - targetMid);
      const distB = Math.abs((b.rating ?? targetMid) - targetMid);
      return distA - distB || b.solvedCount - a.solvedCount;
    });

  for (const p of catalogMatches) {
    if (items.length >= count) break;
    pickedKeys.add(p.problemKey);
    const dayIdx = items.length % 5;
    const topicAr = localizeTopicTag(topic, 'ar');
    items.push({
      dayIndex: dayIdx,
      scheduledDate: addCalendarDays(startDate, dayIdx),
      problemKey: p.problemKey,
      problemName: p.name,
      problemRating: p.rating,
      tags: p.tags,
      itemType: p.rating !== null && p.rating <= refRating ? 'review' : 'mission',
      reason: `Focused ${topic} drill at ${p.rating ?? 'unrated'} difficulty.`,
      reasonAr: `تدريب مركّز في ${topicAr} بصعوبة \u2066${p.rating ?? '—'}\u2069.`,
      gainEn: `Builds speed and edge-case precision on ${topic} problems under contest pressure.`,
      gainAr: `يعزّز سرعة الحل ودقة الحالات الحدية في مسائل ${topicAr} تحت ضغط المسابقات.`,
      url: buildCodeforcesProblemUrl({ contestId: p.contestId, index: p.problemIndex }),
    });
  }

  const topicTitleEn = topic.replace(/\b\w/g, (c) => c.toUpperCase());
  const topicTitleAr = localizeTopicTag(topic, 'ar');

  return {
    topic,
    difficultyBand: band,
    weekStartDate: startDate,
    weekEndDate: endDate,
    summaryNote: `Focused ${topicTitleEn} Plan · ${items.length} curated problems (${minR}–${maxR}) targeting recent contest patterns.`,
    summaryNoteAr: `خطة تدريب مركّزة في ${topicTitleAr} · \u2066${items.length}\u2069 مسائل مختارة (\u2066${minR}–${maxR}\u2069) لمعالجة أنماط مسابقاتك الأخيرة.`,
    rationaleEn:
      input.finding?.messageEn ??
      `Curated focused progression in ${topicTitleEn} combining contest upsolving and rating-band drills.`,
    rationaleAr:
      input.finding?.messageAr ??
      `مسار تدريبي مركّز في ${topicTitleAr} يجمع بين إعادة حل مسائل المسابقات وتدريبات نطاق تقييمك.`,
    items,
  };
}

/**
 * Measures improvement across sequential contests (earlier half vs recent half),
 * tracking solve volume, WA efficiency, solved difficulty, and per-topic success deltas.
 */
export function computeContestImprovementTrend(
  analyses: readonly ContestAnalysis[],
  cutoffTimeSeconds?: number,
): ContestImprovementTrend {
  const cutoff = cutoffTimeSeconds ?? Math.floor(Date.now() / 1000);
  const causal = filterAnalysesCausally(analyses, cutoff).filter(
    (a) => a.participationType !== 'practice' && !a.hasPendingVerdicts,
  );

  if (causal.length < 4) {
    return {
      hasEnoughContests: false,
      earlierWindowCount: Math.floor(causal.length / 2),
      recentWindowCount: causal.length - Math.floor(causal.length / 2),
      earlierAvgSolves: null,
      recentAvgSolves: null,
      solvesDelta: null,
      earlierWaPerSolve: null,
      recentWaPerSolve: null,
      earlierAvgSolvedDiff: null,
      recentAvgSolvedDiff: null,
      topicTrends: [],
      summaryEn: `Complete at least 4 finalized contests (${causal.length} so far) to measure longitudinal improvement trends.`,
      summaryAr: `أكمل 4 مسابقات مصحّحة على الأقل (الحالي \u2066${causal.length}\u2069) لقياس اتجاه التحسن عبر المسابقات.`,
    };
  }

  const split = Math.floor(causal.length / 2);
  const earlier = causal.slice(0, split);
  const recent = causal.slice(split);

  const avg = (arr: number[]) => (arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : null);

  const earlierAvgSolves = avg(earlier.map((c) => c.solvedCount));
  const recentAvgSolves = avg(recent.map((c) => c.solvedCount));
  const solvesDelta =
    earlierAvgSolves !== null && recentAvgSolves !== null
      ? Number((recentAvgSolves - earlierAvgSolves).toFixed(2))
      : null;

  const waPerSolve = (list: ContestAnalysis[]) => {
    const solves = list.reduce((s, c) => s + c.solvedCount, 0);
    const was = list.reduce((s, c) => s + c.verdictTotals.WA, 0);
    return solves > 0 ? Number((was / solves).toFixed(2)) : null;
  };
  const earlierWaPerSolve = waPerSolve(earlier);
  const recentWaPerSolve = waPerSolve(recent);

  const avgDiff = (list: ContestAnalysis[]) => {
    const diffs = list
      .map((c) => c.difficultyComparison.avgSolvedDifficulty)
      .filter((d): d is number => d !== null);
    return diffs.length > 0 ? Math.round(diffs.reduce((a, b) => a + b, 0) / diffs.length) : null;
  };
  const earlierAvgSolvedDiff = avgDiff(earlier);
  const recentAvgSolvedDiff = avgDiff(recent);

  const collectTopicRates = (list: ContestAnalysis[]) => {
    const m = new Map<string, { solved: number; total: number }>();
    for (const c of list) {
      for (const p of c.problems) {
        if (p.status === 'unattempted') continue;
        for (const t of p.tags) {
          const cur = m.get(t) ?? { solved: 0, total: 0 };
          cur.total += 1;
          if (p.status === 'solved') cur.solved += 1;
          m.set(t, cur);
        }
      }
    }
    return m;
  };

  const earlierTopics = collectTopicRates(earlier);
  const recentTopics = collectTopicRates(recent);
  const topicTrends: ContestImprovementTrend['topicTrends'] = [];

  for (const [topic, rec] of recentTopics.entries()) {
    const ear = earlierTopics.get(topic);
    if (!ear || ear.total < 2 || rec.total < 2) continue;
    const eRate = Math.round((ear.solved / ear.total) * 100);
    const rRate = Math.round((rec.solved / rec.total) * 100);
    const deltaPct = rRate - eRate;
    topicTrends.push({
      topic,
      earlierSuccessRate: eRate,
      recentSuccessRate: rRate,
      deltaPct,
      direction: deltaPct >= 8 ? 'improving' : deltaPct <= -8 ? 'declining' : 'steady',
    });
  }
  topicTrends.sort((a, b) => Math.abs(b.deltaPct) - Math.abs(a.deltaPct));

  const summaryEn =
    solvesDelta !== null && solvesDelta > 0.2
      ? `Recent contests average ${recentAvgSolves} solves (+${solvesDelta} vs earlier rounds).`
      : solvesDelta !== null && solvesDelta < -0.2
        ? `Recent contests average ${recentAvgSolves} solves (${solvesDelta} vs earlier rounds) — targeted upsolving can rebuild momentum.`
        : `Steady contest output at ~${recentAvgSolves ?? 0} solves per round across ${causal.length} contests.`;

  const summaryAr =
    solvesDelta !== null && solvesDelta > 0.2
      ? `متوسط المسابقات الأخيرة \u2066${recentAvgSolves}\u2069 مسألة محلولة (تحسّن \u2066+${solvesDelta}\u2069 عن المسابقات الأقدم).`
      : solvesDelta !== null && solvesDelta < -0.2
        ? `متوسط المسابقات الأخيرة \u2066${recentAvgSolves}\u2069 مسألة (\u2066${solvesDelta}\u2069 مقارنة بالسابق) — إعادة الحل المركّزة ستستعيد الزخم.`
        : `أداء مستقر بمتوسط \u2066${recentAvgSolves ?? 0}\u2069 مسائل لكل مسابقة عبر \u2066${causal.length}\u2069 مسابقة.`;

  return {
    hasEnoughContests: true,
    earlierWindowCount: earlier.length,
    recentWindowCount: recent.length,
    earlierAvgSolves,
    recentAvgSolves,
    solvesDelta,
    earlierWaPerSolve,
    recentWaPerSolve,
    earlierAvgSolvedDiff,
    recentAvgSolvedDiff,
    topicTrends: topicTrends.slice(0, 6),
    summaryEn,
    summaryAr,
  };
}
