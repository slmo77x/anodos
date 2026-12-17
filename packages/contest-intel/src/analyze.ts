import {
  buildCodeforcesProblemUrl,
  normalizeHandle,
  type CfRatingChangeRecord,
} from '@anodos/shared';
import { localizeTopicTag } from '@anodos/training';
import {
  computeContestInputFingerprint,
  resolveContestAnalysisPhase,
} from './phase.js';
import type {
  ContestAnalysis,
  ContestAnalysisState,
  ContestDifficultyComparison,
  ContestErrorSignal,
  ContestMetaRecord,
  ContestParticipationType,
  ContestProblemMeta,
  ContestProblemOutcome,
  ContestSubmissionEvent,
  ContestTimelinePoint,
  ContestTopicPerformance,
  DifficultyBandRelative,
  RankReliability,
  VerdictHistogram,
} from './types.js';

const TELEMETRY_DISCLAIMER_EN =
  'Inferred strictly from Codeforces submission verdicts and timing — not from source code inspection.';
const TELEMETRY_DISCLAIMER_AR =
  'مستنتج من أحكام وتوقيتات الإرسالات على Codeforces فقط، دون فحص الشيفرة المصدرية.';

export function emptyVerdictHistogram(): VerdictHistogram {
  return { OK: 0, WA: 0, TLE: 0, MLE: 0, RE: 0, CE: 0, TESTING: 0, OTHER: 0 };
}

export function bucketVerdict(verdict: string | null | undefined): keyof VerdictHistogram {
  const v = (verdict ?? '').toUpperCase();
  if (v === 'OK') return 'OK';
  if (v === 'WRONG_ANSWER') return 'WA';
  if (v === 'TIME_LIMIT_EXCEEDED') return 'TLE';
  if (v === 'MEMORY_LIMIT_EXCEEDED') return 'MLE';
  if (v === 'RUNTIME_ERROR') return 'RE';
  if (v === 'COMPILATION_ERROR') return 'CE';
  if (!v || v === 'TESTING' || v === 'WAITING') return 'TESTING';
  return 'OTHER';
}

export function classifyRelativeDifficultyBand(
  problemRating: number | null,
  preContestUserRating: number | null,
): DifficultyBandRelative {
  if (typeof problemRating !== 'number') return 'unrated';
  const ref = preContestUserRating && preContestUserRating > 0 ? preContestUserRating : 1400;
  const diff = problemRating - ref;
  if (diff <= -200) return 'easy';
  if (diff <= 250) return 'medium';
  return 'hard';
}

export function expectedSolveProbability(
  preContestUserRating: number | null,
  problemRating: number | null,
): number | null {
  if (typeof problemRating !== 'number' || typeof preContestUserRating !== 'number' || preContestUserRating <= 0) {
    return null;
  }
  const exp = (problemRating - preContestUserRating) / 400;
  const clamped = Math.max(-6, Math.min(6, exp));
  return Number((1 / (1 + Math.pow(10, clamped))).toFixed(4));
}

export interface AnalyzeContestInput {
  handle: string;
  contest: ContestMetaRecord;
  /** Problems from standings or catalog/submissions for this contest */
  problems: ContestProblemMeta[];
  /** All user submissions for this contestId (may include CONTESTANT, VIRTUAL, PRACTICE, OUT_OF_COMPETITION) */
  submissions: ContestSubmissionEvent[];
  /** Rating change row if this was an official rated contest */
  ratingChange?: CfRatingChangeRecord | null;
  /** User's rating immediately BEFORE this contest (used when unrated or virtual) */
  preContestUserRatingFallback?: number | null;
  /** Rank from contest.standings if available */
  standingsRank?: number | null;
  standingsAvailable: boolean;
  /** Explicit participation override when analyzing a specific virtual/official run */
  participationTypeOverride?: ContestParticipationType;
  previous?: {
    analysisState: ContestAnalysisState;
    analysisVersion: number;
    inputFingerprint: string;
  } | null;
  nowSec?: number;
}

export function determineParticipationType(
  submissions: ContestSubmissionEvent[],
  ratingChange?: CfRatingChangeRecord | null,
  override?: ContestParticipationType,
): ContestParticipationType {
  if (override) return override;
  if (ratingChange) return 'official';
  const types = new Set(submissions.map((s) => (s.participantType || 'PRACTICE').toUpperCase()));
  if (types.has('CONTESTANT')) return 'official';
  if (types.has('OUT_OF_COMPETITION')) return 'out_of_competition';
  if (types.has('VIRTUAL')) return 'virtual';
  return 'practice';
}

function isSubmissionInContestParticipation(
  sub: ContestSubmissionEvent,
  participationType: ContestParticipationType,
  contest: ContestMetaRecord,
): boolean {
  const pType = (sub.participantType || 'PRACTICE').toUpperCase();
  if (participationType === 'official') {
    if (pType !== 'CONTESTANT') return false;
    // If relativeTimeSeconds is known and exceeds contest duration by >5 min, guard against post-contest anomalies
    if (sub.relativeTimeSeconds !== null && contest.durationSeconds > 0 && sub.relativeTimeSeconds > contest.durationSeconds + 300) {
      return false;
    }
    return true;
  }
  if (participationType === 'out_of_competition') {
    return pType === 'OUT_OF_COMPETITION';
  }
  if (participationType === 'virtual') {
    if (pType !== 'VIRTUAL') return false;
    if (sub.relativeTimeSeconds !== null && contest.durationSeconds > 0 && sub.relativeTimeSeconds > contest.durationSeconds + 300) {
      return false;
    }
    return true;
  }
  return pType === 'PRACTICE';
}

export function analyzeContestPerformance(input: AnalyzeContestInput): ContestAnalysis {
  const handleLower = normalizeHandle(input.handle);
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const contest = input.contest;
  const ratingChange = input.ratingChange ?? null;
  const participationType = determineParticipationType(
    input.submissions,
    ratingChange,
    input.participationTypeOverride,
  );
  const rated = Boolean(ratingChange && participationType === 'official');

  // Pre-contest user rating: NEVER confuse with post-contest newRating or problem difficulty rating
  const oldUserRating =
    rated && ratingChange
      ? ratingChange.oldRating > 0
        ? ratingChange.oldRating
        : input.preContestUserRatingFallback ?? 1400
      : input.preContestUserRatingFallback ?? null;
  const newUserRating = rated && ratingChange ? ratingChange.newRating : null;
  const userRatingDelta =
    rated && ratingChange
      ? ratingChange.newRating - ratingChange.oldRating
      : null;

  // Rank & reliability
  let rank: number | null = null;
  let rankReliability: RankReliability = 'unavailable';
  if (rated && ratingChange && ratingChange.rank > 0) {
    rank = ratingChange.rank;
    rankReliability = 'official';
  } else if (input.standingsAvailable && typeof input.standingsRank === 'number' && input.standingsRank > 0) {
    rank = input.standingsRank;
    rankReliability = 'standings';
  }

  // Merge problem list from standings + any problems seen in submissions (keeping newest non-null rating & tags)
  const problemMetaMap = new Map<string, ContestProblemMeta>();
  for (const p of input.problems) {
    const idx = p.problemIndex.trim().toUpperCase();
    problemMetaMap.set(idx, {
      contestId: contest.contestId,
      problemIndex: idx,
      problemKey: `${contest.contestId}-${idx}`,
      name: p.name,
      problemRating: typeof p.problemRating === 'number' ? p.problemRating : null,
      tags: Array.isArray(p.tags) ? [...new Set(p.tags.map((t) => t.trim().toLowerCase()).filter(Boolean))] : [],
      points: typeof p.points === 'number' ? p.points : null,
    });
  }
  for (const sub of input.submissions) {
    const idx = sub.problemIndex.trim().toUpperCase();
    const existing = problemMetaMap.get(idx);
    const cleanTags = sub.tags.map((t) => t.trim().toLowerCase()).filter(Boolean);
    if (!existing) {
      problemMetaMap.set(idx, {
        contestId: contest.contestId,
        problemIndex: idx,
        problemKey: sub.problemKey,
        name: sub.problemName,
        problemRating: sub.problemRating,
        tags: [...new Set(cleanTags)],
        points: null,
      });
    } else {
      if (existing.problemRating === null && sub.problemRating !== null) {
        existing.problemRating = sub.problemRating;
      }
      if (existing.tags.length === 0 && cleanTags.length > 0) {
        existing.tags = [...new Set(cleanTags)];
      }
    }
  }
  const mergedProblems = [...problemMetaMap.values()].sort((a, b) =>
    a.problemIndex.localeCompare(b.problemIndex, undefined, { numeric: true }),
  );

  // Separate contest submissions from post-contest PRACTICE (upsolving) submissions strictly
  const sortedSubs = [...input.submissions].sort(
    (a, b) => a.creationTimeSeconds - b.creationTimeSeconds || a.cfSubmissionId - b.cfSubmissionId,
  );
  const contestSubs: ContestSubmissionEvent[] = [];
  const practiceSubs: ContestSubmissionEvent[] = [];

  for (const sub of sortedSubs) {
    if (isSubmissionInContestParticipation(sub, participationType, contest)) {
      contestSubs.push(sub);
    } else if ((sub.participantType || 'PRACTICE').toUpperCase() === 'PRACTICE') {
      practiceSubs.push(sub);
    }
  }

  // Group submissions by problemIndex
  const contestSubsByIdx = new Map<string, ContestSubmissionEvent[]>();
  for (const sub of contestSubs) {
    const idx = sub.problemIndex.trim().toUpperCase();
    const list = contestSubsByIdx.get(idx) ?? [];
    list.push(sub);
    contestSubsByIdx.set(idx, list);
  }
  const practiceSubsByIdx = new Map<string, ContestSubmissionEvent[]>();
  for (const sub of practiceSubs) {
    const idx = sub.problemIndex.trim().toUpperCase();
    const list = practiceSubsByIdx.get(idx) ?? [];
    list.push(sub);
    practiceSubsByIdx.set(idx, list);
  }

  const endTimeSeconds =
    contest.startTimeSeconds !== null
      ? contest.startTimeSeconds + Math.max(0, contest.durationSeconds)
      : ratingChange?.ratingUpdateTimeSeconds ?? null;

  const inputFingerprint = computeContestInputFingerprint({
    contestId: contest.contestId,
    phase: contest.phase,
    participationType,
    rank,
    oldUserRating,
    newUserRating,
    standingsAvailable: input.standingsAvailable,
    problems: mergedProblems,
    submissions: sortedSubs,
  });

  const phaseRes = resolveContestAnalysisPhase({
    phase: contest.phase,
    endTimeSeconds,
    nowSec,
    standingsAvailable: input.standingsAvailable,
    problems: mergedProblems,
    submissions: contestSubs,
    previous: input.previous,
    nextFingerprint: inputFingerprint,
  });

  // Build per-problem outcomes
  const verdictTotals = emptyVerdictHistogram();
  const outcomes: ContestProblemOutcome[] = [];
  let solvedCount = 0;
  let attemptedUnsolvedCount = 0;
  let unattemptedCount = 0;
  let upsolvedAfterCount = 0;

  for (const prob of mergedProblems) {
    const cSubs = contestSubsByIdx.get(prob.problemIndex) ?? [];
    const pSubs = practiceSubsByIdx.get(prob.problemIndex) ?? [];
    const hist = emptyVerdictHistogram();

    let solvedInContest = false;
    let rejectedBeforeAc = 0;
    let firstSubmitRelSec: number | null = null;
    let acceptedRelSec: number | null = null;

    for (const s of cSubs) {
      const b = bucketVerdict(s.verdict);
      hist[b] += 1;
      verdictTotals[b] += 1;

      const rel =
        s.relativeTimeSeconds !== null
          ? s.relativeTimeSeconds
          : contest.startTimeSeconds !== null && s.creationTimeSeconds >= contest.startTimeSeconds
            ? s.creationTimeSeconds - contest.startTimeSeconds
            : null;

      if (firstSubmitRelSec === null && rel !== null) firstSubmitRelSec = rel;
      if (b === 'OK' && !solvedInContest) {
        solvedInContest = true;
        acceptedRelSec = rel;
      } else if (!solvedInContest && b !== 'TESTING') {
        rejectedBeforeAc += 1;
      }
    }

    const status = solvedInContest
      ? 'solved'
      : cSubs.length > 0
        ? 'attempted'
        : 'unattempted';

    if (status === 'solved') solvedCount += 1;
    else if (status === 'attempted') attemptedUnsolvedCount += 1;
    else unattemptedCount += 1;

    // Upsolving: solved in PRACTICE mode after contest (strictly when NOT solved during contest!)
    let upsolvedAfterContest = false;
    let upsolvedAtSec: number | null = null;
    if (!solvedInContest && participationType !== 'practice') {
      const firstPracticeAc = pSubs.find((s) => bucketVerdict(s.verdict) === 'OK');
      if (firstPracticeAc) {
        upsolvedAfterContest = true;
        upsolvedAtSec = firstPracticeAc.creationTimeSeconds;
        upsolvedAfterCount += 1;
      }
    }

    const expectedProb = expectedSolveProbability(oldUserRating, prob.problemRating);
    const relativeBand = classifyRelativeDifficultyBand(prob.problemRating, oldUserRating);

    outcomes.push({
      problemIndex: prob.problemIndex,
      problemKey: prob.problemKey,
      problemName: prob.name,
      problemRating: prob.problemRating,
      tags: prob.tags,
      status,
      contestAttempts: cSubs.length,
      rejectedAttempts: solvedInContest ? rejectedBeforeAc : cSubs.filter((s) => bucketVerdict(s.verdict) !== 'TESTING').length,
      verdicts: hist,
      firstSubmitRelSec,
      acceptedRelSec,
      expectedSolveProb: expectedProb,
      relativeBand,
      upsolvedAfterContest,
      upsolvedAtSec,
      practiceAttemptsAfter: pSubs.length,
      url: buildCodeforcesProblemUrl({ contestId: contest.contestId, index: prob.problemIndex }),
      submissionsTimeline: cSubs.map((s) => ({
        cfSubmissionId: s.cfSubmissionId,
        verdict: s.verdict,
        relativeTimeSeconds: s.relativeTimeSeconds,
        creationTimeSeconds: s.creationTimeSeconds,
        passedTestCount: s.passedTestCount,
        participantType: s.participantType,
      })),
    });
  }

  // Build contest progression timeline
  const timeline: ContestTimelinePoint[] = [];
  const solvedInTimeline = new Set<string>();
  let cumulativeSolved = 0;
  for (const s of contestSubs) {
    const idx = s.problemIndex.trim().toUpperCase();
    const prob = problemMetaMap.get(idx);
    const rel =
      s.relativeTimeSeconds !== null
        ? s.relativeTimeSeconds
        : contest.startTimeSeconds !== null
          ? Math.max(0, s.creationTimeSeconds - contest.startTimeSeconds)
          : 0;
    if (bucketVerdict(s.verdict) === 'OK' && !solvedInTimeline.has(idx)) {
      solvedInTimeline.add(idx);
      cumulativeSolved += 1;
    }
    timeline.push({
      relativeTimeSeconds: rel,
      timingKnown: s.relativeTimeSeconds !== null || contest.startTimeSeconds !== null,
      creationTimeSeconds: s.creationTimeSeconds,
      problemIndex: idx,
      problemKey: s.problemKey,
      verdict: s.verdict,
      cumulativeSolved,
      problemRating: prob?.problemRating ?? s.problemRating,
    });
  }

  // Topic performance breakdown within this contest
  const topicMap = new Map<
    string,
    { solved: number; attemptedUnsolved: number; unattempted: number; totalAttempts: number; waCount: number; tleCount: number; ratingSum: number; ratingCount: number }
  >();
  for (const out of outcomes) {
    for (const tag of out.tags) {
      let cur = topicMap.get(tag);
      if (!cur) {
        cur = { solved: 0, attemptedUnsolved: 0, unattempted: 0, totalAttempts: 0, waCount: 0, tleCount: 0, ratingSum: 0, ratingCount: 0 };
        topicMap.set(tag, cur);
      }
      if (out.status === 'solved') cur.solved += 1;
      else if (out.status === 'attempted') cur.attemptedUnsolved += 1;
      else cur.unattempted += 1;
      cur.totalAttempts += out.contestAttempts;
      cur.waCount += out.verdicts.WA;
      cur.tleCount += out.verdicts.TLE;
      if (out.problemRating !== null) {
        cur.ratingSum += out.problemRating;
        cur.ratingCount += 1;
      }
    }
  }
  const topicBreakdown: ContestTopicPerformance[] = [...topicMap.entries()]
    .map(([tag, agg]) => ({
      tag,
      solved: agg.solved,
      attemptedUnsolved: agg.attemptedUnsolved,
      unattempted: agg.unattempted,
      totalAttempts: agg.totalAttempts,
      waCount: agg.waCount,
      tleCount: agg.tleCount,
      avgProblemRating: agg.ratingCount > 0 ? Math.round(agg.ratingSum / agg.ratingCount) : null,
    }))
    .sort((a, b) => b.attemptedUnsolved - a.attemptedUnsolved || b.waCount + b.tleCount - (a.waCount + a.tleCount));

  // Difficulty comparison vs pre-contest rating
  const solvedRatings = outcomes
    .filter((o) => o.status === 'solved' && o.problemRating !== null)
    .map((o) => o.problemRating!);
  const failedRatings = outcomes
    .filter((o) => o.status === 'attempted' && o.problemRating !== null)
    .map((o) => o.problemRating!);
  const expectedProbs = outcomes
    .map((o) => o.expectedSolveProb)
    .filter((p): p is number => p !== null);
  const expectedSolves =
    expectedProbs.length > 0 ? Number(expectedProbs.reduce((s, v) => s + v, 0).toFixed(2)) : null;

  const difficultyComparison: ContestDifficultyComparison = {
    preContestUserRating: oldUserRating,
    avgSolvedDifficulty:
      solvedRatings.length > 0 ? Math.round(solvedRatings.reduce((a, b) => a + b, 0) / solvedRatings.length) : null,
    maxSolvedDifficulty: solvedRatings.length > 0 ? Math.max(...solvedRatings) : null,
    avgFailedDifficulty:
      failedRatings.length > 0 ? Math.round(failedRatings.reduce((a, b) => a + b, 0) / failedRatings.length) : null,
    expectedSolves,
    actualSolves: solvedCount,
    performanceDelta: expectedSolves !== null ? Number((solvedCount - expectedSolves).toFixed(2)) : null,
    ratedProblemsCount: outcomes.filter((o) => o.problemRating !== null).length,
    unratedProblemsCount: outcomes.filter((o) => o.problemRating === null).length,
  };

  // Error Pattern Taxonomy (strictly grounded in observed verdicts & timing)
  const errorSignals: ContestErrorSignal[] = [];

  // 1. Wrong Answer Patterns
  const waProblems = outcomes.filter((o) => o.verdicts.WA > 0);
  if (verdictTotals.WA >= 2) {
    const topics = [...new Set(waProblems.flatMap((p) => p.tags))].slice(0, 4);
    errorSignals.push({
      code: 'wrong_answer_pattern',
      severity: verdictTotals.WA >= 5 ? 'high' : 'medium',
      count: verdictTotals.WA,
      affectedProblemKeys: waProblems.map((p) => p.problemKey),
      affectedTopics: topics,
      titleEn: `Wrong Answer Pattern (${verdictTotals.WA} WAs)`,
      titleAr: `نمط إجابات خاطئة (\u2066${verdictTotals.WA}\u2069 إجابة خاطئة)`,
      detailEn: `Recorded ${verdictTotals.WA} Wrong Answer verdicts across ${waProblems.length} problem(s). Consider stronger edge-case stress testing before submitting.`,
      detailAr: `سُجلت \u2066${verdictTotals.WA}\u2069 إجابة خاطئة عبر \u2066${waProblems.length}\u2069 مسألة. يُنصح بالتحقق من الحالات الحدية قبل الإرسال.`,
      telemetryDisclaimerEn: TELEMETRY_DISCLAIMER_EN,
      telemetryDisclaimerAr: TELEMETRY_DISCLAIMER_AR,
    });
  }

  // 2. TLE Pattern
  const tleProblems = outcomes.filter((o) => o.verdicts.TLE > 0);
  if (verdictTotals.TLE >= 1) {
    errorSignals.push({
      code: 'tle_pattern',
      severity: verdictTotals.TLE >= 2 ? 'high' : 'medium',
      count: verdictTotals.TLE,
      affectedProblemKeys: tleProblems.map((p) => p.problemKey),
      affectedTopics: [...new Set(tleProblems.flatMap((p) => p.tags))].slice(0, 4),
      titleEn: `Time Limit Exceeded (${verdictTotals.TLE})`,
      titleAr: `تجاوز الحد الزمني (\u2066${verdictTotals.TLE}\u2069)`,
      detailEn: `Hit Time Limit Exceeded on ${tleProblems.map((p) => p.problemIndex).join(', ')}. Review time complexity bounds and I/O efficiency.`,
      detailAr: `حدث تجاوز للحد الزمني في المسائل \u2066${tleProblems.map((p) => p.problemIndex).join(', ')}\u2069. راجع التعقيد الزمني وسرعة الإدخال والإخراج.`,
      telemetryDisclaimerEn: TELEMETRY_DISCLAIMER_EN,
      telemetryDisclaimerAr: TELEMETRY_DISCLAIMER_AR,
    });
  }

  // 3. MLE Pattern
  const mleProblems = outcomes.filter((o) => o.verdicts.MLE > 0);
  if (verdictTotals.MLE >= 1) {
    errorSignals.push({
      code: 'mle_pattern',
      severity: 'medium',
      count: verdictTotals.MLE,
      affectedProblemKeys: mleProblems.map((p) => p.problemKey),
      affectedTopics: [...new Set(mleProblems.flatMap((p) => p.tags))].slice(0, 4),
      titleEn: `Memory Limit Exceeded (${verdictTotals.MLE})`,
      titleAr: `تجاوز حد الذاكرة (\u2066${verdictTotals.MLE}\u2069)`,
      detailEn: `Exceeded memory limit on ${mleProblems.map((p) => p.problemIndex).join(', ')}. Inspect table dimensions and recursion/container overhead.`,
      detailAr: `تم تجاوز حد الذاكرة في \u2066${mleProblems.map((p) => p.problemIndex).join(', ')}\u2069. راجع أحجام المصفوفات وهياكل البيانات.`,
      telemetryDisclaimerEn: TELEMETRY_DISCLAIMER_EN,
      telemetryDisclaimerAr: TELEMETRY_DISCLAIMER_AR,
    });
  }

  // 4. Runtime Error Pattern
  const reProblems = outcomes.filter((o) => o.verdicts.RE > 0);
  if (verdictTotals.RE >= 1) {
    errorSignals.push({
      code: 'runtime_error_pattern',
      severity: 'medium',
      count: verdictTotals.RE,
      affectedProblemKeys: reProblems.map((p) => p.problemKey),
      affectedTopics: [...new Set(reProblems.flatMap((p) => p.tags))].slice(0, 4),
      titleEn: `Runtime Error (${verdictTotals.RE})`,
      titleAr: `خطأ وقت التشغيل (\u2066${verdictTotals.RE}\u2069)`,
      detailEn: `Encountered Runtime Error on ${reProblems.map((p) => p.problemIndex).join(', ')}. Watch array bounds, empty containers, and integer overflow.`,
      detailAr: `ظهر خطأ وقت التشغيل في \u2066${reProblems.map((p) => p.problemIndex).join(', ')}\u2069. انتبه لحدود المصفوفات والقسمة على الصفر.`,
      telemetryDisclaimerEn: TELEMETRY_DISCLAIMER_EN,
      telemetryDisclaimerAr: TELEMETRY_DISCLAIMER_AR,
    });
  }

  // 5. Compilation Error Pattern
  const ceProblems = outcomes.filter((o) => o.verdicts.CE > 0);
  if (verdictTotals.CE >= 1) {
    errorSignals.push({
      code: 'compilation_error_pattern',
      severity: 'low',
      count: verdictTotals.CE,
      affectedProblemKeys: ceProblems.map((p) => p.problemKey),
      affectedTopics: [],
      titleEn: `Compilation Error (${verdictTotals.CE})`,
      titleAr: `خطأ ترجمة (\u2066${verdictTotals.CE}\u2069)`,
      detailEn: `Compilation failed ${verdictTotals.CE} time(s) during the round. Verify compiler standard/headers locally before submitting.`,
      detailAr: `فشلت الترجمة \u2066${verdictTotals.CE}\u2069 مرة أثناء المسابقة. تأكد من اختبار البناء محلياً قبل الإرسال.`,
      telemetryDisclaimerEn: TELEMETRY_DISCLAIMER_EN,
      telemetryDisclaimerAr: TELEMETRY_DISCLAIMER_AR,
    });
  }

  // 6. Unsolved After Multiple Attempts (>= 3 attempts without AC)
  const multiAttemptUnsolved = outcomes.filter((o) => o.status === 'attempted' && o.contestAttempts >= 3);
  if (multiAttemptUnsolved.length > 0) {
    errorSignals.push({
      code: 'unsolved_multi_attempt',
      severity: 'high',
      count: multiAttemptUnsolved.length,
      affectedProblemKeys: multiAttemptUnsolved.map((p) => p.problemKey),
      affectedTopics: [...new Set(multiAttemptUnsolved.flatMap((p) => p.tags))].slice(0, 4),
      titleEn: `Unsolved After Multiple Attempts (${multiAttemptUnsolved.length})`,
      titleAr: `مسائل غير محلولة بعد محاولات متكررة (\u2066${multiAttemptUnsolved.length}\u2069)`,
      detailEn: `Spent 3+ attempts without AC on ${multiAttemptUnsolved.map((p) => `${p.problemIndex} (${p.contestAttempts}x)`).join(', ')} — prime upsolving targets.`,
      detailAr: `بذلت 3 محاولات أو أكثر دون قبول في \u2066${multiAttemptUnsolved.map((p) => `${p.problemIndex} (${p.contestAttempts}×)`).join(', ')}\u2069 — أولوية قصوى لإعادة الحل (Upsolving).`,
      telemetryDisclaimerEn: TELEMETRY_DISCLAIMER_EN,
      telemetryDisclaimerAr: TELEMETRY_DISCLAIMER_AR,
    });
  }

  // 7. Repeated Failed Attempts Across Related Topics (within contest)
  const struggledTopics = topicBreakdown.filter((tp) => tp.attemptedUnsolved >= 2 || (tp.attemptedUnsolved >= 1 && tp.waCount + tp.tleCount >= 3));
  if (struggledTopics.length > 0) {
    const topStruggled = struggledTopics.slice(0, 3);
    errorSignals.push({
      code: 'repeated_topic_struggle',
      severity: 'medium',
      count: topStruggled.length,
      affectedProblemKeys: outcomes
        .filter((o) => o.status === 'attempted' && o.tags.some((t) => topStruggled.some((st) => st.tag === t)))
        .map((o) => o.problemKey),
      affectedTopics: topStruggled.map((t) => t.tag),
      titleEn: `Topic Friction: ${topStruggled.map((t) => t.tag).join(', ')}`,
      titleAr: `تعثّر في موضوعات: ${topStruggled.map((t) => localizeTopicTag(t.tag, 'ar')).join('، ')}`,
      detailEn: `Multiple rejected attempts clustered on ${topStruggled.map((t) => t.tag).join(', ')} problems during this contest.`,
      detailAr: `تكررت المحاولات غير المقبولة في مسائل ${topStruggled.map((t) => localizeTopicTag(t.tag, 'ar')).join('، ')} خلال هذه المسابقة.`,
      telemetryDisclaimerEn: TELEMETRY_DISCLAIMER_EN,
      telemetryDisclaimerAr: TELEMETRY_DISCLAIMER_AR,
    });
  }

  // 8. Difficulty Mismatch (stuck below pre-contest rating OR spending retries far above rating)
  if (oldUserRating && oldUserRating > 0) {
    const belowBandFails = outcomes.filter(
      (o) => o.status === 'attempted' && o.problemRating !== null && o.problemRating <= oldUserRating - 150,
    );
    const farAboveFails = outcomes.filter(
      (o) => o.status === 'attempted' && o.contestAttempts >= 2 && o.problemRating !== null && o.problemRating >= oldUserRating + 350,
    );
    if (belowBandFails.length > 0 || farAboveFails.length > 0) {
      const affected = [...belowBandFails, ...farAboveFails];
      errorSignals.push({
        code: 'difficulty_mismatch',
        severity: belowBandFails.length > 0 ? 'high' : 'low',
        count: affected.length,
        affectedProblemKeys: affected.map((p) => p.problemKey),
        affectedTopics: [...new Set(affected.flatMap((p) => p.tags))].slice(0, 4),
        titleEn: belowBandFails.length > 0 ? 'Missed Reachable Problem Band' : 'Stretched Above Current Band',
        titleAr: belowBandFails.length > 0 ? 'فقدان مسائل ضمن مستواك المتوقع' : 'محاولات فوق نطاقك الحالي بفارق كبير',
        detailEn:
          belowBandFails.length > 0
            ? `Did not finish ${belowBandFails.map((p) => `${p.problemIndex} (${p.problemRating})`).join(', ')} despite being below your pre-contest rating (${oldUserRating}).`
            : `Invested multiple attempts on ${farAboveFails.map((p) => `${p.problemIndex} (${p.problemRating})`).join(', ')}, significantly above your pre-contest rating (${oldUserRating}).`,
        detailAr:
          belowBandFails.length > 0
            ? `لم تكتمل مسائل \u2066${belowBandFails.map((p) => `${p.problemIndex} (${p.problemRating})`).join(', ')}\u2069 رغم أن صعوبتها أقل من تقييمك قبل المسابقة (\u2066${oldUserRating}\u2069).`
            : `بُذلت محاولات متعددة على \u2066${farAboveFails.map((p) => `${p.problemIndex} (${p.problemRating})`).join(', ')}\u2069 وهي أعلى بكثير من تقييمك قبل المسابقة (\u2066${oldUserRating}\u2069).`,
        telemetryDisclaimerEn: TELEMETRY_DISCLAIMER_EN,
        telemetryDisclaimerAr: TELEMETRY_DISCLAIMER_AR,
      });
    }
  }

  // 9. Time Pressure Signal (late-contest submission cluster in final 20% with non-AC verdicts)
  if (contest.durationSeconds > 0 && contestSubs.length >= 2) {
    const lateCutoff = contest.durationSeconds * 0.8;
    const lateNonAc = contestSubs.filter(
      (s) => s.relativeTimeSeconds !== null && s.relativeTimeSeconds >= lateCutoff && bucketVerdict(s.verdict) !== 'OK',
    );
    if (lateNonAc.length >= 2) {
      errorSignals.push({
        code: 'time_pressure_signal',
        severity: lateNonAc.length >= 4 ? 'high' : 'medium',
        count: lateNonAc.length,
        affectedProblemKeys: [...new Set(lateNonAc.map((s) => s.problemKey))],
        affectedTopics: [...new Set(lateNonAc.flatMap((s) => s.tags))].slice(0, 4),
        titleEn: `Late-Contest Time Pressure (${lateNonAc.length} late attempts)`,
        titleAr: `ضغط الوقت في نهاية المسابقة (\u2066${lateNonAc.length}\u2069 محاولات متأخرة)`,
        detailEn: `${lateNonAc.length} non-accepted submissions occurred in the final 20% of the round — practicing timed implementation drills can stabilize endgame accuracy.`,
        detailAr: `حدثت \u2066${lateNonAc.length}\u2069 محاولات غير مقبولة في آخر 20% من وقت المسابقة — التدريب المؤقّت يعزّز الثبات تحت ضغط الوقت.`,
        telemetryDisclaimerEn: TELEMETRY_DISCLAIMER_EN,
        telemetryDisclaimerAr: TELEMETRY_DISCLAIMER_AR,
      });
    }
  }

  // Recommended next topics from failed/attempted problems in this round
  const recommendedNextTopics = topicBreakdown
    .filter((tp) => tp.attemptedUnsolved > 0 || tp.waCount + tp.tleCount >= 2)
    .map((tp) => tp.tag)
    .slice(0, 3);

  // Bilingual Post-Contest Review Summary
  const deltaStr = userRatingDelta !== null ? (userRatingDelta >= 0 ? `+${userRatingDelta}` : `${userRatingDelta}`) : null;
  let reviewHeadlineEn: string;
  let reviewHeadlineAr: string;

  if (phaseRes.isPreliminary) {
    reviewHeadlineEn = `Preliminary review · ${solvedCount} solved so far`;
    reviewHeadlineAr = `تحليل أولي · \u2066${solvedCount}\u2069 مسائل محلولة حتى الآن`;
  } else if (solvedCount === 0) {
    reviewHeadlineEn = attemptedUnsolvedCount > 0 ? 'Tough round — strong upsolving opportunity' : 'No solved problems recorded';
    reviewHeadlineAr = attemptedUnsolvedCount > 0 ? 'مسابقة صعبة — فرصة قوية لإعادة الحل والتعلّم' : 'لم تُسجّل مسائل محلولة في هذه المسابقة';
  } else if (userRatingDelta !== null && userRatingDelta >= 30) {
    reviewHeadlineEn = `Strong ascent (${deltaStr}) · ${solvedCount} solved`;
    reviewHeadlineAr = `صعود قوي (\u2066${deltaStr}\u2069) · \u2066${solvedCount}\u2069 مسائل محلولة`;
  } else if (userRatingDelta !== null && userRatingDelta < 0) {
    reviewHeadlineEn = `Rating dip (${deltaStr}) · ${attemptedUnsolvedCount} problem(s) ready to upsolve`;
    reviewHeadlineAr = `تراجع بالتقييم (\u2066${deltaStr}\u2069) · \u2066${attemptedUnsolvedCount}\u2069 مسألة جاهزة لإعادة الحل`;
  } else {
    reviewHeadlineEn = `Completed round · ${solvedCount} solved, ${attemptedUnsolvedCount} attempted`;
    reviewHeadlineAr = `مسابقة مكتملة · \u2066${solvedCount}\u2069 محلولة و\u2066${attemptedUnsolvedCount}\u2069 محاولات`;
  }

  const summaryPartsEn: string[] = [
    `Solved ${solvedCount}/${mergedProblems.length || solvedCount + attemptedUnsolvedCount} problems across ${contestSubs.length} contest submission(s).`,
  ];
  const summaryPartsAr: string[] = [
    `حللت \u2066${solvedCount}\u2069 من أصل \u2066${mergedProblems.length || solvedCount + attemptedUnsolvedCount}\u2069 مسألة خلال \u2066${contestSubs.length}\u2069 إرسالاً في المسابقة.`,
  ];

  if (upsolvedAfterCount > 0) {
    summaryPartsEn.push(`Upsolved ${upsolvedAfterCount} additional problem(s) in practice afterward.`);
    summaryPartsAr.push(`أعدت حل \u2066${upsolvedAfterCount}\u2069 مسألة إضافية بعد المسابقة في التدريب.`);
  }
  if (recommendedNextTopics.length > 0) {
    summaryPartsEn.push(`Priority review topics: ${recommendedNextTopics.join(', ')}.`);
    summaryPartsAr.push(
      `موضوعات المراجعة المقترحة: ${recommendedNextTopics.map((tg) => localizeTopicTag(tg, 'ar')).join('، ')}.`,
    );
  }
  if (phaseRes.isPreliminary) {
    summaryPartsEn.push('Preliminary — will auto-update once final Codeforces ratings/tags settle.');
    summaryPartsAr.push('تحليل أولي — سيُحدّث تلقائياً عند اكتمال التقييمات والوسوم النهائية من Codeforces.');
  }

  return {
    handleLower,
    contestId: contest.contestId,
    contestName: contest.name,
    contestType: contest.type,
    phase: contest.phase,
    startTimeSeconds: contest.startTimeSeconds,
    endTimeSeconds,
    durationSeconds: contest.durationSeconds,
    participationType,
    rated,
    rank,
    rankReliability,
    oldUserRating,
    newUserRating,
    userRatingDelta,
    analysisState: phaseRes.analysisState,
    analysisVersion: phaseRes.analysisVersion,
    inputFingerprint,
    analyzedAt: new Date(nowSec * 1000).toISOString(),
    isPreliminary: phaseRes.isPreliminary,
    hasPendingVerdicts: phaseRes.hasPendingVerdicts,
    hasMissingProblemRatings: phaseRes.hasMissingProblemRatings,
    hasMissingProblemTags: phaseRes.hasMissingProblemTags,
    standingsAvailable: input.standingsAvailable,
    missingDataNotesEn: phaseRes.missingDataNotesEn,
    missingDataNotesAr: phaseRes.missingDataNotesAr,
    solvedCount,
    attemptedUnsolvedCount,
    unattemptedCount,
    upsolvedAfterCount,
    totalContestSubmissions: contestSubs.length,
    verdictTotals,
    problems: outcomes,
    timeline,
    topicBreakdown,
    difficultyComparison,
    errorSignals,
    reviewHeadlineEn,
    reviewHeadlineAr,
    reviewSummaryEn: summaryPartsEn.join(' '),
    reviewSummaryAr: summaryPartsAr.join(' '),
    recommendedNextTopics,
  };
}
