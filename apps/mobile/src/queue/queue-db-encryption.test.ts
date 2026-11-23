import { QUEUE_DB_NAME, openEncryptedQueueDb } from './queue-db-encryption';
import { SimulatedCrash, createFakeQueueDbFiles } from './test-support/fake-queue-db-files';

const KEY = 'ab'.repeat(32);
const OTHER_KEY = 'cd'.repeat(32);
const ROWS = { local_meetings: 2, pending_ops: 3, pending_segments: 120, pending_translations: 7 };
const now = () => 1_700_000_000_000;

describe('openEncryptedQueueDb', () => {
  it('a fresh install creates the database encrypted, keyed before any statement', async () => {
    const t = createFakeQueueDbFiles();
    const { db, notice } = await openEncryptedQueueDb(t.files, KEY, now);
    expect(notice).toBeNull();
    expect(t.log.sql[0]).toBe(`PRAGMA key = "x'${KEY}'"`);
    await expect(db.getFirstAsync('SELECT count(*) AS n FROM sqlite_master')).resolves.toBeTruthy();
  });

  it('exclusive transactions (a new native connection in expo-sqlite) are keyed too — every queue write uses one', async () => {
    const t = createFakeQueueDbFiles();
    t.encrypted(QUEUE_DB_NAME, KEY, ROWS);
    const { db } = await openEncryptedQueueDb(t.files, KEY, now);
    await expect(db.withExclusiveTransactionAsync(async (txn) => void (await txn.runAsync('INSERT INTO pending_segments VALUES (1)')))).resolves.toBeUndefined();
    const fresh = await openEncryptedQueueDb(createFakeQueueDbFiles().files, KEY, now);
    await expect(fresh.db.withExclusiveTransactionAsync(async (txn) => void (await txn.runAsync('INSERT INTO x VALUES (1)')))).resolves.toBeUndefined();
  });

  it('both connections wait for each other instead of failing at once with SQLITE_BUSY', async () => {
    const t = createFakeQueueDbFiles();
    t.encrypted(QUEUE_DB_NAME, KEY, ROWS);
    const { db } = await openEncryptedQueueDb(t.files, KEY, now);
    await db.withExclusiveTransactionAsync(async () => undefined);
    expect(t.log.sql.filter((s) => s.startsWith('PRAGMA busy_timeout'))).toHaveLength(2);
  });

  it('a committed transaction is not reported as failed when closing its connection fails afterwards', async () => {
    const t = createFakeQueueDbFiles();
    t.encrypted(QUEUE_DB_NAME, KEY, ROWS);
    const { db } = await openEncryptedQueueDb(t.files, KEY, now);
    t.control.closeThrows = new Error('close failed');
    await expect(db.withExclusiveTransactionAsync(async () => undefined)).resolves.toBeUndefined();
  });

  it('opens an already encrypted database with its key and migrates nothing', async () => {
    const t = createFakeQueueDbFiles();
    t.encrypted(QUEUE_DB_NAME, KEY, ROWS);
    const { notice } = await openEncryptedQueueDb(t.files, KEY, now);
    expect(notice).toBeNull();
    expect(t.log.moves).toEqual([]);
    expect(t.log.sql.some((s) => s.includes('sqlcipher_export'))).toBe(false);
  });

  it('encrypts an existing plain database in place, keeping every row of every table', async () => {
    const t = createFakeQueueDbFiles();
    t.plain(QUEUE_DB_NAME, ROWS);
    const { notice } = await openEncryptedQueueDb(t.files, KEY, now);
    expect(notice).toBeNull();
    expect(t.disk.get(QUEUE_DB_NAME)).toEqual({ state: 'encrypted', key: KEY, tables: ROWS });
    expect([...t.disk.keys()]).toEqual([QUEUE_DB_NAME]); // no plain copy left behind
  });

  it('keeps the plain database (and opens it) when the export lost a row — nothing is deleted, it retries next launch', async () => {
    const t = createFakeQueueDbFiles();
    t.plain(QUEUE_DB_NAME, ROWS);
    t.control.exportDropsRowOf = 'pending_segments';
    const { db, notice } = await openEncryptedQueueDb(t.files, KEY, now);
    expect(notice).toBe('left-unencrypted');
    expect(t.disk.get(QUEUE_DB_NAME)).toEqual({ state: 'plain', tables: ROWS });
    expect([...t.disk.keys()]).toEqual([QUEUE_DB_NAME]); // the partial export is gone
    expect(t.log.sql.at(-1)).toBe('PRAGMA busy_timeout = 5000'); // this connection waits on locks too
    await expect(db.getFirstAsync('SELECT count(*) AS n FROM sqlite_master')).resolves.toBeTruthy();
  });

  it('an export that fails outright (disk full) keeps the plain database usable instead of failing every launch', async () => {
    const t = createFakeQueueDbFiles();
    t.plain(QUEUE_DB_NAME, ROWS);
    t.control.exportThrows = new Error('database or disk is full');
    const { notice } = await openEncryptedQueueDb(t.files, KEY, now);
    expect(notice).toBe('left-unencrypted');
    expect(t.disk.get(QUEUE_DB_NAME)).toEqual({ state: 'plain', tables: ROWS });
    expect([...t.disk.keys()]).toEqual([QUEUE_DB_NAME]);
  });

  it('a read error that is not a wrong key (I/O, busy) is thrown, never treated as "unreadable" — nothing is set aside', async () => {
    const t = createFakeQueueDbFiles();
    t.encrypted(QUEUE_DB_NAME, KEY, ROWS);
    t.control.readThrows = new Error('disk I/O error');
    await expect(openEncryptedQueueDb(t.files, KEY, now)).rejects.toThrow('disk I/O error');
    expect([...t.disk.keys()]).toEqual([QUEUE_DB_NAME]);
  });

  it.each([1, 2])('the app dying after move %i of the swap loses nothing: the next launch finishes the job', async (crashAt) => {
    const t = createFakeQueueDbFiles();
    t.plain(QUEUE_DB_NAME, ROWS);
    t.control.crashAfterMoves = crashAt;
    await expect(openEncryptedQueueDb(t.files, KEY, now)).rejects.toBeInstanceOf(SimulatedCrash);
    t.resetCrash();
    const { notice } = await openEncryptedQueueDb(t.files, KEY, now);
    expect(notice).toBeNull();
    expect(t.disk.get(QUEUE_DB_NAME)).toEqual({ state: 'encrypted', key: KEY, tables: ROWS });
    expect([...t.disk.keys()]).toEqual([QUEUE_DB_NAME]);
  });

  it('a stale half-written export from an earlier attempt is discarded, never swapped in', async () => {
    const t = createFakeQueueDbFiles();
    t.plain(QUEUE_DB_NAME, ROWS);
    t.encrypted('meetio-queue.encrypting.db', KEY, { pending_segments: 5 });
    await openEncryptedQueueDb(t.files, KEY, now);
    expect(t.disk.get(QUEUE_DB_NAME)?.tables).toEqual(ROWS);
  });

  it('a database the key cannot open is set aside (not deleted) and a fresh one is started, with a notice', async () => {
    const t = createFakeQueueDbFiles();
    t.encrypted(QUEUE_DB_NAME, OTHER_KEY, ROWS);
    const { db, notice } = await openEncryptedQueueDb(t.files, KEY, now);
    expect(notice).toBe('reset-unreadable');
    expect(t.disk.get(`meetio-queue.unreadable-${now()}.db`)).toEqual({ state: 'encrypted', key: OTHER_KEY, tables: ROWS });
    expect(t.disk.get(QUEUE_DB_NAME)).toMatchObject({ tables: {} });
    await expect(db.getFirstAsync('SELECT count(*) AS n FROM sqlite_master')).resolves.toBeTruthy();
  });
});
