import type {
  ContestAnalysisState,
  ContestProblemMeta,
  ContestSubmissionEvent,
} from './types.js';

/**
 * Deterministic lightweight FNV-1a 64-bit hex hash (pure TS, works identically on Hermes, Node, Web).
 * Used to detect when problem ratings, tags, verdicts, or contest phase changed after an earlier analysis
 * so stored rows transition cleanly from PENDING/READY -> UPDATED in place with zero duplication.
 */
export function computeContestInputFingerprint(input: {
  contestId: number;
  phase: string;
  participationType: string;
  rank: number | null;
  oldUserRating: number | null;
  newUserRating: number | null;
  standingsAvailable: boolean;
  problems: ContestProblemMeta[];
  submissions: ContestSubmissionEvent[];
}): string {
  const canonical = JSON.stringify({
    c: input.contestId,
    ph: input.phase,
    pt: input.participationType,
    rk: input.rank,
    or: input.oldUserRating,
    nr: input.newUserRating,
    sa: input.standingsAvailable,
    p: [...input.problems]
      .sort((a, b) => a.problemIndex.localeCompare(b.problemIndex))
      .map((p) => [p.problemIndex, p.problemRating, [...p.tags].sort()]),
    s: [...input.submissions]
      .sort((a, b) => a.cfSubmissionId - b.cfSubmissionId)
      .map((s) => [s.cfSubmissionId, s.verdict, s.participantType, s.problemRating, [...s.tags].sort()]),
  });

  let h1 = 0xdeadbeef ^ canonical.length;
  let h2 = 0x41c6ce57 ^ canonical.length;
  for (let i = 0; i < canonical.length; i++) {
    const ch = canonical.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export interface PhaseResolutionResult {
  analysisState: ContestAnalysisState;
  analysisVersion: number;
  isPreliminary: boolean;
  hasPendingVerdicts: boolean;
  hasMissingProblemRatings: boolean;
  hasMissingProblemTags: boolean;
  missingDataNotesEn: string[];
  missingDataNotesAr: string[];
}

const METADATA_SETTLE_WINDOW_SEC = 14 * 86_400; // After 14 days, unrated gym/special problems are treated as settled

/**
 * Resolves the phased Contest Intelligence state machine:
 * - PENDING: contest not FINISHED, or any submission is TESTING/empty, or recent contest (<14d) still missing problem ratings/tags.
 * - READY: contest finished with final verdicts and settled metadata (first finalized analysis).
 * - UPDATED: previously stored analysis recomputed because input fingerprint changed (new ratings/tags/verdicts/rank).
 */
export function resolveContestAnalysisPhase(input: {
  phase: string;
  endTimeSeconds: number | null;
  nowSec: number;
  standingsAvailable: boolean;
  problems: ContestProblemMeta[];
  submissions: ContestSubmissionEvent[];
  previous?: {
    analysisState: ContestAnalysisState;
    analysisVersion: number;
    inputFingerprint: string;
  } | null;
  nextFingerprint: string;
}): PhaseResolutionResult {
  const isFinished = input.phase === 'FINISHED';
  const hasPendingVerdicts = input.submissions.some(
    (s) => !s.verdict || s.verdict === 'TESTING' || s.verdict === 'WAITING',
  );
  const ratedProblems = input.problems.filter((p) => typeof p.problemRating === 'number');
  const taggedProblems = input.problems.filter((p) => p.tags.length > 0);
  const hasMissingProblemRatings = input.problems.length > 0 && ratedProblems.length < input.problems.length;
  const hasMissingProblemTags = input.problems.length > 0 && taggedProblems.length < input.problems.length;

  const ageSec =
    input.endTimeSeconds !== null ? Math.max(0, input.nowSec - input.endTimeSeconds) : Number.POSITIVE_INFINITY;
  const withinMetadataGraceWindow = ageSec < METADATA_SETTLE_WINDOW_SEC;
  const awaitingRatingsOrTags =
    withinMetadataGraceWindow &&
    input.problems.length > 0 &&
    (ratedProblems.length === 0 || taggedProblems.length === 0);

  const missingDataNotesEn: string[] = [];
  const missingDataNotesAr: string[] = [];

  if (!isFinished) {
    missingDataNotesEn.push(`Contest phase is "${input.phase}" — final system test results are still pending.`);
    missingDataNotesAr.push(`المسابقة لا تزال في مرحلة «${input.phase}» — نتائج التحكيم النهائية غير مكتملة بعد.`);
  }
  if (hasPendingVerdicts) {
    missingDataNotesEn.push('One or more of your submissions are still judging (TESTING).');
    missingDataNotesAr.push('بعض إرسالاتك لا تزال قيد التحكيم ولم تصدر أحكامها النهائية بعد.');
  }
  if (!input.standingsAvailable) {
    missingDataNotesEn.push('Official standings were unavailable for this contest — analysis uses your submission history.');
    missingDataNotesAr.push('ترتيب المسابقة الرسمي غير متاح عبر الواجهة — يعتمد التحليل على سجل إرسالاتك.');
  }
  if (hasMissingProblemRatings) {
    missingDataNotesEn.push(
      ratedProblems.length === 0
        ? 'Codeforces has not published difficulty ratings for these problems yet.'
        : 'Some problems in this contest do not have a published difficulty rating.',
    );
    missingDataNotesAr.push(
      ratedProblems.length === 0
        ? 'لم تنشر Codeforces تقييمات الصعوبة لمسائل هذه المسابقة بعد.'
        : 'بعض مسائل هذه المسابقة لا تملك تقييم صعوبة منشوراً حتى الآن.',
    );
  }
  if (hasMissingProblemTags) {
    missingDataNotesEn.push(
      taggedProblems.length === 0
        ? 'Topic tags have not been published for these problems yet.'
        : 'Some problems are still missing topic tags.',
    );
    missingDataNotesAr.push(
      taggedProblems.length === 0
        ? 'لم تُنشر وسوم الموضوعات لمسائل هذه المسابقة بعد.'
        : 'بعض المسائل لا تزال تفتقر إلى وسوم الموضوعات.',
    );
  }

  const isPreliminary = !isFinished || hasPendingVerdicts || awaitingRatingsOrTags;

  let analysisState: ContestAnalysisState;
  let analysisVersion = 1;

  if (!input.previous) {
    analysisState = isPreliminary ? 'pending' : 'ready';
    analysisVersion = 1;
  } else if (input.previous.inputFingerprint === input.nextFingerprint) {
    // Unchanged inputs: keep version stable; if grace window passed and metadata settled, transition pending -> ready
    analysisState = isPreliminary ? 'pending' : input.previous.analysisState === 'pending' ? 'ready' : input.previous.analysisState;
    analysisVersion = input.previous.analysisVersion;
  } else {
    // Inputs changed (e.g., new problem ratings/tags published, or TESTING verdict resolved!)
    analysisVersion = input.previous.analysisVersion + 1;
    analysisState = isPreliminary ? 'pending' : 'updated';
  }

  return {
    analysisState,
    analysisVersion,
    isPreliminary,
    hasPendingVerdicts,
    hasMissingProblemRatings,
    hasMissingProblemTags,
    missingDataNotesEn,
    missingDataNotesAr,
  };
}
