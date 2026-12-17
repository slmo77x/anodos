import {useAuth} from '../providers/AuthProvider';
import React, { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Info,
  RefreshCw,
  WifiOff,
  X,
} from 'lucide-react-native';
import { ACCESSIBILITY, RADII, SHADOWS, SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import type { DataFreshnessMeta } from '@anodos/shared';
import { useTheme } from '../providers/ThemeProvider';
import { useI18n } from '../providers/I18nProvider';

export type CardVariant = 'default' | 'elevated' | 'hero' | 'gold' | 'subtle';

export function SurfaceCard({
  children,
  style,
  elevated = false,
  variant,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
  elevated?: boolean;
  variant?: CardVariant;
}) {
  const { theme } = useTheme();
  const resolved: CardVariant = variant ?? (elevated ? 'elevated' : 'default');
  const shadow = theme.mode === 'dark' ? SHADOWS.dark : SHADOWS.light;

  const bg =
    resolved === 'hero'
      ? theme.colors.heroSurface
      : resolved === 'gold'
        ? theme.colors.goldSurface
        : resolved === 'elevated'
          ? theme.colors.surfaceElevated
          : resolved === 'subtle'
            ? theme.colors.surfaceSubtle
            : theme.colors.surface;

  const borderColor =
    resolved === 'hero'
      ? theme.colors.heroBorder
      : resolved === 'gold'
        ? theme.colors.goldBorder
        : theme.colors.border;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: bg,
          borderColor,
        },
        resolved === 'hero' ? shadow.hero : resolved !== 'subtle' ? shadow.card : null,
        style,
      ]}
    >
      {children}
    </View>
  );
}

export type PillTone = 'accent' | 'gold' | 'cyan' | 'success' | 'warning' | 'danger' | 'neutral';

export function PillBadge({
  label,
  tone = 'neutral',
  icon,
}: {
  label: string;
  tone?: PillTone;
  icon?: React.ReactNode;
}) {
  const { theme } = useTheme();
  const { rtlRow, isRTL } = useI18n();

  const palette = {
    accent: { bg: theme.colors.accentPrimaryMuted, fg: theme.colors.accentAzure, bd: theme.colors.heroBorder },
    gold: { bg: theme.colors.accentGoldMuted, fg: theme.colors.accentGold, bd: theme.colors.goldBorder },
    cyan: { bg: theme.colors.accentPrimaryMuted, fg: theme.colors.accentCyan, bd: theme.colors.border },
    success: { bg: theme.colors.successMuted, fg: theme.colors.success, bd: theme.colors.border },
    warning: { bg: theme.colors.warningMuted, fg: theme.colors.warning, bd: theme.colors.border },
    danger: { bg: theme.colors.dangerMuted, fg: theme.colors.danger, bd: theme.colors.border },
    neutral: { bg: theme.colors.surfaceSubtle, fg: theme.colors.textSecondary, bd: theme.colors.border },
  }[tone];

  return (
    <View
      style={[
        styles.pillBadge,
        rtlRow,
        { backgroundColor: palette.bg, borderColor: palette.bd },
      ]}
    >
      {icon}
      <Text
        style={[
          styles.pillBadgeText,
          { color: palette.fg, letterSpacing: isRTL ? 0 : 0.4 },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </View>
  );
}

export function StatTile({
  label,
  value,
  accentColor,
  sublabel,
}: {
  label: string;
  value: string;
  accentColor?: string;
  sublabel?: string;
}) {
  const { theme } = useTheme();
  const { isRTL, rtlText } = useI18n();
  return (
    <View
      style={[
        styles.statTile,
        { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
      ]}
    >
      <Text
        style={[
          styles.statLabel,
          {
            color: theme.colors.textMuted,
            textTransform: isRTL ? 'none' : 'uppercase',
            letterSpacing: isRTL ? 0 : 0.4,
          },
          rtlText,
        ]}
        numberOfLines={2}
      >
        {label}
      </Text>
      <Text
        style={[
          styles.statValue,
          { color: accentColor ?? theme.colors.textPrimary, fontVariant: ['tabular-nums'] },
          rtlText,
        ]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.82}
      >
        {value}
      </Text>
      {sublabel ? (
        <Text style={[styles.statSub, { color: theme.colors.textSecondary }, rtlText]} numberOfLines={1}>
          {sublabel}
        </Text>
      ) : null}
    </View>
  );
}

export function SectionHeader({
  title,
  subtitle,
  actionLabel,
  onAction,
  showChevron = true,
}: {
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
  showChevron?: boolean;
}) {
  const { theme } = useTheme();
  const { isRTL, rtlRow, rtlText } = useI18n();
  const Chevron = isRTL ? ChevronLeft : ChevronRight;

  return (
    <View style={[styles.sectionHeader, rtlRow]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.sectionTitle, { color: theme.colors.textPrimary }, rtlText]}>{title}</Text>
        {subtitle ? (
          <Text style={[styles.sectionSub, { color: theme.colors.textMuted }, rtlText]}>{subtitle}</Text>
        ) : null}
      </View>
      {actionLabel && onAction ? (
        <Pressable
          accessibilityRole="button"
          onPress={onAction}
          style={({ pressed }) => [styles.sectionActionBtn, rtlRow, pressed && { opacity: 0.7 }]}
        >
          <Text style={[styles.sectionActionText, { color: theme.colors.accentAzure }]}>{actionLabel}</Text>
          {showChevron ? <Chevron size={14} color={theme.colors.accentAzure} /> : null}
        </Pressable>
      ) : null}
    </View>
  );
}

export function ScreenHeader({
  title,
  subtitle,
  onBack,
  rightSlot,
}: {
  title: string;
  subtitle?: string;
  onBack: () => void;
  rightSlot?: React.ReactNode;
}) {
  const { theme } = useTheme();
  const { t, isRTL, rtlRow, rtlText } = useI18n();
  const BackIcon = isRTL ? ArrowRight : ArrowLeft;

  return (
    <View style={[styles.screenHeader, rtlRow]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('common.back')}
        onPress={onBack}
        style={({ pressed }) => [
          styles.backBtn,
          { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
          pressed && { opacity: 0.75 },
        ]}
      >
        <BackIcon size={18} color={theme.colors.textPrimary} />
      </Pressable>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.screenTitle, { color: theme.colors.textPrimary }, rtlText]} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.screenSub, { color: theme.colors.textMuted }, rtlText]} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {rightSlot}
    </View>
  );
}

export function ActionButton({
  label,
  onPress,
  variant = 'primary',
  icon,
  trailingIcon,
  loading = false,
  disabled = false,
  wrapLabel = false,
  testID,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'gold' | 'ghost' | 'danger';
  icon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
  loading?: boolean;
  disabled?: boolean;
  wrapLabel?: boolean;
  testID?: string;
  style?: ViewStyle;
}) {
  const { theme } = useTheme();
  const { rtlRow } = useI18n();

  const spec = {
    primary: {
      bg: theme.colors.accentPrimary,
      fg: theme.colors.textOnAccent,
      bd: theme.colors.accentPrimary,
    },
    secondary: {
      bg: theme.colors.surfaceElevated,
      fg: theme.colors.accentAzure,
      bd: theme.colors.heroBorder,
    },
    gold: {
      bg: theme.colors.accentGoldMuted,
      fg: theme.colors.accentGold,
      bd: theme.colors.goldBorder,
    },
    ghost: {
      bg: theme.colors.surface,
      fg: theme.colors.textPrimary,
      bd: theme.colors.borderStrong,
    },
    danger: {
      bg: theme.colors.dangerMuted,
      fg: theme.colors.danger,
      bd: theme.colors.danger,
    },
  }[variant];

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionBtn,
        rtlRow,
        {
          backgroundColor: spec.bg,
          borderColor: spec.bd,
          opacity: disabled ? 0.5 : pressed ? 0.84 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={spec.fg} />
      ) : (
        <>
          {icon}
          <Text
            style={[styles.actionBtnLabel, { color: spec.fg }, wrapLabel && styles.wrappedActionLabel]}
            numberOfLines={wrapLabel ? undefined : 1}
          >
            {label}
          </Text>
          {trailingIcon}
        </>
      )}
    </Pressable>
  );
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ key: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
}) {
  const { theme } = useTheme();
  const { rtlRow } = useI18n();
  return (
    <View
      style={[
        styles.segmentTrack,
        rtlRow,
        { backgroundColor: theme.colors.surfaceSubtle, borderColor: theme.colors.border },
      ]}
    >
      {options.map((opt) => {
        const active = opt.key === value;
        return (
          <Pressable
            key={opt.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(opt.key)}
            style={({ pressed }) => [
              styles.segmentBtn,
              active && {
                backgroundColor: theme.colors.accentPrimary,
              },
              !active && pressed && { opacity: 0.72 },
            ]}
          >
            <Text
              style={[
                styles.segmentLabel,
                { color: active ? theme.colors.textOnAccent : theme.colors.textSecondary },
              ]}
              numberOfLines={opt.label.includes(' ') ? 2 : 1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ToastBanner({
  message,
  tone = 'info',
  onDismiss,
}: {
  message: string;
  tone?: 'info' | 'success' | 'warning' | 'danger';
  onDismiss?: () => void;
}) {
  const { theme } = useTheme();
  const { rtlRow, rtlText } = useI18n();

  const palette = {
    info: { bg: theme.colors.accentPrimaryMuted, fg: theme.colors.accentAzure, bd: theme.colors.heroBorder, Icon: Info },
    success: { bg: theme.colors.successMuted, fg: theme.colors.success, bd: theme.colors.success, Icon: CheckCircle2 },
    warning: { bg: theme.colors.warningMuted, fg: theme.colors.warning, bd: theme.colors.warning, Icon: AlertTriangle },
    danger: { bg: theme.colors.dangerMuted, fg: theme.colors.danger, bd: theme.colors.danger, Icon: AlertTriangle },
  }[tone];
  const Icon = palette.Icon;

  return (
    <View
      accessibilityRole="alert"
      style={[styles.toastBar, rtlRow, { backgroundColor: palette.bg, borderColor: palette.bd }]}
    >
      <Icon size={15} color={palette.fg} />
      <Text style={[styles.toastText, { color: palette.fg }, rtlText]}>{message}</Text>
      {onDismiss ? (
        <Pressable accessibilityRole="button" onPress={onDismiss} hitSlop={10}>
          <X size={14} color={palette.fg} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function FreshnessBanner({
  freshness,
  isOffline,
  refreshing,
  onRefresh,
}: {
  freshness?: (DataFreshnessMeta & { syncSource?: string }) | null;
  isOffline?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  const { theme } = useTheme();
  const { t, rtlRow, rtlText } = useI18n();

  const {timezone}=useAuth();
  const {locale}=useI18n();
  const sourceTag =
    freshness?.syncSource === 'direct'
      ? t('common.sourceDirect')
      : freshness?.syncSource === 'relay'
        ? t('common.sourceRelay')
        : freshness?.syncSource === 'cache'
          ? t('common.sourceLocal')
          : null;

  const timeStr = freshness?.lastSyncedAt
    ? new Intl.DateTimeFormat(locale==='ar'?'ar-u-nu-latn':'en',{ timeZone:timezone, hour:'2-digit',minute:'2-digit',
        ...(freshness.isStale ? {day:'numeric',month:'short'} : {}) }).format(new Date(freshness.lastSyncedAt))
    : null;

  const syncedLabel = timeStr
    ? `${sourceTag ? `${sourceTag} · ` : ''}${t('common.lastSynced')}: ${timeStr}`
    : t('common.neverSynced');

  const isWarning = Boolean(isOffline || freshness?.isStale);

  return (
    <View
      style={[
        styles.freshBar,
        rtlRow,
        {
          backgroundColor: isWarning ? theme.colors.warningMuted : theme.colors.surface,
          borderColor: isWarning ? theme.colors.warning : theme.colors.border,
        },
      ]}
    >
      <View style={[styles.freshLeft, rtlRow]}>
        {isOffline ? (
          <WifiOff size={14} color={theme.colors.warning} />
        ) : freshness?.isStale ? (
          <AlertTriangle size={14} color={theme.colors.warning} />
        ) : (
          <View style={[styles.liveDot, { backgroundColor: theme.colors.success }]} />
        )}
        <Text
          style={[
            styles.freshText,
            { color: isWarning ? theme.colors.warning : theme.colors.textSecondary },
            rtlText,
          ]}
          numberOfLines={1}
        >
          {isOffline
            ? t('common.offline')
            : freshness?.isStale
              ? `${t('common.staleData')} · ${syncedLabel}`
              : syncedLabel}
        </Text>
      </View>
      {onRefresh ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.refresh')}
          disabled={refreshing}
          onPress={onRefresh}
          style={({ pressed }) => [
            styles.refreshBtn,
            rtlRow,
            { backgroundColor: theme.colors.accentPrimaryMuted },
            pressed && { opacity: 0.72 },
          ]}
        >
          <RefreshCw size={12} color={theme.colors.accentAzure} />
          <Text style={[styles.refreshText, { color: theme.colors.accentAzure }]}>
            {refreshing ? '...' : t('common.refresh')}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  const { theme } = useTheme();
  const { t, rtlRow, rtlText } = useI18n();
  return (
    <View
      accessibilityRole="alert"
      style={[styles.errCard, rtlRow, { backgroundColor: theme.colors.dangerMuted, borderColor: theme.colors.danger }]}
    >
      <AlertTriangle size={16} color={theme.colors.danger} />
      <Text style={[styles.errText, { color: theme.colors.danger }, rtlText]}>{message}</Text>
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          onPress={onRetry}
          style={[styles.retryBtn, { backgroundColor: theme.colors.danger }]}
        >
          <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 12 }}>{t('common.retry')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function EmptyState({
  title,
  subtitle,
  icon,
  actionLabel,
  onAction,
}: {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={[styles.emptyBox, { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border }]}>
      {icon ? (
        <View style={[styles.emptyIconWrap, { backgroundColor: theme.colors.accentPrimaryMuted }]}>
          {icon}
        </View>
      ) : null}
      <Text style={[styles.emptyTitle, { color: theme.colors.textPrimary }]}>{title}</Text>
      {subtitle ? (
        <Text style={[styles.emptySub, { color: theme.colors.textSecondary }]}>{subtitle}</Text>
      ) : null}
      {actionLabel && onAction ? (
        <ActionButton label={actionLabel} onPress={onAction} variant="secondary" style={{ marginTop: SPACING.sm }} />
      ) : null}
    </View>
  );
}

export function SkeletonBlock({
  height = 18,
  width = '100%',
  radius = RADII.sm,
  style,
}: {
  height?: number;
  width?: number | `${number}%`;
  radius?: number;
  style?: ViewStyle;
}) {
  const { theme, reducedMotion } = useTheme();
  const pulse = useRef(new Animated.Value(0.6)).current;

  useEffect(() => {
    if (reducedMotion) return;
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 750, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.45, duration: 750, useNativeDriver: true }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [pulse, reducedMotion]);

  return (
    <Animated.View
      style={[
        {
          height,
          width,
          borderRadius: radius,
          backgroundColor: theme.colors.skeletonBase,
          opacity: reducedMotion ? 0.75 : pulse,
        },
        style,
      ]}
    />
  );
}

export function DashboardSkeleton() {
  return (
    <View style={{ gap: SPACING.lg }}>
      <SurfaceCard variant="hero">
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View style={{ gap: 8, flex: 1 }}>
            <SkeletonBlock height={20} width="38%" radius={RADII.pill} />
            <SkeletonBlock height={28} width="60%" />
            <SkeletonBlock height={14} width="72%" />
          </View>
          <SkeletonBlock height={48} width={76} radius={RADII.md} />
        </View>
        <View style={{ flexDirection: 'row', gap: SPACING.sm }}>
          <SkeletonBlock height={68} width="31%" radius={RADII.md} />
          <SkeletonBlock height={68} width="31%" radius={RADII.md} />
          <SkeletonBlock height={68} width="31%" radius={RADII.md} />
        </View>
      </SurfaceCard>
      <SurfaceCard>
        <SkeletonBlock height={18} width="45%" />
        <SkeletonBlock height={140} width="100%" radius={RADII.md} />
      </SurfaceCard>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: SPACING.lg,
    gap: SPACING.md,
    overflow: 'hidden',
  },
  pillBadge: {
    alignSelf: 'flex-start',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  pillBadgeText: {
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: '700',
  },
  statTile: {
    flex: 1,
    minWidth: 92,
    borderRadius: RADII.md,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 10,
    gap: 4,
  },
  statLabel: { ...TYPOGRAPHY.micro, fontSize: 10, lineHeight: 14 },
  statValue: { ...TYPOGRAPHY.metricMd },
  statSub: { ...TYPOGRAPHY.micro, fontSize: 10.5 },
  sectionHeader: {
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  sectionTitle: { ...TYPOGRAPHY.h3 },
  sectionSub: { ...TYPOGRAPHY.micro },
  sectionActionBtn: {
    minHeight: ACCESSIBILITY.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xs,
    gap: 3,
  },
  sectionActionText: { ...TYPOGRAPHY.caption, fontWeight: '700' },
  screenHeader: {
    alignItems: 'center',
    gap: SPACING.md,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: RADII.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  screenTitle: { ...TYPOGRAPHY.h2 },
  screenSub: { ...TYPOGRAPHY.micro },
  actionBtn: {
    minHeight: 46,
    borderRadius: RADII.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: SPACING.lg,
  },
  wrappedActionLabel: { flexShrink: 1, textAlign: 'center' },
  actionBtnLabel: {
    ...TYPOGRAPHY.bodyStrong,
    fontSize: 13.5,
  },
  segmentTrack: {
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: RADII.sm,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.sm,
  },
  segmentLabel: { ...TYPOGRAPHY.caption, fontWeight: '700', textAlign: 'center' },
  toastBar: {
    alignItems: 'center',
    gap: SPACING.sm,
    borderRadius: RADII.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
  },
  toastText: {
    ...TYPOGRAPHY.caption,
    fontWeight: '600',
    flex: 1,
  },
  freshBar: {
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: RADII.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    gap: SPACING.sm,
  },
  freshLeft: { alignItems: 'center', gap: 7, flex: 1 },
  liveDot: { width: 7, height: 7, borderRadius: 4 },
  freshText: { ...TYPOGRAPHY.micro, flex: 1 },
  refreshBtn: {
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.pill,
  },
  refreshText: { ...TYPOGRAPHY.micro, fontWeight: '700' },
  errCard: {
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: SPACING.md,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  errText: { ...TYPOGRAPHY.caption, flex: 1, fontWeight: '600' },
  retryBtn: { paddingHorizontal: SPACING.md, paddingVertical: 7, borderRadius: RADII.sm },
  emptyBox: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: SPACING.xl,
    alignItems: 'center',
    gap: SPACING.xs,
  },
  emptyIconWrap: {
    width: 44,
    height: 44,
    borderRadius: RADII.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: { ...TYPOGRAPHY.h3, textAlign: 'center' },
  emptySub: { ...TYPOGRAPHY.caption, textAlign: 'center', maxWidth: 320 },
});
