import { describe, expect, it } from 'vitest';
import {
  getTranslation,
  localizeChallengeStatus,
  localizeSessionStatus,
  localizeSessionTitle,
  localizeTier,
  localizeVerdict,
  TRANSLATIONS,
} from './translations';
import {
  buildAlgorithmicCoachInsight,
  localizePlanItemReason,
  localizePlanSummary,
  localizeTopicTag,
} from '@anodos/training';

function flattenKeys(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      Object.assign(out, flattenKeys(v as Record<string, unknown>, key));
    } else if (typeof v === 'string') {
      out[key] = v;
    }
  }
  return out;
}

function extractPlaceholders(str: string): string[] {
  return [...str.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]!).sort();
}

describe('ANODOS EN/AR Full Localization & Bilingual Coach Parity', () => {
  const enFlat = flattenKeys(TRANSLATIONS.en as unknown as Record<string, unknown>);
  const arFlat = flattenKeys(TRANSLATIONS.ar as unknown as Record<string, unknown>);

  it('maintains 100% key parity between English and Arabic dictionaries', () => {
    const enKeys = Object.keys(enFlat).sort();
    const arKeys = Object.keys(arFlat).sort();
    expect(arKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThan(200);
  });

  it('ensures every Arabic translation contains Arabic script (except brand/URL placeholders) and matching template params', () => {
    const allowedNonArabicKeys = new Set(['settings.cloudUrlPlaceholder']);
    for (const [key, enVal] of Object.entries(enFlat)) {
      const arVal = arFlat[key]!;
      expect(arVal.trim().length, `Empty Arabic translation for ${key}`).toBeGreaterThan(0);
      expect(extractPlaceholders(arVal), `Placeholder mismatch for ${key}`).toEqual(extractPlaceholders(enVal));
      if (!allowedNonArabicKeys.has(key)) {
        expect(/[\u0600-\u06FF]/.test(arVal), `Missing Arabic script in ${key}: "${arVal}"`).toBe(true);
      }
    }
  });

  it('supports template interpolation cleanly via getTranslation', () => {
    expect(getTranslation('ar', 'common.solvedCount', { n: 84 })).toBe('84 محلولة');
    expect(getTranslation('en', 'common.solvedCount', { n: 84 })).toBe('84 solved');
  });

  it('localizes verdicts, tiers, statuses, and core CP topics into Arabic', () => {
    expect(localizeVerdict('OK', 'ar')).toContain('مقبول');
    expect(localizeVerdict('WRONG_ANSWER', 'ar')).toContain('خاطئة');
    expect(localizeTier('gold', 'ar')).toBe('ذهبي');
    expect(localizeSessionTitle('30m Sprint','ar')).toBe('سباق 30 د');
    expect(localizeSessionTitle('My practice','ar')).toBe('My practice');
    expect(localizePlanItemReason('Your training target is 1450. This problem is rated 1500.',
      { itemType:'practice', problemRating:1500, tags:[] },'ar',tag=>tag)).toContain('1450');
    expect(localizeSessionStatus('active', 'ar')).toBe('نشطة');
    expect(localizeChallengeStatus('completed', 'ar')).toBe('مكتملة');
    expect(localizeTopicTag('dp', 'ar')).toContain('البرمجة الديناميكية');
    expect(localizeTopicTag('graphs', 'ar')).toBe('الرسوم البيانية');
  });

  it('generates complete bilingual Arabic Smart Coach narratives and stored plan rationales', () => {
    const insight = buildAlgorithmicCoachInsight({
      handle: 'alex_cp',
      currentRating: 1685,
      targetRating: 1900,
      uniqueSolvedCount: 42,
      currentStreak: 5,
      solvedThisWeek: 4,
      weeklyGoalTarget: 10,
      avgSolvedDifficulty: 1500,
      weakestTopics: ['dp', 'graphs'],
      strongestTopics: ['greedy'],
      upsolvedCount: 6,
    });
    expect(insight.headlineAr).toContain('البرمجة الديناميكية');
    expect(insight.summaryAr).toContain('1685');
    expect(insight.actionItemsAr?.length).toBeGreaterThanOrEqual(2);
    expect(insight.disclaimerAr).toContain('محلياً');

    const arSummary = localizePlanSummary(
      '6 curated problems across 5 training days (1 review, 2 stretch, target band 1300–1700).',
      {
        totalItems: 6,
        items: [
          { itemType: 'review', scheduledDate: '2026-11-16' },
          { itemType: 'stretch', scheduledDate: '2026-11-17' },
          { itemType: 'stretch', scheduledDate: '2026-11-18' },
          { itemType: 'mission', scheduledDate: '2026-11-19' },
          { itemType: 'mission', scheduledDate: '2026-11-20' },
          { itemType: 'mission', scheduledDate: '2026-11-20' },
        ],
      },
      'ar',
    );
    expect(arSummary).toContain('6 مسألة مختارة');
    expect(arSummary).toContain('1300–1700');

    const arReason = localizePlanItemReason(
      'Targets focus topic "dp" at rating 1500 (3 solved so far).',
      { itemType: 'mission', problemRating: 1500, tags: ['dp'] },
      'ar',
      localizeTopicTag,
    );
    expect(arReason).toContain('البرمجة الديناميكية');
    expect(arReason).toContain('1500');
  });
});

it('formats streak milestones and exposes the actual build label',()=>{
  for(const [n,text] of [[0,'ابدأ'],[1,'يوم واحد'],[2,'يومان'],[7,'7 أيام'],[143,'143 يوماً']] as const){
    expect(getTranslation('ar','calendar.longestStreakLine',{days:n})).toContain(n===0?'لتبدأ':text);
  }
  expect(getTranslation('en','settings.footerVersion',{version:'test (88)'})).toContain('test (88)');
});
