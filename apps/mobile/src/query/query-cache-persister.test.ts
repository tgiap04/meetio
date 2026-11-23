import type { PersistedClient } from '@tanstack/react-query-persist-client';
import { openQueueDb } from '../queue/queue-db';
import { createQueryCachePersister, shouldPersistQuery } from './query-cache-persister';

const client = (marker: string): PersistedClient =>
  ({ timestamp: 1, buster: '', clientState: { mutations: [], queries: [{ queryKey: ['meetings'], queryHash: marker, state: { data: marker } }] } }) as unknown as PersistedClient;

/** Writes are throttled; tests run the pending write themselves through `flushTimers`. */
function setup(overrides: { owner?: string | null; now?: number; maxBytes?: number; ownerReady?: Promise<void> } = {}) {
  const state: { owner: string | null; now: number } = { owner: 'owner' in overrides ? overrides.owner! : 'u1', now: overrides.now ?? 1_000_000 };
  const timers: (() => void)[] = [];
  const warn = jest.fn();
  const persister = createQueryCachePersister({
    openDb: openQueueDb,
    currentOwner: () => state.owner,
    ownerReady: async () => {
      await overrides.ownerReady;
      return state.owner;
    },
    now: () => state.now,
    maxAgeMs: 7 * 86_400_000,
    maxBytes: overrides.maxBytes ?? 1_000_000,
    throttleMs: 1000,
    schedule: (fn) => {
      timers.push(fn);
      return () => timers.splice(timers.indexOf(fn), 1);
    },
    warn,
  });
  const flushTimers = async () => {
    for (const fn of timers.splice(0)) fn();
    await persister.idle();
  };
  /** persistClient, then the throttled write. */
  const persistNow = async (c: PersistedClient) => {
    void persister.persistClient(c);
    await flushTimers();
  };
  return { persister, state, flushTimers, persistNow, timers, warn };
}

describe('createQueryCachePersister', () => {
  beforeEach(async () => (await openQueueDb()).execAsync('DELETE FROM query_cache'));

  it('stores the cache for the signed-in user and gives it back after a restart', async () => {
    const t = setup();
    await t.persistNow(client('library'));
    await expect(setup().persister.restoreClient()).resolves.toEqual(client('library'));
  });

  it("never hands one user's cache to another who signs in on the same phone", async () => {
    await setup({ owner: 'u1' }).persistNow(client('u1-data'));
    await expect(setup({ owner: 'u2' }).persister.restoreClient()).resolves.toBeUndefined();
  });

  it('stores nothing while nobody is signed in, and restores nothing', async () => {
    const t = setup({ owner: null });
    await t.persistNow(client('x'));
    expect(await (await openQueueDb()).getFirstAsync('SELECT count(*) AS n FROM query_cache')).toEqual({ n: 0 });
    await expect(t.persister.restoreClient()).resolves.toBeUndefined();
  });

  it('drops a cache older than its maximum age instead of showing week-old data as current', async () => {
    await setup({ now: 0 }).persistNow(client('old'));
    await expect(setup({ now: 7 * 86_400_000 + 1 }).persister.restoreClient()).resolves.toBeUndefined();
  });

  it('skips a cache too large to keep, leaving the previous one', async () => {
    await setup().persistNow(client('small'));
    await setup({ maxBytes: 50 }).persistNow(client('x'.repeat(500)));
    await expect(setup().persister.restoreClient()).resolves.toEqual(client('small'));
  });

  it('removeClient wipes every stored cache (sign-out, account deletion)', async () => {
    await setup({ owner: 'u1' }).persistNow(client('a'));
    await setup({ owner: 'u2' }).persistNow(client('b'));
    await setup().persister.removeClient();
    expect(await (await openQueueDb()).getFirstAsync('SELECT count(*) AS n FROM query_cache')).toEqual({ n: 0 });
  });

  it('on a cold start, restore waits until the session is loaded (the owner is unknown before that)', async () => {
    await setup({ owner: 'u1' }).persistNow(client('library'));
    let ready!: () => void;
    const t = setup({ owner: null, ownerReady: new Promise<void>((r) => (ready = r)) });
    const restoring = t.persister.restoreClient();
    t.state.owner = 'u1'; // the session store has read the token
    ready();
    await expect(restoring).resolves.toEqual(client('library'));
  });

  it('coalesces a burst of cache changes into one write of the latest state', async () => {
    const t = setup();
    const run = jest.spyOn(await openQueueDb(), 'runAsync');
    for (let i = 0; i < 20; i++) void t.persister.persistClient(client(`v${i}`));
    expect(t.timers).toHaveLength(1);
    await t.flushTimers();
    expect(run.mock.calls.filter(([sql]) => String(sql).startsWith('INSERT'))).toHaveLength(1);
    await expect(setup().persister.restoreClient()).resolves.toEqual(client('v19'));
    run.mockRestore();
  });

  it('sign-out wins over a write still waiting: nothing is written after the wipe', async () => {
    const t = setup();
    void t.persister.persistClient(client('late'));
    await t.persister.removeClient();
    await t.flushTimers();
    expect(await (await openQueueDb()).getFirstAsync('SELECT count(*) AS n FROM query_cache')).toEqual({ n: 0 });
  });

  it("a write scheduled for one user is dropped if another user is signed in by the time it runs", async () => {
    const t = setup({ owner: 'u1' });
    void t.persister.persistClient(client('u1-data'));
    t.state.owner = 'u2';
    await t.flushTimers();
    expect(await (await openQueueDb()).getFirstAsync('SELECT count(*) AS n FROM query_cache')).toEqual({ n: 0 });
  });

  it('a failed write is reported by name only and never becomes an unhandled rejection', async () => {
    const t = setup();
    const db = await openQueueDb();
    const run = jest.spyOn(db, 'runAsync').mockRejectedValueOnce(Object.assign(new Error('secret row data'), { name: 'SQLiteError' }));
    await t.persistNow(client('x'));
    expect(t.warn).toHaveBeenCalledWith('Offline cache not saved (SQLiteError)');
    run.mockRestore();
  });
});

describe('createQueryCachePersister — restore races', () => {
  beforeEach(async () => (await openQueueDb()).execAsync('DELETE FROM query_cache'));

  it('a restore that finishes after the user was signed out returns nothing', async () => {
    await setup({ owner: 'u1' }).persistNow(client('u1-data'));
    const t = setup({ owner: 'u1' });
    const db = await openQueueDb();
    const original = db.getFirstAsync.bind(db);
    const read = jest.spyOn(db, 'getFirstAsync').mockImplementationOnce(async (sql, params) => {
      t.state.owner = null; // a failed token refresh signs u1 out while the row is being read
      return original(sql, params);
    });
    await expect(t.persister.restoreClient()).resolves.toBeUndefined();
    read.mockRestore();
  });

  it('a restore that fails (database busy) returns nothing and warns, instead of throwing (TanStack would then wipe every cache)', async () => {
    const t = setup();
    const db = await openQueueDb();
    const read = jest.spyOn(db, 'getFirstAsync').mockRejectedValueOnce(Object.assign(new Error('busy'), { name: 'SQLiteError' }));
    await expect(t.persister.restoreClient()).resolves.toBeUndefined();
    expect(t.warn).toHaveBeenCalledWith('Offline cache not restored (SQLiteError)');
    read.mockRestore();
  });
});

describe('shouldPersistQuery', () => {
  it.each([
    [['meetings'], true],
    [['meetings', 'recent'], true],
    [['meeting', 'm1'], true],
    [['segments', 'm1', null], true],
    [['meeting-actions', 'm1'], true],
    [['actions', { status: 'open' }], true],
    [['meetings', 'unfinished', 'u1'], false], // derived from the local queue, never stale-cached
    [['qa-history', 'global'], false],
    [['entities'], false],
    [['me'], false],
  ])('%j → %s', (key, expected) => {
    expect(shouldPersistQuery(key as readonly unknown[])).toBe(expected);
  });
});
