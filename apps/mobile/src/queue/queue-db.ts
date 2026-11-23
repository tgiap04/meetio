import { getOrCreateQueueDbKey } from './queue-db-key';
import { openEncryptedQueueDb, type QueueDbNotice } from './queue-db-encryption';
import { nativeQueueDbFiles } from './queue-db-files-native';

/**
 * The on-disk transcript queue (Phase 08, US-14/15). RAM dies with the app; every finalised segment
 * lands here in a transaction BEFORE anything is sent, and leaves only on the server's `segment_ack`.
 *
 * `SqlDb` is the slice of expo-sqlite's `SQLiteDatabase` the queue uses — tests run the same SQL on
 * Node's built-in `node:sqlite` through an adapter, so the queries are exercised for real.
 *
 * At rest it is encrypted with SQLCipher (queue-db-encryption.ts); the 256-bit key lives in the
 * Keychain / Keystore on this device only (queue-db-key.ts).
 *
 * Backup: Android excludes app data via `allowBackup: false` (app.config.ts). iOS keeps expo-sqlite
 * databases under Documents, which iCloud backs up, and exposes no way to exclude a file — what a
 * backup holds is the encrypted file, unreadable without this phone's key.
 */
export type SqlParam = string | number | null;

export interface SqlDb {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params?: SqlParam[]): Promise<{ changes: number }>;
  getAllAsync<T>(sql: string, params?: SqlParam[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, params?: SqlParam[]): Promise<T | null>;
  withExclusiveTransactionAsync(task: (txn: SqlDb) => Promise<void>): Promise<void>;
}

export const QUEUE_SCHEMA = `
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS local_meetings (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  create_body TEXT NOT NULL,
  server_created INTEGER NOT NULL DEFAULT 0,
  last_seq INTEGER NOT NULL DEFAULT 0,
  paused_ms INTEGER NOT NULL DEFAULT 0,
  paused_at INTEGER,
  blocked TEXT,
  recognition_mode TEXT
);
CREATE TABLE IF NOT EXISTS pending_ops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meeting_id TEXT NOT NULL,
  op TEXT NOT NULL,
  at INTEGER NOT NULL,
  last_seq INTEGER
);
CREATE TABLE IF NOT EXISTS pending_segments (
  meeting_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  text TEXT NOT NULL,
  started_at_ms INTEGER NOT NULL,
  ended_at_ms INTEGER NOT NULL,
  gap_before_ms INTEGER,
  PRIMARY KEY (meeting_id, seq)
);
CREATE TABLE IF NOT EXISTS query_cache (
  owner_id TEXT PRIMARY KEY NOT NULL,
  body TEXT NOT NULL,
  saved_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pending_translations (
  meeting_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  text TEXT NOT NULL,
  translated_to TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (meeting_id, seq)
);
`;

/*
 * Phase 21 added `pending_translations`: `CREATE TABLE IF NOT EXISTS` above creates it in an existing
 * database on open, so it needs no step in `migrateQueueSchema`.
 */

/**
 * Databases created before Phase 18 have no `recognition_mode` column. Every meeting in them was
 * recorded on-device, so they are backfilled as such — resume must never move them to the server.
 * `CREATE TABLE IF NOT EXISTS` cannot add a column to an existing table, hence this step.
 */
export async function migrateQueueSchema(db: SqlDb): Promise<void> {
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(local_meetings)');
  if (columns.some((c) => c.name === 'recognition_mode')) return;
  await db.execAsync(`ALTER TABLE local_meetings ADD COLUMN recognition_mode TEXT;
UPDATE local_meetings SET recognition_mode = 'on_device';`);
}

let opening: Promise<SqlDb> | null = null;
let notice: QueueDbNotice = null;

/** What opening the queue had to do that the user should hear about (set once `openQueueDb` resolved). */
export const getQueueDbNotice = (): QueueDbNotice => notice;

/**
 * One shared connection for the app (WAL); exclusive transactions run on a second, keyed connection and both
 * wait on locks (busy_timeout, queue-db-encryption.ts). A failed open
 * (the keychain could not give the key) is not cached: the next call tries again.
 */
export function openQueueDb(): Promise<SqlDb> {
  opening ??= (async () => {
    const { key } = await getOrCreateQueueDbKey();
    const opened = await openEncryptedQueueDb(nativeQueueDbFiles, key, Date.now);
    notice = opened.notice;
    await opened.db.execAsync(QUEUE_SCHEMA);
    await migrateQueueSchema(opened.db);
    return opened.db as SqlDb;
  })().catch((error: unknown) => {
    opening = null;
    throw error;
  });
  return opening;
}
