import {buildLabel} from '../lib/release';
import { useQuery } from '@tanstack/react-query';
import { recommendWithLocalRepo } from '@anodos/ml';
import { keepLocalSnapshot } from '../lib/local-query-placeholder';
import { useAuth } from '../providers/AuthProvider';
import { useLocalCore } from '../providers/LocalCoreProvider';

export function useCoachRecommendations(enabled = true) {
  const { activeHandle } = useAuth();
  const { repo, cfDataRevision, trainingRevision } = useLocalCore();
  return useQuery({
    queryKey: ['training-recs-local-v4', activeHandle, buildLabel, cfDataRevision, trainingRevision],
    enabled: Boolean(enabled && activeHandle && repo),
    placeholderData: keepLocalSnapshot(activeHandle),
    queryFn: async () => ({
      items: (await recommendWithLocalRepo(repo!, activeHandle!, { limit: 15 })).recommendations,
    }),
  });
}
