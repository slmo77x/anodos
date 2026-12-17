import { createServer } from 'node:http';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { createCommunityLearning, makeCommunityPreviewBatch } from './consent';

const fixture = {
  source: 'synthetic',
  fixtureKey: 'local-fixture-1',
  level: 'starting',
  difficulty: 'foundation',
  topic: 'graphs',
  outcome: 'unsolved',
  errorKind: 'wrong-answer',
  handle: 'private-handle',
  email: 'removed@example.invalid',
  timestamp: '2026-11-26T09:10:11Z',
  sourceCode: 'private-source',
  notes: 'private-notes',
};

function memoryStore(initial: string | null = null) {
  let stored = initial;
  return {
    read: async () => stored,
    write: async (decision: string) => { stored = decision; },
    clear: async () => { stored = null; },
  };
}

it('persists explicit choices across launches and resets only on a deliberate wipe', async () => {
  const store = memoryStore();
  const first = createCommunityLearning(store);
  await first.hydrate();
  expect(first.getSnapshot().decision).toBe('undecided');
  await first.decide('declined');

  const next = createCommunityLearning(store);
  await next.hydrate();
  expect(next.getSnapshot().decision).toBe('declined');
  await next.decide('accepted');
  const later = createCommunityLearning(store);
  await later.hydrate();
  expect(later.getSnapshot().decision).toBe('accepted');
  expect(await later.sendPreview([fixture])).toBe(false);
  await later.reset();
  expect(await store.read()).toBeNull();
});

it('drops private fields and duplicate fixtures, and rejects invalid, unapproved or oversized batches', () => {
  expect(makeCommunityPreviewBatch([fixture, fixture])).toEqual({
    schemaVersion: 1,
    source: 'synthetic',
    rows: [{
      level: 'starting', difficulty: 'foundation', topic: 'graphs',
      outcome: 'unsolved', errorKind: 'wrong-answer',
    }],
  });
  expect(makeCommunityPreviewBatch([{ ...fixture, source: 'codeforces' }])).toBeNull();
  expect(makeCommunityPreviewBatch([{ ...fixture, topic: 'a-private-account' }])).toBeNull();
  expect(makeCommunityPreviewBatch([{ ...fixture, outcome: 'solved' }])).toBeNull();
  expect(makeCommunityPreviewBatch(Array.from({ length: 21 }, () => fixture))).toBeNull();
});

it('blocks network dispatch before and after consent, and aborts an in-flight synthetic upload on withdrawal', async () => {
  const requests: unknown[] = [];
  let observed: () => void;
  const received = new Promise<void>((resolve) => { observed = resolve; });
  const server = createServer(async (request) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push(JSON.parse(Buffer.concat(chunks).toString()));
    observed();
    // Hold the response so withdrawal happens during the network request.
  });
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Loopback address unavailable');
    const url = `http://127.0.0.1:${address.port}/community-learning-preview`;
    const store = memoryStore();
    const controller = createCommunityLearning(store, async (batch, signal) => {
      await fetch(url, { method: 'POST', body: JSON.stringify(batch), signal });
    });
    expect(await controller.sendPreview([fixture])).toBe(false);
    await controller.hydrate();
    expect(await controller.sendPreview([fixture])).toBe(false);
    await controller.decide('declined');
    expect(await controller.sendPreview([fixture])).toBe(false);
    expect(requests).toHaveLength(0);

    const acceptance = controller.decide('accepted');
    expect(await controller.sendPreview([fixture])).toBe(false);
    await acceptance;
    const upload = controller.sendPreview([fixture]);
    await Promise.race([
      received,
      upload.then(() => { throw new Error('Upload finished before the local server received it'); }),
    ]);
    const withdrawal = controller.decide('declined');
    expect(await controller.sendPreview([fixture])).toBe(false);
    expect(await upload).toBe(false);
    await withdrawal;
    expect(await controller.sendPreview([fixture])).toBe(false);
    expect(requests).toEqual([makeCommunityPreviewBatch([fixture])]);
    expect(await store.read()).toBe('declined');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => { server.close(() => resolve()); });
  }
});

it('never grants consent if saving fails, and treats unknown stored values as unanswered', async () => {
  const controller = createCommunityLearning({
    ...memoryStore('obsolete'),
    write: async () => { throw new Error('storage unavailable'); },
  }, async () => { throw new Error('unexpected dispatch'); });
  await controller.hydrate();
  expect(controller.getSnapshot().decision).toBe('undecided');
  expect(await controller.decide('accepted')).toBe(false);
  expect(controller.getSnapshot()).toEqual({ decision: 'undecided', saveFailed: true, saving: false });
  expect(await controller.sendPreview([fixture])).toBe(false);
});
