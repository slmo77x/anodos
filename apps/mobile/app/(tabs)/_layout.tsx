import React from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Tabs } from 'expo-router';
import { Compass, LineChart, Sparkles, Trophy, User } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RADII } from '@anodos/design-tokens';
import { useTheme } from '../../src/providers/ThemeProvider';
import { useI18n } from '../../src/providers/I18nProvider';

function TabIcon({
  focused,
  color,
  size,
  Icon,
}: {
  focused: boolean;
  color: unknown;
  size: number;
  Icon: React.ComponentType<{ color: string; size: number; strokeWidth?: number }>;
}) {
  const { theme } = useTheme();
  const resolvedColor = typeof color === 'string' ? color : theme.colors.textMuted;
  return (
    <View
      style={[
        styles.iconPill,
        focused && { backgroundColor: theme.colors.accentPrimaryMuted },
      ]}
    >
      <Icon color={resolvedColor} size={size - 1} strokeWidth={focused ? 2.2 : 1.8} />
    </View>
  );
}

/**
 * ANODOS v3.0 Reorganized 5-Tab Navigation Architecture:
 * Home · Train · Contests · Analytics · Profile
 * (Optional Cloud 1v1 Arena & Social remains cleanly reachable from Profile -> /arena)
 */
export default function TabsLayout() {
  const { theme } = useTheme();
  const { t, isRTL } = useI18n();
  const { fontScale, width } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const labelHeight = isRTL ? 20 : 16;
  const bottomPadding = Math.max(4, bottom);
  const barHeight = Math.ceil(43 + labelHeight * Math.max(1, fontScale) + bottomPadding);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.colors.brandPrimary,
        tabBarInactiveTintColor: theme.colors.textMuted,
        tabBarHideOnKeyboard: true,
        tabBarStyle: {
          direction: isRTL ? 'rtl' : 'ltr',
          backgroundColor: theme.colors.tabBarBg,
          borderTopColor: theme.colors.tabBarBorder,
          borderTopWidth: 1,
          height: barHeight,
          paddingTop: 4,
          paddingBottom: bottomPadding,
        },
        tabBarItemStyle: {
          paddingVertical: 2,
        },
        tabBarLabelStyle: {
          // Keep five single-line labels legible at large Android font scales.
          fontSize: Math.min(11, Math.max(8, (width / 5 - 8) / (4.7 * Math.max(1, fontScale)))),
          fontWeight: '600',
          lineHeight: labelHeight,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('tabs.home'),
          tabBarIcon: ({ focused, color, size }) => (
            <TabIcon focused={focused} color={color} size={size} Icon={Compass} />
          ),
        }}
      />
      <Tabs.Screen
        name="train"
        options={{
          title: t('tabs.train'),
          tabBarIcon: ({ focused, color, size }) => (
            <TabIcon focused={focused} color={color} size={size} Icon={Sparkles} />
          ),
        }}
      />
      <Tabs.Screen
        name="contests"
        options={{
          title: t('tabs.contests'),
          tabBarIcon: ({ focused, color, size }) => (
            <TabIcon focused={focused} color={color} size={size} Icon={Trophy} />
          ),
        }}
      />
      <Tabs.Screen
        name="analytics"
        options={{
          title: t('tabs.analytics'),
          tabBarIcon: ({ focused, color, size }) => (
            <TabIcon focused={focused} color={color} size={size} Icon={LineChart} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t('tabs.profile'),
          tabBarIcon: ({ focused, color, size }) => (
            <TabIcon focused={focused} color={color} size={size} Icon={User} />
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  iconPill: {
    paddingHorizontal: 12,
    paddingVertical: 3,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
