export const COMMUNITY_CONSENT_KEY = 'anodos:community-learning:preview-consent:v1';

type Decision = 'accepted' | 'declined';
type Store = {
  read: () => Promise<string | null>;
  write: (decision: Decision) => Promise<void>;
  clear: () => Promise<void>;
};

type Consent = {
  decision: 'loading' | 'undecided' | Decision;
  saving: boolean;
  saveFailed: boolean;
};

const TOPICS = ['implementation', 'math', 'graphs', 'dp', 'data-structures', 'other'] as const;
const LEVELS = ['starting', 'intermediate', 'advanced'] as const;
const DIFFICULTIES = ['foundation', 'intermediate', 'advanced'] as const;
const OUTCOMES = ['solved', 'unsolved'] as const;
const ERRORS = ['wrong-answer', 'resource-limit', 'build-or-runtime', 'other'] as const;

type PreviewRow = {
  level: (typeof LEVELS)[number];
  difficulty: (typeof DIFFICULTIES)[number];
  topic: (typeof TOPICS)[number];
  outcome: (typeof OUTCOMES)[number];
  errorKind?: (typeof ERRORS)[number];
};

type PreviewBatch = { schemaVersion: 1; source: 'synthetic'; rows: PreviewRow[] };
type PreviewTransport = (batch: PreviewBatch, signal: AbortSignal) => Promise<void>;

function isBucket<T extends string>(value: unknown, buckets: readonly T[]): value is T {
  return typeof value === 'string' && (buckets as readonly string[]).includes(value);
}

export function makeCommunityPreviewBatch(records: readonly unknown[]): PreviewBatch | null {
  if (records.length === 0 || records.length > 20) return null;
  const keys = new Set<string>();
  const rows: PreviewRow[] = [];
  for (const record of records) {
    if (!record || typeof record !== 'object') return null;
    const { source, fixtureKey, level, difficulty, topic, outcome, errorKind } = record as Record<string, unknown>;
    if (source !== 'synthetic' || typeof fixtureKey !== 'string' || !fixtureKey || fixtureKey.length > 64 ||
      !isBucket(level, LEVELS) || !isBucket(difficulty, DIFFICULTIES) || !isBucket(topic, TOPICS) ||
      !isBucket(outcome, OUTCOMES) ||
      (errorKind !== undefined && (!isBucket(errorKind, ERRORS) || outcome === 'solved'))) return null;
    if (keys.has(fixtureKey)) continue;
    keys.add(fixtureKey);
    rows.push({ level, difficulty, topic, outcome, ...(errorKind ? { errorKind } : {}) });
  }
  return { schemaVersion: 1, source: 'synthetic', rows };
}

export function createCommunityLearning(store: Store, previewTransport?: PreviewTransport) {
  let state: Consent = { decision: 'loading', saving: false, saveFailed: false };
  let loading: Promise<void> | undefined;
  let writes = Promise.resolve();
  let revision = 0;
  let flight: AbortController | undefined;
  const listeners = new Set<() => void>();

  function publish(next: Consent) {
    state = next;
    listeners.forEach((listener) => listener());
  }

  function hydrate() {
    loading ??= store.read().catch(() => null).then((value) => {
      if (revision !== 0) return;
      const decision = value === 'accepted' || value === 'declined' ? value : 'undecided';
      publish({ decision, saving: false, saveFailed: false });
    });
    return loading;
  }

  function save(decision: Decision | 'undecided') {
    const currentRevision = ++revision;
    flight?.abort();
    // Block dispatch immediately and keep acceptance inert until the write succeeds.
    const inactiveDecision = decision === 'accepted' ? 'undecided' : decision;
    publish({ decision: inactiveDecision, saving: true, saveFailed: false });
    const result = writes.then(async () => {
      try {
        if (decision === 'undecided') await store.clear();
        else await store.write(decision);
        if (currentRevision === revision) publish({ decision, saving: false, saveFailed: false });
        return true;
      } catch {
        if (currentRevision === revision) publish({ decision: inactiveDecision, saving: false, saveFailed: true });
        return false;
      }
    });
    writes = result.then(() => {});
    return result;
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    hydrate,
    decide: (decision: Decision) => save(decision),
    reset: () => save('undecided'),
    async sendPreview(records: readonly unknown[]) {
      if (!previewTransport || state.decision !== 'accepted' || state.saving || flight) return false;
      const batch = makeCommunityPreviewBatch(records);
      if (!batch) return false;
      const controller = new AbortController();
      flight = controller;
      try {
        await previewTransport(batch, controller.signal);
        return !controller.signal.aborted;
      } catch (error) {
        if (controller.signal.aborted) return false;
        throw error;
      } finally {
        flight = undefined;
      }
    },
  };
}
