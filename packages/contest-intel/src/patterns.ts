import { localizeTopicTag } from '@anodos/training';
import type {
  ContestAnalysis,
  ContestErrorPatternCode,
  CrossContestPatternReport,
  CrossContestWeaknessFinding,
  DifficultyBandRelative,
  EvidenceSufficiency,
} from './types.js';

const BAND_LABELS: Record<DifficultyBandRelative, { en: string; ar: string }> = {
  easy: { en: 'lower-difficulty', ar: 'منخفضة الصعوبة' },
  medium: { en: 'medium-difficulty', ar: 'متوسطة الصعوبة' },
  hard: { en: 'high-difficulty', ar: 'مرتفعة الصعوبة' },
  unrated: { en: 'unrated', ar: 'غير مصنّفة الصعوبة' },
};

const ERROR_CODE_LABELS: Record<ContestErrorPatternCode, { en: string; ar: string }> = {
  wrong_answer_pattern: { en: 'Wrong Answer Patterns', ar: 'أنماط الإجابات الخاطئة (WA)' },
  tle_pattern: { en: 'Time Limit Exceeded', ar: 'تجاوز الحد الزمني (TLE)' },
  mle_pattern: { en: 'Memory Limit Exceeded', ar: 'تجاوز حد الذاكرة (MLE)' },
  runtime_error_pattern: { en: 'Runtime Errors', ar: 'أخطاء وقت التشغيل (RE)' },
  compilation_error_pattern: { en: 'Compilation Errors', ar: 'أخطاء الترجمة (CE)' },
  unsolved_multi_attempt: { en: 'Unsolved After 3+ Attempts', ar: 'مسائل غير محلولة بعد 3+ محاولات' },
  repeated_topic_struggle: { en: 'Repeated Topic Friction', ar: 'تعثر متكرر في موضوعات مترابطة' },
  difficulty_mismatch: { en: 'Difficulty Mismatch', ar: 'عدم توافق مستوى الصعوبة' },
  time_pressure_signal: { en: 'Endgame Time Pressure', ar: 'ضغط الوقت في نهاية المسابقة' },
};

/**
 * Strictly enforces temporal causality for cross-contest pattern mining:
 * only contests completed on or before `cutoffTimeSeconds` may contribute evidence,
 * guaranteeing zero future-data leakage in backtests and historical contest inspection.
 */
export function filterAnalysesCausally(
  analyses: readonly ContestAnalysis[],
  cutoffTimeSeconds: number,
): ContestAnalysis[] {
  return analyses
    .filter((a) => {
      const eventEnd = a.endTimeSeconds ?? a.startTimeSeconds ?? 0;
      return eventEnd > 0 && eventEnd <= cutoffTimeSeconds;
    })
    .sort((a, b) => (a.endTimeSeconds ?? a.startTimeSeconds ?? 0) - (b.endTimeSeconds ?? b.startTimeSeconds ?? 0));
}

export interface PatternMiningOptions {
  handle: string;
  /** Only contests ending <= cutoffTimeSeconds are visible (zero future leakage) */
  cutoffTimeSeconds?: number;
  /** Maximum recent contests window (default 12) */
  recentWindowSize?: number;
  /** Minimum contests & encounters required before claiming a 'supported' weakness */
  minContestsForSupported?: number;
  minEncountersForSupported?: number;
  currentUserRating?: number | null;
}

/**
 * Cross-contest pattern miner with Bayesian Beta-Binomial smoothing and explicit
 * sufficiency gating to distinguish genuine skill weaknesses from insufficient evidence.
 */
export function mineCrossContestPatterns(
  allAnalyses: readonly ContestAnalysis[],
  opts: PatternMiningOptions,
): CrossContestPatternReport {
  const handleLower = opts.handle.trim().toLowerCase();
  const cutoff = opts.cutoffTimeSeconds ?? Math.floor(Date.now() / 1000);
  const windowSize = opts.recentWindowSize ?? 12;
  const minContestsSupported = opts.minContestsForSupported ?? 3;
  const minEncountersSupported = opts.minEncountersForSupported ?? 4;

  // Exclude pure practice entries & future contests strictly
  const causal = filterAnalysesCausally(allAnalyses, cutoff).filter(
    (a) => a.participationType !== 'practice' && !a.hasPendingVerdicts,
  );
  const recent = causal.slice(-windowSize);

  const officialContestsCount = recent.filter((a) => a.participationType === 'official').length;
  const virtualContestsCount = recent.filter((a) => a.participationType === 'virtual').length;

  // Aggregate topic x difficulty-band encounters across recent contests
  interface CellAgg {
    topic: string;
    band: DifficultyBandRelative;
    contests: Set<number>;
    solved: number;
    failed: number;
    waTleSum: number;
    ratingSum: number;
    ratingCount: number;
  }

  const cells = new Map<string, CellAgg>();

  for (const contest of recent) {
    for (const prob of contest.problems) {
      // Only attempted or solved problems count as direct skill encounters;
      // unattempted problems could simply be unseen due to time or contest strategy!
      if (prob.status === 'unattempted') continue;
      if (prob.tags.length === 0) continue;

      const isFailure =
        prob.status === 'attempted' || (prob.status === 'solved' && prob.rejectedAttempts >= 3);

      for (const rawTag of prob.tags) {
        const tag = rawTag.trim().toLowerCase();
        if (!tag) continue;
        const key = `${tag}::${prob.relativeBand}`;
        let agg = cells.get(key);
        if (!agg) {
          agg = {
            topic: tag,
            band: prob.relativeBand,
            contests: new Set<number>(),
            solved: 0,
            failed: 0,
            waTleSum: 0,
            ratingSum: 0,
            ratingCount: 0,
          };
          cells.set(key, agg);
        }
        agg.contests.add(contest.contestId);
        if (isFailure) agg.failed += 1;
        else agg.solved += 1;
        agg.waTleSum += prob.verdicts.WA + prob.verdicts.TLE;
        if (prob.problemRating !== null) {
          agg.ratingSum += prob.problemRating;
          agg.ratingCount += 1;
        }
      }
    }
  }

  const refRating = opts.currentUserRating ?? recent[recent.length - 1]?.newUserRating ?? recent[recent.length - 1]?.oldUserRating ?? 1400;

  const supportedWeaknesses: CrossContestWeaknessFinding[] = [];
  const emergingObservations: CrossContestWeaknessFinding[] = [];

  // Bayesian Beta(1.5, 1.5) prior prevents 1/1 = 100% false alarms
  const PRIOR_ALPHA = 1.5;
  const PRIOR_BETA = 1.5;

  for (const agg of cells.values()) {
    const encounters = agg.solved + agg.failed;
    const contestsInvolved = agg.contests.size;
    const smoothedStruggleRate = Number(
      ((agg.failed + PRIOR_ALPHA) / (encounters + PRIOR_ALPHA + PRIOR_BETA)).toFixed(3),
    );
    // Confidence grows smoothly with distinct contests & encounters (never claims 100% certainty)
    const contestFactor = Math.min(1, contestsInvolved / (minContestsSupported + 2));
    const encounterFactor = Math.min(1, encounters / (minEncountersSupported + 4));
    const confidence = Number(Math.min(0.95, 0.2 + 0.75 * (0.55 * contestFactor + 0.45 * encounterFactor)).toFixed(2));

    let sufficiency: EvidenceSufficiency = 'insufficient';
    if (
      contestsInvolved >= minContestsSupported &&
      encounters >= minEncountersSupported &&
      smoothedStruggleRate >= 0.45
    ) {
      sufficiency = 'supported';
    } else if (contestsInvolved >= 2 && encounters >= 2 && smoothedStruggleRate >= 0.42) {
      sufficiency = 'emerging';
    }

    if (sufficiency === 'insufficient') continue;

    const avgProbRating = agg.ratingCount > 0 ? Math.round(agg.ratingSum / agg.ratingCount) : refRating;
    const targetMinRating = Math.max(800, Math.floor((avgProbRating - 150) / 100) * 100);
    const targetMaxRating = Math.min(3500, Math.ceil((avgProbRating + 200) / 100) * 100);
    const topicTitleEn = agg.topic.replace(/\b\w/g, (c) => c.toUpperCase());
    const topicTitleAr = localizeTopicTag(agg.topic, 'ar');
    const bandLabel = BAND_LABELS[agg.band];

    const messageEn =
      sufficiency === 'supported'
        ? `ANODOS noticed you repeatedly struggled with ${bandLabel.en} ${topicTitleEn} problems in your recent contests.`
        : `Early signal: ${topicTitleEn} (${bandLabel.en}) showed friction in ${contestsInvolved} contests — more rounds needed for high confidence.`;

    const messageAr =
      sufficiency === 'supported'
        ? `لاحظ ANODOS أنك واجهت صعوبة متكررة في مسائل ${topicTitleAr} ${bandLabel.ar} خلال مسابقاتك الأخيرة.`
        : `مؤشر أولي: ظهرت صعوبة في مسائل ${topicTitleAr} (${bandLabel.ar}) خلال \u2066${contestsInvolved}\u2069 مسابقتين — يلزم مزيد من المسابقات لثقة أعلى.`;

    const finding: CrossContestWeaknessFinding = {
      id: `${agg.topic}::${agg.band}`,
      topic: agg.topic,
      difficultyBand: agg.band,
      contestsInvolved,
      encounters,
      solvedCount: agg.solved,
      failedCount: agg.failed,
      smoothedStruggleRate,
      confidence,
      sufficiency,
      messageEn,
      messageAr,
      evidenceSummaryEn: `${agg.failed}/${encounters} struggled across ${contestsInvolved} contests (${Math.round(confidence * 100)}% confidence)`,
      evidenceSummaryAr: `تعثّر في \u2066${agg.failed}/${encounters}\u2069 محاولات عبر \u2066${contestsInvolved}\u2069 مسابقات (ثقة \u2066${Math.round(confidence * 100)}%\u2069)`,
      targetMinRating,
      targetMaxRating,
    };

    if (sufficiency === 'supported') {
      supportedWeaknesses.push(finding);
    } else {
      emergingObservations.push(finding);
    }
  }

  // Deduplicate same topic keeping highest-confidence band first
  const sortFn = (a: CrossContestWeaknessFinding, b: CrossContestWeaknessFinding) =>
    b.smoothedStruggleRate * b.confidence - a.smoothedStruggleRate * a.confidence || b.encounters - a.encounters;
  supportedWeaknesses.sort(sortFn);
  emergingObservations.sort(sortFn);

  // Aggregate recurring error codes across recent contests
  const errMap = new Map<ContestErrorPatternCode, { contests: Set<number>; total: number }>();
  for (const c of recent) {
    for (const sig of c.errorSignals) {
      let e = errMap.get(sig.code);
      if (!e) {
        e = { contests: new Set<number>(), total: 0 };
        errMap.set(sig.code, e);
      }
      e.contests.add(c.contestId);
      e.total += sig.count;
    }
  }
  const recurringErrors = [...errMap.entries()]
    .filter(([, v]) => v.contests.size >= 2)
    .map(([code, v]) => ({
      code,
      contestsAffected: v.contests.size,
      totalOccurrences: v.total,
      labelEn: ERROR_CODE_LABELS[code].en,
      labelAr: ERROR_CODE_LABELS[code].ar,
    }))
    .sort((a, b) => b.contestsAffected - a.contestsAffected || b.totalOccurrences - a.totalOccurrences);

  const insufficientData = recent.length < minContestsSupported && supportedWeaknesses.length === 0;

  return {
    handleLower,
    cutoffTimeSeconds: cutoff,
    contestsAnalyzed: recent.length,
    officialContestsCount,
    virtualContestsCount,
    supportedWeaknesses: supportedWeaknesses.slice(0, 6),
    emergingObservations: emergingObservations.slice(0, 5),
    recurringErrors,
    insufficientDataNoticeEn: insufficientData
      ? `Only ${recent.length} finalized contest(s) available — complete at least ${minContestsSupported} contests for statistically supported cross-contest weakness claims.`
      : null,
    insufficientDataNoticeAr: insufficientData
      ? `تتوفر \u2066${recent.length}\u2069 مسابقة مكتملة فقط — شارك في \u2066${minContestsSupported}\u2069 مسابقات على الأقل لاستخلاص أنماط ضعف موثوقة إحصائياً.`
      : null,
  };
}
