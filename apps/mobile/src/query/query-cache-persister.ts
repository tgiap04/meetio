import type { PersistedClient, Persister } from '@tanstack/react-query-persist-client';
import type { SqlDb } from '../queue/queue-db';

/**
 * Keeps TanStack Query's cache in the on-device database (encrypted at rest, queue-db-encryption.ts)
 * so the library, a meeting, its transcript and its actions open without network. One row per
 * signed-in user: another account on the same phone never gets someone else's cache, and nothing is
 * kept while nobody is signed in. Sign-out and account deletion call `removeClient`.
 */
export interface QueryCachePersisterDeps {
  openDb(): Promise<SqlDb>;
  /** The signed-in user's id now, or null. */
  currentOwner(): string | null;
  /** The signed-in user's id once the session has been read from storage (null if nobody is signed in). */
  ownerReady(): Promise<string | null>;
  now(): number;
  /** Older than this, a stored cache is dropped rather than shown as current. */
  maxAgeMs: number;
  /** A cache larger than this (serialised) is not stored; the previous one stays. */
  maxBytes: number;
  /** At most one write per this many ms: a burst of cache changes becomes one write of the latest state. */
  throttleMs: number;
  schedule(fn: () => void, ms: number): () => void;
  warn(message: string): void;
}

/** A `Persister` whose operations are always asynchronous. */
export interface QueryCachePersister extends Persister {
  persistClient(client: PersistedClient): Promise<void>;
  restoreClient(): Promise<PersistedClient | undefined>;
  removeClient(): Promise<void>;
  /** Drops a write still waiting (the signed-in user changed). */
  cancelPending(): void;
  /** Resolves once the write in progress, if any, has finished. */
  idle(): Promise<void>;
}

export function createQueryCachePersister(deps: QueryCachePersisterDeps): QueryCachePersister {
  let pending: { client: PersistedClient; owner: string } | null = null;
  let cancelTimer: (() => void) | null = null;
  let writing: Promise<void> = Promise.resolve();

  async function write() {
    cancelTimer = null;
    const job = pending;
    pending = null;
    // Scheduled for one user, run after another signed in (or out): never store it under the new one.
    if (!job || deps.currentOwner() !== job.owner) return;
    try {
      const body = JSON.stringify(job.client);
      if (body.length > deps.maxBytes) return;
      const db = await deps.openDb();
      await db.runAsync(
        'INSERT INTO query_cache (owner_id, body, saved_at) VALUES (?, ?, ?) ON CONFLICT(owner_id) DO UPDATE SET body = excluded.body, saved_at = excluded.saved_at',
        [job.owner, body, deps.now()],
      );
    } catch (error) {
      deps.warn(`Offline cache not saved (${error instanceof Error ? error.name : 'Error'})`);
    }
  }

  const cancelPending = () => {
    cancelTimer?.();
    cancelTimer = null;
    pending = null;
  };

  return {
    async persistClient(client: PersistedClient) {
      const owner = deps.currentOwner();
      if (!owner) return;
      pending = { client, owner };
      cancelTimer ??= deps.schedule(() => void (writing = writing.then(write)), deps.throttleMs);
    },

    async restoreClient() {
      try {
        const owner = await deps.ownerReady();
        if (!owner) return undefined;
        const db = await deps.openDb();
        const row = await db.getFirstAsync<{ body: string; saved_at: number }>('SELECT body, saved_at FROM query_cache WHERE owner_id = ?', [owner]);
        // Signed out (or switched) while the row was read: that user's cache must not land in memory now.
        if (!row || deps.currentOwner() !== owner || deps.now() - row.saved_at > deps.maxAgeMs) return undefined;
        return JSON.parse(row.body) as PersistedClient;
      } catch (error) {
        // Not thrown: TanStack answers a failed restore by removing the cache — a passing error would wipe it.
        deps.warn(`Offline cache not restored (${error instanceof Error ? error.name : 'Error'})`);
        return undefined;
      }
    },

    async removeClient() {
      cancelPending();
      await writing;
      const db = await deps.openDb();
      await db.runAsync('DELETE FROM query_cache');
    },

    cancelPending,
    idle: () => writing,
  };
}

/** Server data worth reading offline. Search results, Q&A threads and anything derived from the local queue are not. */
const PERSISTED_ROOTS = new Set(['meetings', 'meeting', 'segments', 'meeting-actions', 'actions']);

export function shouldPersistQuery(queryKey: readonly unknown[]): boolean {
  const [root, second] = queryKey;
  if (typeof root !== 'string' || !PERSISTED_ROOTS.has(root)) return false;
  return !(root === 'meetings' && second === 'unfinished');
}
