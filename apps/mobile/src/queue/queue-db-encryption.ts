import type { SqlDb } from './queue-db';

/**
 * At-rest encryption of the on-device queue (SQLCipher). The queue holds transcript segments not yet
 * acknowledged by the server, so it is personal data on disk; this module opens it encrypted, turns
 * a pre-encryption plain database into an encrypted one without losing a row — even if the app dies
 * half-way — and never deletes data it could not read: it sets it aside and starts afresh.
 *
 * File operations and raw connections come in through `QueueDbFiles` (expo-file-system + expo-sqlite
 * in the app, `queue-db-files-native.ts`; a fake disk in tests).
 */
export const QUEUE_DB_NAME = 'meetio-queue.db';
const ENCRYPTING_NAME = 'meetio-queue.encrypting.db';
const PLAIN_OLD_NAME = 'meetio-queue.plain-old.db';

export type DbFileState = 'missing' | 'plain' | 'encrypted';

export interface SqlDbHandle extends SqlDb {
  closeAsync(): Promise<void>;
}

export interface QueueDbFiles {
  /** From the file's first 16 bytes: SQLite's plain header, or anything else (encrypted). */
  state(name: string): Promise<DbFileState>;
  exists(name: string): boolean;
  /** Moves the database with its `-wal` / `-shm` companions, replacing what is at `to`. */
  move(from: string, to: string): Promise<void>;
  /** Removes the database with its companions. */
  remove(name: string): Promise<void>;
  /** A raw connection, no key applied (creates the file when missing). */
  open(name: string): Promise<SqlDbHandle>;
  /** Another native connection to the same file, no key applied — what expo-sqlite's exclusive transactions use. */
  openNewConnection(name: string): Promise<SqlDbHandle>;
  /** Absolute path, for ATTACH. */
  path(name: string): string;
}

/**
 * - `reset-unreadable`: the database could not be opened with this phone's key (keychain wiped, a backup
 *   restored on another phone). It was set aside and a new, empty queue started.
 * - `left-unencrypted`: encrypting the plain database did not verify; it stays plain this run and is
 *   retried on the next launch.
 */
export type QueueDbNotice = 'reset-unreadable' | 'left-unencrypted' | null;

const keyClause = (key: string) => `"x'${key}'"`;
const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;
const quotePath = (path: string) => `'${path.replace(/'/g, "''")}'`;

/** Two connections write this file (the main one, and the one of each exclusive transaction): wait for a lock instead of failing at once. */
const BUSY_TIMEOUT_MS = 5000;

async function applyKey(db: SqlDbHandle, key: string): Promise<void> {
  await db.execAsync(`PRAGMA key = ${keyClause(key)}`);
  await db.execAsync(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
}

/**
 * expo-sqlite runs `withExclusiveTransactionAsync` on a NEW native connection, which would not have the
 * key — every queue write would fail with "file is not a database". The same transaction, done here on a
 * connection keyed before its first statement.
 */
function withKeyedTransactions(db: SqlDbHandle, files: QueueDbFiles, key: string): SqlDbHandle {
  db.withExclusiveTransactionAsync = async (task) => {
    const txn = await files.openNewConnection(QUEUE_DB_NAME);
    try {
      await applyKey(txn, key);
      await txn.execAsync('BEGIN');
      try {
        await task(txn);
        await txn.execAsync('COMMIT');
      } catch (error) {
        await txn.execAsync('ROLLBACK').catch(() => undefined);
        throw error;
      }
    } finally {
      // After COMMIT the data is on disk; a failing close must not report the write as failed (it would be retried).
      await txn.closeAsync().catch(() => undefined);
    }
  };
  return db;
}

/** What SQLite says when the key does not open the file (SQLITE_NOTADB). */
const isWrongKey = (error: unknown) => error instanceof Error && /file is not a database|SQLITE_NOTADB/i.test(error.message);

/**
 * Reading the schema is the first thing that touches the pages: a wrong key fails here. Only that
 * failure means "unreadable"; any other error (I/O, busy) is thrown — setting the queue aside for a
 * passing disk hiccup would lose segments that are perfectly readable on the next launch.
 */
async function canRead(db: SqlDbHandle): Promise<boolean> {
  try {
    await db.getFirstAsync('SELECT count(*) AS n FROM sqlite_master');
    return true;
  } catch (error) {
    if (isWrongKey(error)) return false;
    await db.closeAsync().catch(() => undefined);
    throw error;
  }
}

/**
 * Finishes or undoes a swap the app died in the middle of. The swap is: export → move the plain DB
 * aside → move the export in → remove the plain copy. Any prefix of that leaves a state handled here.
 */
async function recoverInterruptedSwap(files: QueueDbFiles): Promise<void> {
  if (!files.exists(QUEUE_DB_NAME) && files.exists(PLAIN_OLD_NAME)) {
    // Died between the two moves: the export is complete (it was verified before the first move).
    if (files.exists(ENCRYPTING_NAME)) await files.move(ENCRYPTING_NAME, QUEUE_DB_NAME);
    else await files.move(PLAIN_OLD_NAME, QUEUE_DB_NAME);
  }
  if (files.exists(PLAIN_OLD_NAME) && (await files.state(QUEUE_DB_NAME)) === 'encrypted') await files.remove(PLAIN_OLD_NAME);
  // Anything still called "encrypting" is an export that never got verified.
  if (files.exists(ENCRYPTING_NAME)) await files.remove(ENCRYPTING_NAME);
}

/** Exports the plain database into an encrypted copy and checks every table's row count. */
async function exportVerified(files: QueueDbFiles, key: string): Promise<boolean> {
  const plain = await files.open(QUEUE_DB_NAME);
  let verified = false;
  try {
    const tables = await plain.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");
    await plain.execAsync(`ATTACH DATABASE ${quotePath(files.path(ENCRYPTING_NAME))} AS enc KEY ${keyClause(key)}`);
    try {
      await plain.getFirstAsync("SELECT sqlcipher_export('enc')");
      verified = true;
      for (const { name } of tables) {
        const before = await plain.getFirstAsync<{ n: number }>(`SELECT count(*) AS n FROM main.${quoteIdent(name)}`);
        const after = await plain.getFirstAsync<{ n: number }>(`SELECT count(*) AS n FROM enc.${quoteIdent(name)}`);
        if (before?.n !== after?.n) verified = false;
      }
    } finally {
      await plain.execAsync('DETACH DATABASE enc');
    }
  } finally {
    await plain.closeAsync();
  }
  return verified;
}

/**
 * Encrypts the plain database in place. Export failures (an error or a row-count mismatch) leave the
 * plain database as it was. The swap after a verified export is not caught: if the app dies there,
 * `recoverInterruptedSwap` finishes it on the next launch.
 */
async function encryptPlainDb(files: QueueDbFiles, key: string): Promise<boolean> {
  if (!(await exportVerified(files, key).catch(() => false))) {
    if (files.exists(ENCRYPTING_NAME)) await files.remove(ENCRYPTING_NAME);
    return false;
  }
  await files.move(QUEUE_DB_NAME, PLAIN_OLD_NAME);
  await files.move(ENCRYPTING_NAME, QUEUE_DB_NAME);
  await files.remove(PLAIN_OLD_NAME);
  return true;
}

/** Opens the queue database encrypted with `key`, migrating or setting aside what is on disk as needed. */
export async function openEncryptedQueueDb(files: QueueDbFiles, key: string, now: () => number): Promise<{ db: SqlDbHandle; notice: QueueDbNotice }> {
  await recoverInterruptedSwap(files);

  if ((await files.state(QUEUE_DB_NAME)) === 'plain' && !(await encryptPlainDb(files, key))) {
    // Keep the data reachable rather than lose it: this run uses the plain file as before.
    const plain = await files.open(QUEUE_DB_NAME);
    await plain.execAsync(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    return { db: plain, notice: 'left-unencrypted' };
  }

  const db = await files.open(QUEUE_DB_NAME);
  await applyKey(db, key);
  if (await canRead(db)) return { db: withKeyedTransactions(db, files, key), notice: null };

  await db.closeAsync();
  await files.move(QUEUE_DB_NAME, `meetio-queue.unreadable-${now()}.db`);
  const fresh = await files.open(QUEUE_DB_NAME);
  await applyKey(fresh, key);
  return { db: withKeyedTransactions(fresh, files, key), notice: 'reset-unreadable' };
}
