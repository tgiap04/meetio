import { AppState, type AppStateStatus } from 'react-native';
import { QueryClient, focusManager, onlineManager } from '@tanstack/react-query';
import type { PersistQueryClientOptions } from '@tanstack/react-query-persist-client';
import { openQueueDb } from '../queue/queue-db';
import { tokenSubject } from '../api/token-subject';
import { useSessionStore } from '../store/session.store';
import { createQueryCachePersister, shouldPersistQuery } from './query-cache-persister';
import { clearCacheOnOwnerChange } from './clear-cache-on-owner-change';

/** How long a cache kept on the phone stays usable offline — and how long an unused query stays in memory to be kept. */
const OFFLINE_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * TanStack Query owns ALL server data — the cache, dedup, background refetch,
 * and invalidation. Nothing server-derived is allowed to also live in the
 * Zustand session store; see `src/store/session.store.ts` for that boundary.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
      // Not the 5-minute default: a query dropped from memory is also dropped from the offline cache on the next save.
      gcTime: OFFLINE_CACHE_MAX_AGE_MS,
    },
  },
});

/** The offline cache in the on-device (encrypted) database, one per signed-in user. */
const currentOwner = () => tokenSubject(useSessionStore.getState().accessToken);

/** The owner once the stored session has been read — the cache restore runs at mount, before that. */
const ownerReady = () =>
  new Promise<string | null>((resolve) => {
    if (useSessionStore.getState().authStatus !== 'hydrating') return resolve(currentOwner());
    const stop = useSessionStore.subscribe((state) => {
      if (state.authStatus === 'hydrating') return;
      stop();
      resolve(currentOwner());
    });
  });

export const queryCachePersister = createQueryCachePersister({
  openDb: openQueueDb,
  currentOwner,
  ownerReady,
  now: Date.now,
  maxAgeMs: OFFLINE_CACHE_MAX_AGE_MS,
  maxBytes: 50 * 1024 * 1024,
  throttleMs: 1000,
  schedule: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
  // Name only: the cache holds meeting content.
  warn: (message) => console.warn(message),
});

clearCacheOnOwnerChange(useSessionStore, queryClient, queryCachePersister);

export const queryPersistOptions: Omit<PersistQueryClientOptions, 'queryClient'> = {
  persister: queryCachePersister,
  maxAge: OFFLINE_CACHE_MAX_AGE_MS,
  // Bump when a cached response shape changes: an old cache is then discarded instead of misread.
  buster: 'v1',
  dehydrateOptions: { shouldDehydrateQuery: (query) => query.state.status === 'success' && shouldPersistQuery(query.queryKey) },
};

/**
 * Wires TanStack Query's `onlineManager` and `focusManager` to React Native's
 * `AppState`, per the plan's requirement to bind `onlineManager` to `AppState`
 * (no `NetInfo` dependency — out of scope for this phase, YAGNI until a real
 * connectivity signal is needed beyond foreground/background).
 *
 * Foregrounding the app is treated as "online" (a query is allowed to try);
 * backgrounding pauses refetch-on-focus so a backgrounded app does not spam
 * the API. Genuine network failures are still handled per-query via `retry`.
 */
function handleAppStateChange(status: AppStateStatus): void {
  const isForeground = status === 'active';
  focusManager.setFocused(isForeground);
  onlineManager.setOnline(isForeground);
}

export function wireQueryClientToAppState(): () => void {
  onlineManager.setOnline(AppState.currentState === 'active');
  const subscription = AppState.addEventListener('change', handleAppStateChange);
  return () => subscription.remove();
}
