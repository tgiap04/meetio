import { QueueDbKeyUnavailableError } from './queue-db-key';

/** `openQueueDb` is a process-wide singleton: each test loads fresh copies of it and of the key module it calls. */
function loadQueueDb(keyResults: Array<() => Promise<{ key: string; created: boolean }>>) {
  let mod!: typeof import('./queue-db');
  let spy!: jest.SpyInstance;
  jest.isolateModules(() => {
    const keyModule = require('./queue-db-key') as typeof import('./queue-db-key');
    let calls = 0;
    spy = jest.spyOn(keyModule, 'getOrCreateQueueDbKey').mockImplementation(() => keyResults[Math.min(calls++, keyResults.length - 1)]());
    mod = require('./queue-db');
  });
  return { mod, calls: () => spy.mock.calls.length };
}

const KEY = { key: 'ab'.repeat(32), created: false };

describe('openQueueDb', () => {
  it('opens once and hands every caller the same connection', async () => {
    const { mod, calls } = loadQueueDb([async () => KEY]);
    const [a, b] = await Promise.all([mod.openQueueDb(), mod.openQueueDb()]);
    expect(a).toBe(b);
    expect(calls()).toBe(1);
    expect(mod.getQueueDbNotice()).toBeNull();
  });

  it('a keychain that could not give the key fails this open only — the next call tries again', async () => {
    const { mod, calls } = loadQueueDb([
      async () => {
        throw new QueueDbKeyUnavailableError('locked');
      },
      async () => KEY,
    ]);
    await expect(mod.openQueueDb()).rejects.toBeInstanceOf(QueueDbKeyUnavailableError);
    await expect(mod.openQueueDb()).resolves.toBeTruthy();
    expect(calls()).toBe(2);
  });
});
