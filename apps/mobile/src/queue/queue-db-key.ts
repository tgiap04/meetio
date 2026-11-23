import { getRandomBytesAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

export const QUEUE_DB_KEY_NAME = 'meetio.queue_db_key';

/**
 * Readable once the phone has been unlocked after boot — recording goes on with the screen locked and
 * must still reach its queue — and never leaves this device: an iCloud backup of the encrypted
 * database restored onto another phone finds no key and is set aside, not read.
 */
const KEY_OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const KEY_PATTERN = /^[0-9a-f]{64}$/;

/** The keychain could not give the key. Creating a new one would orphan the existing database, so nothing is created. */
export class QueueDbKeyUnavailableError extends Error {
  constructor(reason: string) {
    super(`Queue database key unavailable (${reason})`);
    this.name = 'QueueDbKeyUnavailableError';
  }
}

/** The SQLCipher key of the on-device queue: 256 random bits as hex, made on first use. Never logged, never sent. */
export async function getOrCreateQueueDbKey(): Promise<{ key: string; created: boolean }> {
  let stored: string | null;
  try {
    stored = await SecureStore.getItemAsync(QUEUE_DB_KEY_NAME, KEY_OPTIONS);
  } catch (error) {
    throw new QueueDbKeyUnavailableError(error instanceof Error ? error.name : 'read failed');
  }
  if (stored !== null) {
    if (!KEY_PATTERN.test(stored)) throw new QueueDbKeyUnavailableError('malformed');
    return { key: stored, created: false };
  }
  const bytes = await getRandomBytesAsync(32);
  const key = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  await SecureStore.setItemAsync(QUEUE_DB_KEY_NAME, key, KEY_OPTIONS);
  return { key, created: true };
}
