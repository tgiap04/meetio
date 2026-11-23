import * as SecureStore from 'expo-secure-store';
import { QUEUE_DB_KEY_NAME, QueueDbKeyUnavailableError, getOrCreateQueueDbKey } from './queue-db-key';

jest.mock('expo-crypto', () => ({
  getRandomBytesAsync: jest.fn(async (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 0xff)),
}));

const getItem = SecureStore.getItemAsync as jest.Mock;
const setItem = SecureStore.setItemAsync as jest.Mock;

describe('getOrCreateQueueDbKey', () => {
  beforeEach(async () => {
    await SecureStore.deleteItemAsync(QUEUE_DB_KEY_NAME);
    jest.clearAllMocks();
  });

  it('first run: creates a 256-bit key as 64 hex chars, stored readable after the first unlock and on this device only', async () => {
    const { key, created } = await getOrCreateQueueDbKey();
    expect(created).toBe(true);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(setItem).toHaveBeenCalledWith(QUEUE_DB_KEY_NAME, key, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
  });

  it('later runs read the same key back and never write a new one', async () => {
    const first = await getOrCreateQueueDbKey();
    setItem.mockClear();
    const again = await getOrCreateQueueDbKey();
    expect(again).toEqual({ key: first.key, created: false });
    expect(setItem).not.toHaveBeenCalled();
    expect(getItem).toHaveBeenLastCalledWith(QUEUE_DB_KEY_NAME, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
  });

  it('a keychain that cannot be read is an error — never a reason to create a key over the existing one', async () => {
    getItem.mockRejectedValueOnce(new Error('keychain locked'));
    await expect(getOrCreateQueueDbKey()).rejects.toBeInstanceOf(QueueDbKeyUnavailableError);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('a stored value that is not a key is treated as unavailable, not silently replaced', async () => {
    await SecureStore.setItemAsync(QUEUE_DB_KEY_NAME, 'not-hex');
    setItem.mockClear();
    await expect(getOrCreateQueueDbKey()).rejects.toBeInstanceOf(QueueDbKeyUnavailableError);
    expect(setItem).not.toHaveBeenCalled();
  });
});
