import type { QueryClient } from '@tanstack/react-query';
import type { StoreApi, UseBoundStore } from 'zustand';
import { tokenSubject } from '../api/token-subject';

/**
 * Whenever the signed-in user changes — sign-out by any path (including a refresh token that no longer
 * works, which never goes through the logout screen) or another account signing in — the in-memory
 * query cache is cleared, a cache write still waiting is dropped and the stored copy deleted. Otherwise the next user would see
 * the previous user's meetings, and the persister would save them under the new user's id.
 * The first sign-in after start (nobody → someone) keeps the cache just restored for that user.
 */
export function clearCacheOnOwnerChange(
  store: UseBoundStore<StoreApi<{ accessToken: string | null }>>,
  queryClient: QueryClient,
  persister: { removeClient(): Promise<void> },
): () => void {
  let owner = tokenSubject(store.getState().accessToken);
  return store.subscribe((state) => {
    const next = tokenSubject(state.accessToken);
    if (next === owner) return;
    const hadOwner = owner !== null;
    owner = next;
    if (!hadOwner) return;
    queryClient.clear();
    // Also the stored copy (removeClient drops a pending write first): sign-out by a dead refresh token never reaches the logout screen.
    void persister.removeClient().catch(() => undefined);
  });
}
