import AsyncStorage from '@react-native-async-storage/async-storage';
import { createQueryCachePersistence } from './query-cache-persistence';

const PERSISTABLE_PREFIXES = new Set([
  'dashboard',
  'dashboard-local',
  'analytics-full',
  'analytics-local',
  'calendar-full',
  'calendar-local',
  'public-profile',
  'profile-local',
  'training-recs',
  'training-recs-local-v4',
  'training-plan',
  'training-plan-local',
  'coach-insight-local',
  'contests-local',
  'achievements',
  'achievements-local',
]);

const persistence = createQueryCachePersistence(AsyncStorage, 'anodos:query_cache_v2', PERSISTABLE_PREFIXES, {
  'dashboard-local': 1,
  'analytics-local': 1,
  'calendar-local': 1,
  'profile-local': 1,
  'achievements-local': 1,
  'training-recs-local-v4': 2,
  'training-plan-local': 2,
  'coach-insight-local': 2,
});
export const clearPersistedQueryCache = persistence.clear;
export const hydrateQueryCache = persistence.hydrate;
export const subscribeQueryCachePersistence = persistence.subscribe;
