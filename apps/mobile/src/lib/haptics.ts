import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';

/**
 * Tactile micro-feedback for interactive chart inspection & milestone taps.
 * Gracefully no-ops on Web and devices without haptic engines.
 */
export function triggerSelectionHaptic(): void {
  if (Platform.OS === 'web') return;
  void Haptics.selectionAsync().catch(() => {});
}

export function triggerImpactHaptic(): void {
  if (Platform.OS === 'web') return;
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}
