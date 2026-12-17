/**
 * ANODOS Brand Design Tokens v3.0
 * Aesthetic Direction: "Obsidian Ink, Alabaster Paper & Verdigris Lattice"
 * Original identity built around calm intellectual precision, architectural contrast,
 * flat solid geometry, and color-blind-safe telemetry.
 */
export const PALETTE = {
  // Obsidian Ink Foundations (Dark)
  inkCanvas950: '#0B0D0F',
  inkSurface900: '#121519',
  inkElevated850: '#181C22',
  inkSubtle800: '#1F252D',
  inkLine700: '#2A323B',
  inkLine600: '#39434F',

  // Warm Alabaster Paper Foundations (Light)
  alabaster50: '#F5F3EE',
  paper0: '#FDFCFA',
  paper100: '#ECE8DF',
  paper200: '#DDD8CC',
  paper300: '#C8C1B2',

  // Mineral Verdigris (Signature Brand Primary)
  verdigris700: '#0A5C4E',
  verdigris600: '#0E7463',
  verdigris500: '#189681',
  verdigris400: '#2CC5A8',
  verdigris300: '#49DFC2',

  // Sandstone Terracotta (Summit & Milestone Secondary)
  terracotta700: '#9A481C',
  terracotta600: '#B85A26',
  terracotta500: '#D4763E',
  terracotta400: '#E08E52',
  terracotta300: '#F0AE7B',

  // Instrument Slate Blue (Secondary Telemetry Series)
  slateBlue600: '#1E6387',
  slateBlue400: '#63B3DF',

  // Neutral Ink Scale
  charcoal950: '#14171A',
  charcoal800: '#24292F',
  charcoal600: '#4A525C',
  charcoal500: '#646D78',
  charcoal400: '#8A939E',
  charcoal200: '#C9CED4',
  parchment50: '#F2F1EC',

  // Color-Blind-Safe Verdict & Semantic Signals
  emerald600: '#0F7B58',
  emerald400: '#2EC492',
  vermilion600: '#C0392B',
  vermilion400: '#F06A5B',
  ochre600: '#B06A09',
  ochre400: '#E8A838',
  indigo600: '#5C4BB8',
  indigo400: '#9B8CF2',
  steel600: '#35668C',
  steel400: '#6FA9D6',

  // Backward-compatible aliases (mapped cleanly to v3 neutrals/accents)
  obsidian950: '#0B0D0F',
  obsidian900: '#121519',
  midnight850: '#181C22',
  midnight800: '#1F252D',
  marble0: '#FDFCFA',
  ink950: '#14171A',
  ink50: '#F2F1EC',
} as const;

export interface AnodosTheme {
  mode: 'dark' | 'light';
  colors: {
    canvas: string;
    surface: string;
    surfaceElevated: string;
    surfaceSubtle: string;
    heroSurface: string;
    heroBorder: string;
    goldSurface: string;
    goldBorder: string;
    border: string;
    borderStrong: string;
    divider: string;
    skeletonBase: string;
    skeletonHighlight: string;
    overlayScrim: string;
    textPrimary: string;
    textSecondary: string;
    textMuted: string;
    textOnAccent: string;
    accentPrimary: string;
    accentPrimaryMuted: string;
    accentAzure: string;
    accentCyan: string;
    accentGold: string;
    accentGoldMuted: string;
    accentBronze: string;
    brandPrimary: string;
    brandSecondary: string;
    focusRing: string;
    success: string;
    successMuted: string;
    warning: string;
    warningMuted: string;
    danger: string;
    dangerMuted: string;
    verdictAc: string;
    verdictWa: string;
    verdictTle: string;
    verdictMle: string;
    verdictRe: string;
    verdictCe: string;
    verdictPending: string;
    tabBarBg: string;
    tabBarBorder: string;
    chartGrid: string;
    chartAxis: string;
    chartLine: string;
    chartAreaStart: string;
    chartAreaEnd: string;
    chartSeries: readonly [string, string, string, string, string];
    heatmap: readonly [string, string, string, string, string];
  };
}

export const DARK_THEME: AnodosTheme = {
  mode: 'dark',
  colors: {
    canvas: PALETTE.inkCanvas950,
    surface: PALETTE.inkSurface900,
    surfaceElevated: PALETTE.inkElevated850,
    surfaceSubtle: PALETTE.inkSubtle800,
    heroSurface: '#141A1D',
    heroBorder: 'rgba(44, 197, 168, 0.26)',
    goldSurface: 'rgba(224, 142, 82, 0.09)',
    goldBorder: 'rgba(224, 142, 82, 0.34)',
    border: 'rgba(242, 241, 236, 0.09)',
    borderStrong: 'rgba(242, 241, 236, 0.18)',
    divider: 'rgba(242, 241, 236, 0.07)',
    skeletonBase: '#171C21',
    skeletonHighlight: '#222931',
    overlayScrim: 'rgba(6, 8, 10, 0.82)',
    textPrimary: PALETTE.parchment50,
    textSecondary: '#B2B8C0',
    textMuted: '#838C96',
    textOnAccent: '#071714',
    accentPrimary: PALETTE.verdigris400,
    accentPrimaryMuted: 'rgba(44, 197, 168, 0.14)',
    accentAzure: PALETTE.verdigris400,
    accentCyan: PALETTE.slateBlue400,
    accentGold: PALETTE.terracotta400,
    accentGoldMuted: 'rgba(224, 142, 82, 0.14)',
    accentBronze: '#C98A5B',
    brandPrimary: PALETTE.verdigris400,
    brandSecondary: PALETTE.terracotta400,
    focusRing: PALETTE.verdigris300,
    success: PALETTE.emerald400,
    successMuted: 'rgba(46, 196, 146, 0.14)',
    warning: PALETTE.ochre400,
    warningMuted: 'rgba(232, 168, 56, 0.14)',
    danger: PALETTE.vermilion400,
    dangerMuted: 'rgba(240, 106, 91, 0.14)',
    verdictAc: PALETTE.emerald400,
    verdictWa: PALETTE.vermilion400,
    verdictTle: PALETTE.ochre400,
    verdictMle: PALETTE.indigo400,
    verdictRe: PALETTE.steel400,
    verdictCe: '#9FA7B2',
    verdictPending: '#73B9D7',
    tabBarBg: '#0E1114',
    tabBarBorder: 'rgba(242, 241, 236, 0.09)',
    chartGrid: 'rgba(242, 241, 236, 0.08)',
    chartAxis: '#838C96',
    chartLine: PALETTE.verdigris400,
    chartAreaStart: 'rgba(44, 197, 168, 0.24)',
    chartAreaEnd: 'rgba(44, 197, 168, 0.01)',
    chartSeries: [
      PALETTE.verdigris400,
      PALETTE.terracotta400,
      PALETTE.slateBlue400,
      PALETTE.indigo400,
      PALETTE.ochre400,
    ],
    heatmap: ['#1A2026', '#16453E', '#197062', '#2CC5A8', '#E08E52'],
  },
};

export const LIGHT_THEME: AnodosTheme = {
  mode: 'light',
  colors: {
    canvas: PALETTE.alabaster50,
    surface: PALETTE.paper0,
    surfaceElevated: '#F8F6F1',
    surfaceSubtle: PALETTE.paper100,
    heroSurface: '#FDFCFA',
    heroBorder: 'rgba(14, 116, 99, 0.22)',
    goldSurface: 'rgba(184, 90, 38, 0.07)',
    goldBorder: 'rgba(184, 90, 38, 0.28)',
    border: 'rgba(20, 23, 26, 0.09)',
    borderStrong: 'rgba(20, 23, 26, 0.17)',
    divider: 'rgba(20, 23, 26, 0.07)',
    skeletonBase: '#E9E5DC',
    skeletonHighlight: '#F4F1EA',
    overlayScrim: 'rgba(20, 23, 26, 0.46)',
    textPrimary: PALETTE.charcoal950,
    textSecondary: PALETTE.charcoal600,
    textMuted: '#636B75',
    textOnAccent: '#FFFFFF',
    accentPrimary: PALETTE.verdigris600,
    accentPrimaryMuted: 'rgba(14, 116, 99, 0.10)',
    accentAzure: PALETTE.verdigris600,
    accentCyan: PALETTE.slateBlue600,
    accentGold: PALETTE.terracotta600,
    accentGoldMuted: 'rgba(184, 90, 38, 0.10)',
    accentBronze: '#9C5C33',
    brandPrimary: PALETTE.verdigris600,
    brandSecondary: PALETTE.terracotta600,
    focusRing: PALETTE.verdigris700,
    success: PALETTE.emerald600,
    successMuted: 'rgba(15, 123, 88, 0.10)',
    warning: PALETTE.ochre600,
    warningMuted: 'rgba(176, 106, 9, 0.10)',
    danger: PALETTE.vermilion600,
    dangerMuted: 'rgba(192, 57, 43, 0.10)',
    verdictAc: PALETTE.emerald600,
    verdictWa: PALETTE.vermilion600,
    verdictTle: PALETTE.ochre600,
    verdictMle: PALETTE.indigo600,
    verdictRe: PALETTE.steel600,
    verdictCe: '#5E6670',
    verdictPending: '#1E6F96',
    tabBarBg: '#FDFCFA',
    tabBarBorder: 'rgba(20, 23, 26, 0.09)',
    chartGrid: 'rgba(20, 23, 26, 0.08)',
    chartAxis: '#636B75',
    chartLine: PALETTE.verdigris600,
    chartAreaStart: 'rgba(14, 116, 99, 0.18)',
    chartAreaEnd: 'rgba(14, 116, 99, 0.01)',
    chartSeries: [
      PALETTE.verdigris600,
      PALETTE.terracotta600,
      PALETTE.slateBlue600,
      PALETTE.indigo600,
      PALETTE.ochre600,
    ],
    heatmap: ['#E8E4DA', '#B6DDD4', '#5FB5A3', '#0E7463', '#B85A26'],
  },
};

export type Spectrum = 'focus' | 'contest';
export type SpectrumPreference = 'auto' | Spectrum;

const FOCUS_DARK: AnodosTheme = {
  mode: 'dark',
  colors: {
    ...DARK_THEME.colors,
    canvas: '#0D0D18', surface: '#16162A', surfaceElevated: '#1C1D34', surfaceSubtle: '#232542',
    heroSurface: '#181831', heroBorder: '#393861', tabBarBg: '#121222',
    textPrimary: '#F5F3FF', textSecondary: '#C2BFDA', textMuted: '#A5A6BA', textOnAccent: '#101126',
    brandPrimary: '#A6B8FF', brandSecondary: '#C4A5FF', focusRing: '#A6B8FF',
    accentPrimary: '#A6B8FF', accentPrimaryMuted: '#2B345F', accentAzure: '#A6B8FF', accentCyan: '#67DDE9',
    chartLine: '#A6B8FF', chartAreaStart: 'rgba(125, 146, 255, 0.29)', chartAreaEnd: 'rgba(125, 146, 255, 0.01)',
    chartSeries: ['#A6B8FF', '#DBA9FB', '#67DDE9', '#F0BD7C', '#95D9B4'],
    heatmap: ['#22243A', '#343466', '#5259A1', '#8298F7', '#C2A3FF'],
  },
};

const FOCUS_LIGHT: AnodosTheme = {
  mode: 'light',
  colors: {
    ...LIGHT_THEME.colors,
    canvas: '#F4F4FC', surface: '#FFFFFF', surfaceElevated: '#F8F8FF', surfaceSubtle: '#E8EAF8',
    heroSurface: '#F0F0FF', heroBorder: '#D5D8F6', tabBarBg: '#FCFCFF',
    textPrimary: '#181831', textSecondary: '#444562', textMuted: '#5E607D', textOnAccent: '#FFFFFF',
    brandPrimary: '#304DBD', brandSecondary: '#6741AC', focusRing: '#304DBD',
    accentPrimary: '#304DBD', accentPrimaryMuted: '#E2E7FF', accentAzure: '#304DBD', accentCyan: '#126471',
    chartLine: '#304DBD', chartAreaStart: 'rgba(65, 105, 255, 0.18)', chartAreaEnd: 'rgba(65, 105, 255, 0.01)',
    chartSeries: ['#304DBD', '#6741AC', '#126471', '#88501F', '#317052'],
    heatmap: ['#E7E9F6', '#C9CFF6', '#9EA8EE', '#6673D5', '#492C9D'],
  },
};

const CONTEST_DARK: AnodosTheme = {
  mode: 'dark',
  colors: {
    ...DARK_THEME.colors,
    canvas: '#150D13', surface: '#21141C', surfaceElevated: '#2B1822', surfaceSubtle: '#37202B',
    heroSurface: '#2E1723', heroBorder: '#733546', tabBarBg: '#1B1018',
    textPrimary: '#FFF4F0', textSecondary: '#E5C8CB', textMuted: '#BDA4AE', textOnAccent: '#250C19',
    brandPrimary: '#FF717A', brandSecondary: '#FFAA46', focusRing: '#FF717A',
    accentPrimary: '#FF717A', accentPrimaryMuted: '#482532', accentAzure: '#FFA978', accentCyan: '#A6C8F1',
    chartLine: '#FF717A', chartAreaStart: 'rgba(255, 48, 63, 0.26)', chartAreaEnd: 'rgba(255, 48, 63, 0.01)',
    chartSeries: ['#FF717A', '#FFAA46', '#A6C8F1', '#C7A2F2', '#90D4AC'],
    heatmap: ['#2D1C25', '#61253F', '#9E3150', '#E54C64', '#FFAA46'],
  },
};

const CONTEST_LIGHT: AnodosTheme = {
  mode: 'light',
  colors: {
    ...LIGHT_THEME.colors,
    canvas: '#FFF5F3', surface: '#FFFFFF', surfaceElevated: '#FFF9F7', surfaceSubtle: '#F9E7E8',
    heroSurface: '#FFECEB', heroBorder: '#EAB8C0', tabBarBg: '#FFF9F7',
    textPrimary: '#2F101E', textSecondary: '#614350', textMuted: '#765766', textOnAccent: '#FFFFFF',
    brandPrimary: '#A71438', brandSecondary: '#97401C', focusRing: '#A71438',
    accentPrimary: '#A71438', accentPrimaryMuted: '#FADCE1', accentAzure: '#A71438', accentCyan: '#315D7E',
    chartLine: '#BC1D43', chartAreaStart: 'rgba(188, 29, 67, 0.20)', chartAreaEnd: 'rgba(188, 29, 67, 0.01)',
    chartSeries: ['#A71438', '#9A471F', '#315D7E', '#77508F', '#327255'],
    heatmap: ['#F9E3E7', '#F3BEC5', '#E88498', '#CF4E67', '#A71438'],
  },
};

export const SPECTRUM_THEMES = {
  focus: { dark: FOCUS_DARK, light: FOCUS_LIGHT },
  contest: { dark: CONTEST_DARK, light: CONTEST_LIGHT },
} satisfies Record<Spectrum, Record<AnodosTheme['mode'], AnodosTheme>>;

export const SPACING = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  section: 40,
} as const;

export const RADII = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
  pill: 9999,
} as const;

export const SHADOWS = {
  dark: {
    card: {
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.24,
      shadowRadius: 12,
      elevation: 2,
    },
    hero: {
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.36,
      shadowRadius: 20,
      elevation: 5,
    },
  },
  light: {
    card: {
      shadowColor: '#14171A',
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: 0.045,
      shadowRadius: 10,
      elevation: 2,
    },
    hero: {
      shadowColor: '#14171A',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.075,
      shadowRadius: 18,
      elevation: 4,
    },
  },
} as const;

export const ICON_SIZES = {
  xs: 14,
  sm: 16,
  md: 18,
  lg: 22,
  xl: 28,
} as const;

export const TYPOGRAPHY = {
  displayHero: { fontSize: 36, lineHeight: 44, fontWeight: '700' as const, letterSpacing: -0.7 },
  display: { fontSize: 30, lineHeight: 38, fontWeight: '700' as const, letterSpacing: -0.5 },
  h1: { fontSize: 24, lineHeight: 32, fontWeight: '700' as const, letterSpacing: -0.35 },
  h2: { fontSize: 19, lineHeight: 27, fontWeight: '700' as const, letterSpacing: -0.2 },
  h3: { fontSize: 16, lineHeight: 24, fontWeight: '600' as const, letterSpacing: 0 },
  body: { fontSize: 14, lineHeight: 22, fontWeight: '400' as const, letterSpacing: 0 },
  bodyStrong: { fontSize: 14, lineHeight: 22, fontWeight: '600' as const, letterSpacing: 0 },
  caption: { fontSize: 12.5, lineHeight: 19, fontWeight: '500' as const, letterSpacing: 0.05 },
  micro: { fontSize: 11, lineHeight: 16, fontWeight: '600' as const, letterSpacing: 0.2 },
  overline: { fontSize: 10.5, lineHeight: 15, fontWeight: '700' as const, letterSpacing: 0.85 },
  metricLg: { fontSize: 30, lineHeight: 36, fontWeight: '700' as const, letterSpacing: -0.5 },
  metricMd: { fontSize: 21, lineHeight: 26, fontWeight: '700' as const, letterSpacing: -0.25 },
} as const;

export const MOTION = {
  durationFast: 140,
  durationNormal: 220,
  durationSlow: 380,
  splashDuration: 420,
  spring: { damping: 24, stiffness: 240, mass: 0.9 },
  reducedDuration: 0,
} as const;

export const ACCESSIBILITY = {
  minTouchTarget: 44,
} as const;
