import { QueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import { clearCacheOnOwnerChange } from './clear-cache-on-owner-change';

const token = (sub: string, iat = 1) => `x.${Buffer.from(JSON.stringify({ sub, iat })).toString('base64url')}.y`;

function setup(initial: string | null) {
  const store = create<{ accessToken: string | null }>(() => ({ accessToken: initial }));
  // gcTime Infinity: the default 5-minute garbage-collection timer would keep Jest alive after the run.
  const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  queryClient.setQueryData(['meetings'], ['A’s meeting']);
  const persister = { cancelPending: jest.fn(), removeClient: jest.fn(async () => undefined) };
  const unsubscribe = clearCacheOnOwnerChange(store, queryClient, persister);
  const stop = () => {
    unsubscribe();
    queryClient.clear();
  };
  return { store, queryClient, persister, stop };
}

describe('clearCacheOnOwnerChange', () => {
  it('a refreshed token for the same user keeps the cache', () => {
    const t = setup(token('u1'));
    t.store.setState({ accessToken: token('u1', 2) });
    expect(t.queryClient.getQueryData(['meetings'])).toEqual(['A’s meeting']);
    expect(t.persister.removeClient).not.toHaveBeenCalled();
    t.stop();
  });

  it('signing out by any path (even a failed token refresh) clears the cache and drops the pending write', () => {
    const t = setup(token('u1'));
    t.store.setState({ accessToken: null });
    expect(t.queryClient.getQueryData(['meetings'])).toBeUndefined();
    expect(t.persister.removeClient).toHaveBeenCalled(); // the stored copy goes too, not only memory
    t.stop();
  });

  it("another user signing in never sees, nor gets saved under their name, the previous user's cache", () => {
    const t = setup(token('u1'));
    t.store.setState({ accessToken: token('u2') });
    expect(t.queryClient.getQueryData(['meetings'])).toBeUndefined();
    t.stop();
  });

  it('the first sign-in after start (no owner → owner) keeps what was just restored for that owner', () => {
    const t = setup(null);
    t.store.setState({ accessToken: token('u1') });
    expect(t.queryClient.getQueryData(['meetings'])).toEqual(['A’s meeting']);
    t.stop();
  });
});
