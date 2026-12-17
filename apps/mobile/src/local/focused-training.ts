import type { LocaleCode } from '@anodos/shared';
import type { AnodosLocalRepository, StoredWeeklyPlan } from '@anodos/local-core';
import {
  buildFocusedTrainingPlan,
  type ContestIntelStore,
  type CrossContestWeaknessFinding,
} from '@anodos/contest-intel';

/**
 * Generates and persists a Focused Training Plan in local SQLite when the user taps
 * "Start Focused Training" from a Contest Intelligence insight, Contest Detail, or Topic Sheet.
 */
export async function createAndSaveFocusedTrainingPlan(input: {
  repo: AnodosLocalRepository;
  contestStore: ContestIntelStore | null;
  handle: string;
  topic: string;
  finding?: CrossContestWeaknessFinding | null;
  timezone: string;
  locale: LocaleCode;
}): Promise<StoredWeeklyPlan> {
  const [profile, solved, catalogRes, analyses] = await Promise.all([
    input.repo.getCfProfile(input.handle),
    input.repo.getSolvedProblems(input.handle),
    input.repo.queryCatalog({ tag: input.topic, limit: 120 }),
    input.contestStore ? input.contestStore.listContestAnalyses(input.handle, 30) : Promise.resolve([]),
  ]);

  const solvedKeys = new Set(solved.map((s) => s.problemKey));
  const plan = buildFocusedTrainingPlan({
    topic: input.topic,
    finding: input.finding ?? null,
    analyses,
    catalog: catalogRes.items,
    solvedKeys,
    userRating: profile?.rating ?? null,
    timezone: input.timezone,
    itemCount: 6,
  });

  // Fallback to general catalog if topic-filtered catalog hasn't been synced yet
  let finalItems = plan.items;
  if (finalItems.length === 0) {
    const fallbackCat = await input.repo.queryCatalog({ limit: 40 });
    const fbPlan = buildFocusedTrainingPlan({
      topic: input.topic,
      finding: input.finding ?? null,
      analyses,
      catalog: fallbackCat.items,
      solvedKeys,
      userRating: profile?.rating ?? null,
      timezone: input.timezone,
      itemCount: 6,
    });
    finalItems = fbPlan.items;
  }

  return input.repo.saveFocusedTrainingPlan(input.handle, {
    summaryNote: input.locale === 'ar' ? plan.summaryNoteAr : plan.summaryNote,
    weekStartDate: plan.weekStartDate,
    weekEndDate: plan.weekEndDate,
    items: finalItems.map((it) => ({
      dayIndex: it.dayIndex,
      scheduledDate: it.scheduledDate,
      problemKey: it.problemKey,
      problemName: it.problemName,
      problemRating: it.problemRating,
      tags: it.tags,
      itemType: it.itemType === 'upsolve' ? 'review' : it.itemType,
      reason: input.locale === 'ar' ? it.reasonAr : it.reason,
    })),
  });
}
