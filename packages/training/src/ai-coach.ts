/**
 * Optional Server-Side AI Coach Narrative Adapter & Deterministic Bilingual Coach Engine.
 * - Core recommendation & training plan engine NEVER depends on external AI services.
 * - Produces crisp, motivating English AND Arabic coaching grounded strictly in verified metrics.
 */

export interface CoachGroundedStats {
  handle: string;
  currentRating: number | null;
  targetRating: number | null;
  uniqueSolvedCount: number;
  currentStreak: number;
  solvedThisWeek: number;
  weeklyGoalTarget: number;
  avgSolvedDifficulty: number | null;
  weakestTopics: string[];
  strongestTopics: string[];
  upsolvedCount: number;
}

export interface CoachInsightResult {
  source: 'algorithmic' | 'ai-assisted';
  headline: string;
  summary: string;
  actionItems: string[];
  disclaimer: string;
  headlineAr?: string;
  summaryAr?: string;
  actionItemsAr?: string[];
  disclaimerAr?: string;
}

const TOPIC_AR_MAP: Record<string, string> = {
  dp: 'البرمجة الديناميكية (DP)',
  graphs: 'الرسوم البيانية',
  greedy: 'الخوارزميات الجشعة',
  'binary search': 'البحث الثنائي',
  math: 'الرياضيات',
  'data structures': 'هياكل البيانات',
  strings: 'السلاسل النصية',
  trees: 'الأشجار',
  implementation: 'التنفيذ البرمجي',
  'number theory': 'نظرية الأعداد',
  'two pointers': 'المؤشران',
  combinatorics: 'التوافقيات',
  'dfs and similar': 'البحث بالعمق (DFS)',
  'shortest paths': 'أقصر المسارات',
  'brute force': 'البحث الشامل',
  'constructive algorithms': 'الخوارزميات البنائية',
  sortings: 'الترتيب',
  bitmasks: 'أقنعة البتات',
  geometry: 'الهندسة',
  dsu: 'المجموعات المنفصلة (DSU)',
  games: 'نظرية الألعاب',
  probabilities: 'الاحتمالات',
  'divide and conquer': 'فرّق تسد',
  hashing: 'التجزئة',
  'interactive': 'المسائل التفاعلية',
  'flows': 'التدفق في الشبكات',
  'matrices': 'المصفوفات',
  'ternary search': 'البحث الثلاثي',
  'meet-in-the-middle': 'الالتقاء في المنتصف',
  'fft': 'تحويل فورييه (FFT)',
  'string suffix structures': 'تراكيب لواحق النصوص',
  'expression parsing': 'تحليل التعبيرات',
  'graph matchings': 'مطابقة الرسوم البيانية',
  '2-sat': 'مسألة 2-SAT',
  'chinese remainder theorem': 'مبرهنة الباقي الصيني',
  'schedules': 'الجدولة',
  general: 'المهارات الأساسية',
  upsolve: 'إعادة حل المسابقات',
};

export function localizeTopicTag(tag: string, locale: 'en' | 'ar'): string {
  const key = tag.trim().toLowerCase();
  if (locale === 'ar') {
    return TOPIC_AR_MAP[key] ?? tag;
  }
  return tag;
}

export function buildAlgorithmicCoachInsight(stats: CoachGroundedStats): CoachInsightResult {
  const focus = stats.weakestTopics.slice(0, 2);
  const focusAr = focus.map((t) => localizeTopicTag(t, 'ar'));
  const strengths = stats.strongestTopics.slice(0, 2);
  const strengthsAr = strengths.map((t) => localizeTopicTag(t, 'ar'));
  const gapToTarget =
    stats.currentRating !== null && stats.targetRating !== null
      ? stats.targetRating - stats.currentRating
      : null;

  // English deterministic narrative
  const headline =
    focus.length > 0
      ? `Prioritize ${focus.join(' & ')} this week`
      : stats.currentStreak >= 5
        ? `Strong ${stats.currentStreak}-day momentum — step up problem difficulty`
        : 'Build daily consistency inside your rating band';

  const parts: string[] = [];
  if (stats.currentRating !== null) {
    parts.push(
      `Current rating is ${stats.currentRating}${gapToTarget && gapToTarget > 0 ? ` (${gapToTarget} pts to target ${stats.targetRating})` : ''}.`,
    );
  } else {
    parts.push('Account is currently unrated — focus on 800–1100 fundamentals and entering your first rated Div. 3/4 round.');
  }
  parts.push(
    `You have ${stats.uniqueSolvedCount} unique solved problems (${stats.solvedThisWeek}/${stats.weeklyGoalTarget} toward this week's goal) with a ${stats.currentStreak}-day streak.`,
  );
  if (strengths.length > 0) {
    parts.push(`Strongest areas: ${strengths.join(', ')}.`);
  }

  const targetDiff = stats.avgSolvedDifficulty ? stats.avgSolvedDifficulty + 100 : 1200;
  const actionItems: string[] = [];
  if (focus.length > 0) {
    actionItems.push(`Complete 2–3 curated ${focus[0]} problems near ${targetDiff} difficulty.`);
  }
  if (stats.solvedThisWeek < stats.weeklyGoalTarget) {
    actionItems.push(`Solve ${stats.weeklyGoalTarget - stats.solvedThisWeek} more unique problem(s) to finish your weekly goal.`);
  }
  if (stats.upsolvedCount < 10) {
    actionItems.push('After every contest, upsolve the first problem you missed to maximize rating conversion.');
  } else {
    actionItems.push(`Keep your upsolving habit (${stats.upsolvedCount} upsolved) and run a timed 60-minute practice session.`);
  }

  // Arabic deterministic narrative (idiomatic, grounded in identical verified numbers)
  const headlineAr =
    focusAr.length > 0
      ? `ركّز هذا الأسبوع على ${focusAr.join(' و')}`
      : stats.currentStreak >= 5
        ? `عدد أيام التدريب المتتالية ${stats.currentStreak}. ارفع الصعوبة تدريجياً`
        : 'تدرّب يومياً على مسائل قريبة من تقييمك الحالي';

  const partsAr: string[] = [];
  if (stats.currentRating !== null) {
    partsAr.push(
      `تقييمك الحالي ${stats.currentRating}${gapToTarget && gapToTarget > 0 ? ` (يتبقى ${gapToTarget} نقطة للوصول إلى هدفك ${stats.targetRating})` : ''}.`,
    );
  } else {
    partsAr.push('الحساب غير مصنّف حالياً — ركّز على أساسيات 800–1100 وخض أول مسابقة Div. 3/4 مصنّفة.');
  }
  partsAr.push(
    `حللت ${stats.uniqueSolvedCount} مسألة مختلفة. حصيلة الأسبوع ${stats.solvedThisWeek} من ${stats.weeklyGoalTarget}. عدد أيام التدريب المتتالية ${stats.currentStreak}.`,
  );
  if (strengthsAr.length > 0) {
    partsAr.push(`أقوى مجالاتك: ${strengthsAr.join('، ')}.`);
  }

  const actionItemsAr: string[] = [];
  if (focusAr.length > 0) {
    actionItemsAr.push(`جرّب مسألتين في ${focusAr[0]} بمستوى صعوبة يقارب ${targetDiff}.`);
  }
  if (stats.solvedThisWeek < stats.weeklyGoalTarget) {
    actionItemsAr.push(`حل ${stats.weeklyGoalTarget - stats.solvedThisWeek} مسائل فريدة إضافية لإتمام هدفك الأسبوعي.`);
  }
  if (stats.upsolvedCount < 10) {
    actionItemsAr.push('بعد المسابقة، عُد إلى أول مسألة لم تحلّها وحاول من جديد.');
  } else {
    actionItemsAr.push(`واصل حلّ المسائل بعد انتهاء المسابقة (${stats.upsolvedCount} مسألة) وخصّص للتدريب 60 دقيقة.`);
  }

  return {
    source: 'algorithmic',
    headline,
    summary: parts.join(' '),
    actionItems,
    disclaimer: 'Based on your Codeforces activity saved on this device.',
    headlineAr,
    summaryAr: partsAr.join(' '),
    actionItemsAr,
    disclaimerAr: 'تم توليده محلياً على جهازك بدقة حتمية اعتماداً على بيانات Codeforces الموثقة فقط.',
  };
}

export async function generateGroundedCoachInsight(params: {
  stats: CoachGroundedStats;
  apiUrl?: string;
  apiKey?: string;
  model?: string;
  fetchFn?: typeof fetch;
}): Promise<CoachInsightResult> {
  const deterministic = buildAlgorithmicCoachInsight(params.stats);
  if (!params.apiUrl || !params.apiKey) {
    return deterministic;
  }

  try {
    const doFetch = params.fetchFn ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let res: Response;
    try {
      res = await doFetch(params.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.apiKey}`,
        },
        body: JSON.stringify({
          model: params.model || 'gpt-4o-mini',
          temperature: 0.3,
          messages: [
            {
              role: 'system',
              content:
                'You are ANODOS Coach. Summarize ONLY the verified JSON statistics provided. Never invent numbers or claims not present in input. Return JSON with fields: headline (string), summary (string, max 2 sentences), actionItems (array of 3 concise strings).',
            },
            {
              role: 'user',
              content: JSON.stringify(params.stats),
            },
          ],
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) return deterministic;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = data.choices?.[0]?.message?.content;
    if (!rawContent) return deterministic;
    const parsed = JSON.parse(rawContent) as Partial<CoachInsightResult>;
    if (!parsed.headline || !parsed.summary || !Array.isArray(parsed.actionItems)) {
      return deterministic;
    }

    return {
      source: 'ai-assisted',
      headline: String(parsed.headline),
      summary: String(parsed.summary),
      actionItems: parsed.actionItems.slice(0, 4).map(String),
      disclaimer:
        'AI-assisted commentary grounded in your verified Codeforces data. Guidance is advisory, not guaranteed.',
      headlineAr: deterministic.headlineAr,
      summaryAr: deterministic.summaryAr,
      actionItemsAr: deterministic.actionItemsAr,
      disclaimerAr: deterministic.disclaimerAr,
    };
  } catch {
    return deterministic;
  }
}
