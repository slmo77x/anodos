import React from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { useTheme } from '../providers/ThemeProvider';

const TIER_STYLES = {
  bronze: {
    rimDark: '#C98A5B',
    rimLight: '#9C5C33',
    fillDark: '#1E1713',
    fillLight: '#F7EFE7',
    innerDark: '#E0A374',
    innerLight: '#8E5028',
    accentDark: '#E08E52',
    accentLight: '#B85A26',
  },
  silver: {
    rimDark: '#9CA6B2',
    rimLight: '#636B75',
    fillDark: '#161B20',
    fillLight: '#EFECE6',
    innerDark: '#D2D8DF',
    innerLight: '#3B434D',
    accentDark: '#63B3DF',
    accentLight: '#1E6387',
  },
  gold: {
    rimDark: '#E08E52',
    rimLight: '#B85A26',
    fillDark: '#201812',
    fillLight: '#FBF1E8',
    innerDark: '#E8A838',
    innerLight: '#9A481C',
    accentDark: '#2CC5A8',
    accentLight: '#0E7463',
  },
  obsidian: {
    rimDark: '#2CC5A8',
    rimLight: '#0E7463',
    fillDark: '#101918',
    fillLight: '#E8F4F1',
    innerDark: '#49DFC2',
    innerLight: '#0A5C4E',
    accentDark: '#E08E52',
    accentLight: '#B85A26',
  },
} as const;

export function AchievementBadgeIcon({
  category,
  code,
  tier,
  unlocked,
  size = 48,
}: {
  category: string;
  code?: string;
  tier: 'bronze' | 'silver' | 'gold' | 'obsidian';
  unlocked: boolean;
  size?: number;
}) {
  const { theme } = useTheme();
  const isLight = theme.mode === 'light';
  const t = TIER_STYLES[tier];

  const rim = unlocked ? (tier === 'obsidian' ? theme.colors.brandPrimary : isLight ? t.rimLight : t.rimDark) : theme.colors.borderStrong;
  const fill = unlocked ? theme.colors.heroSurface : theme.colors.surfaceSubtle;
  const inner = unlocked ? (isLight ? t.innerLight : t.innerDark) : isLight ? '#8A939E' : '#535D68';
  const accent = unlocked ? theme.colors.brandSecondary : theme.colors.textMuted;
  const topic = code?.startsWith('topic_100_') ? Number(code.slice(10)) + 1 : 1;

  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" accessibilityLabel={`${category} ${tier} crest`}>
      <Path
        d="M32 4C39 10 48 12 56 13V31C56 44 46 54 32 60C18 54 8 44 8 31V13C16 12 25 10 32 4Z"
        fill={fill}
        stroke={rim}
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      {/* Category Flat Geometric Insignia */}
      {category === 'consistency' ? (
        <>
          <Rect x="16" y="38" width="8" height="8" rx="2" fill={inner} />
          <Rect x="28" y="28" width="8" height="18" rx="2" fill={inner} fillOpacity="0.88" />
          <Rect x="40" y="18" width="8" height="28" rx="2" fill={accent} />
        </>
      ) : category === 'solving' ? (
        <>
          <Path
            d="M 18 42 L 32 42 L 32 32 L 44 32 L 44 20"
            fill="none"
            stroke={inner}
            strokeWidth="4.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Circle cx="44" cy="20" r="4" fill={accent} />
        </>
      ) : category === 'difficulty' ? (
        <>
          <Rect x="17" y="40" width="30" height="5" rx="2" fill={inner} />
          <Rect x="21" y="30" width="22" height="5" rx="2" fill={inner} fillOpacity="0.85" />
          <Rect x="25" y="20" width="14" height="5" rx="2" fill={accent} />
        </>
      ) : category === 'topics' ? (
        <>
          <Circle cx="32" cy="31" r="3.5" fill={accent} />
          {Array.from({length:6}, (_,i) => {
            const angle = i * Math.PI / 3 - Math.PI / 2;
            const x = 32 + 14 * Math.cos(angle);
            const y = 31 + 14 * Math.sin(angle);
            return (topic & (1 << i)) ? <React.Fragment key={i}>
              <Path d={`M32 31 L${x} ${y}`} stroke={inner} strokeWidth="2" />
              <Circle cx={x} cy={y} r="3" fill={accent} />
            </React.Fragment> : <Circle key={i} cx={x} cy={y} r="1.5" fill={inner} />;
          })}
        </>
      ) : category === 'contests' ? (
        <>
          <Rect x="18" y="20" width="28" height="24" rx="4" fill="none" stroke={inner} strokeWidth="2.8" />
          <Path d="M 24 34 L 30 34 L 30 28 L 40 28" fill="none" stroke={accent} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : category === 'records' ? (
        <>
          <Path
            d="M 17 42 L 26 32 L 34 36 L 46 21"
            fill="none"
            stroke={inner}
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Circle cx="46" cy="21" r="3.8" fill={accent} />
        </>
      ) : (
        <>
          <Circle cx="25" cy="32" r="7.2" fill="none" stroke={inner} strokeWidth="2.8" />
          <Circle cx="39" cy="32" r="7.2" fill="none" stroke={accent} strokeWidth="2.8" />
        </>
      )}
    </Svg>
  );
}
