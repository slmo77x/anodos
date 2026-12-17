import { useEffect, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { COMMUNITY_CONSENT_KEY, createCommunityLearning } from './consent';

// The installed app has no collection transport. Preview consent gives no permission for a future release.
export const communityLearning = createCommunityLearning({
  read: () => AsyncStorage.getItem(COMMUNITY_CONSENT_KEY),
  write: (decision) => AsyncStorage.setItem(COMMUNITY_CONSENT_KEY, decision),
  clear: () => AsyncStorage.removeItem(COMMUNITY_CONSENT_KEY),
});

export function useCommunityConsent() {
  const consent = useSyncExternalStore(
    communityLearning.subscribe,
    communityLearning.getSnapshot,
    communityLearning.getSnapshot,
  );
  useEffect(() => { void communityLearning.hydrate(); }, []);
  return consent;
}
