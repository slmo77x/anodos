export interface CodeforcesRankInfo {
  key: string;
  label: string;
  labelAr: string;
  minRating: number;
  maxRating: number | null;
  hexDark: string;
  hexLight: string;
}

export const CODEFORCES_RANKS: readonly CodeforcesRankInfo[] = [
  { key: 'unrated', label: 'Unrated', labelAr: 'غير مصنف', minRating: -Infinity, maxRating: 0, hexDark: '#94A3B8', hexLight: '#64748B' },
  { key: 'newbie', label: 'Newbie', labelAr: 'مبتدئ', minRating: 1, maxRating: 1199, hexDark: '#9CA3AF', hexLight: '#6B7280' },
  { key: 'pupil', label: 'Pupil', labelAr: 'متعلم', minRating: 1200, maxRating: 1399, hexDark: '#34D399', hexLight: '#059669' },
  { key: 'specialist', label: 'Specialist', labelAr: 'متخصص', minRating: 1400, maxRating: 1599, hexDark: '#22D3EE', hexLight: '#0891B2' },
  { key: 'expert', label: 'Expert', labelAr: 'خبير', minRating: 1600, maxRating: 1899, hexDark: '#60A5FA', hexLight: '#2563EB' },
  { key: 'candidate master', label: 'Candidate Master', labelAr: 'مرشح أستاذ', minRating: 1900, maxRating: 2099, hexDark: '#C084FC', hexLight: '#9333EA' },
  { key: 'master', label: 'Master', labelAr: 'أستاذ', minRating: 2100, maxRating: 2299, hexDark: '#FBBF24', hexLight: '#D97706' },
  { key: 'international master', label: 'International Master', labelAr: 'أستاذ دولي', minRating: 2300, maxRating: 2399, hexDark: '#F59E0B', hexLight: '#B45309' },
  { key: 'grandmaster', label: 'Grandmaster', labelAr: 'أستاذ كبير', minRating: 2400, maxRating: 2599, hexDark: '#F87171', hexLight: '#DC2626' },
  { key: 'international grandmaster', label: 'International Grandmaster', labelAr: 'أستاذ كبير دولي', minRating: 2600, maxRating: 2999, hexDark: '#EF4444', hexLight: '#B91C1C' },
  { key: 'legendary grandmaster', label: 'Legendary Grandmaster', labelAr: 'أستاذ كبير أسطوري', minRating: 3000, maxRating: 3999, hexDark: '#DC2626', hexLight: '#991B1B' },
  { key: 'tourist', label: 'Tourist', labelAr: 'Tourist', minRating: 4000, maxRating: null, hexDark: '#FB7185', hexLight: '#9F1239' },
] as const;

export function rankProgress(rating: number | null | undefined) {
  const current = getRankByRating(rating);
  if (rating == null || current.key === 'unrated' || current.maxRating === null) return null;
  const next = CODEFORCES_RANKS[CODEFORCES_RANKS.indexOf(current) + 1]!;
  return { next, remaining: next.minRating - rating,
    fraction: (rating - current.minRating) / (next.minRating - current.minRating) };
}

export function getRankByRating(rating: number | null | undefined): CodeforcesRankInfo {
  if (typeof rating !== 'number' || !Number.isFinite(rating) || rating <= 0) {
    return CODEFORCES_RANKS[0]!;
  }
  for (let i = CODEFORCES_RANKS.length - 1; i >= 1; i--) {
    const rank = CODEFORCES_RANKS[i]!;
    if (rating >= rank.minRating) {
      return rank;
    }
  }
  return CODEFORCES_RANKS[1]!;
}

export function getRankByOfficialName(officialRank: string | null | undefined, rating?: number | null): CodeforcesRankInfo {
  if (officialRank) {
    const normalized = officialRank.trim().toLowerCase();
    const matched = CODEFORCES_RANKS.find((r) => r.key === normalized);
    if (matched) return matched;
  }
  return getRankByRating(rating);
}

export type SkillDivision = 'foundation' | 'ascent' | 'vanguard' | 'apex' | 'olympus';

export interface DivisionInfo {
  key: SkillDivision;
  name: string;
  nameAr: string;
  minRating: number;
  maxRating: number | null;
}

export const SKILL_DIVISIONS: readonly DivisionInfo[] = [
  { key: 'foundation', name: 'Foundation Division', nameAr: 'قسم التأسيس', minRating: 0, maxRating: 1199 },
  { key: 'ascent', name: 'Ascent Division', nameAr: 'قسم الصعود', minRating: 1200, maxRating: 1599 },
  { key: 'vanguard', name: 'Vanguard Division', nameAr: 'قسم الطليعة', minRating: 1600, maxRating: 1899 },
  { key: 'apex', name: 'Apex Division', nameAr: 'قسم القمة', minRating: 1900, maxRating: 2199 },
  { key: 'olympus', name: 'Olympus Division', nameAr: 'قسم أوليمبوس', minRating: 2200, maxRating: null },
] as const;

export function getSkillDivision(rating: number | null | undefined): DivisionInfo {
  const safeRating = typeof rating === 'number' && Number.isFinite(rating) && rating > 0 ? rating : 0;
  for (let i = SKILL_DIVISIONS.length - 1; i >= 0; i--) {
    const div = SKILL_DIVISIONS[i]!;
    if (safeRating >= div.minRating) return div;
  }
  return SKILL_DIVISIONS[0]!;
}
