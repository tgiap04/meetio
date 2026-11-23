import type { DbFileState, QueueDbFiles, SqlDbHandle } from '../queue-db-encryption';

/**
 * Test-only disk for the queue's encryption: each file is plain or encrypted (with its key) and holds
 * a row count per table. The fake connection understands exactly the SQL `queue-db-encryption.ts`
 * sends, behaves like SQLCipher where it matters (a wrong key or a key on a plain file reads as "file
 * is not a database"), and can be told to crash mid-way.
 */
interface FakeFile {
  state: Exclude<DbFileState, 'missing'>;
  key?: string;
  tables: Record<string, number>;
  /** Created by this open and still empty: the first `PRAGMA key` makes it an encrypted database, as in SQLCipher. */
  fresh?: boolean;
}

export class SimulatedCrash extends Error {}

export function createFakeQueueDbFiles() {
  const disk = new Map<string, FakeFile>();
  const control = {
    /** The app dies right after this many successful moves. */
    crashAfterMoves: Infinity,
    /** `sqlcipher_export` copies one row fewer of this table. */
    exportDropsRowOf: null as string | null,
    /** `sqlcipher_export` itself fails (disk full, SQLCipher missing). */
    exportThrows: null as Error | null,
    /** Reading the schema fails for a reason other than the key (I/O error, busy). */
    readThrows: null as Error | null,
    /** `closeAsync` fails. */
    closeThrows: null as Error | null,
  };
  const log = { moves: [] as string[], removed: [] as string[], sql: [] as string[] };
  let moves = 0;

  function connection(name: string): SqlDbHandle {
    let key: string | null = null;
    let attached: { name: string; key: string } | null = null;
    const file = () => disk.get(name)!;
    const readable = () => {
      const f = file();
      if (f.state === 'encrypted' ? key !== f.key : key !== null) throw new Error('file is not a database');
    };
    const tableOf = (sql: string) => /"([^"]+)"/.exec(sql)![1];

    const db: SqlDbHandle = {
      async execAsync(sql) {
        log.sql.push(sql);
        const keyMatch = /^PRAGMA key = "x'([0-9a-f]+)'"/.exec(sql);
        const attach = /^ATTACH DATABASE '(.+)' AS enc KEY "x'([0-9a-f]+)'"/.exec(sql);
        if (keyMatch) {
          key = keyMatch[1];
          const f = file();
          if (f.fresh) Object.assign(f, { state: 'encrypted', key, fresh: undefined });
        }
        else if (attach) {
          attached = { name: attach[1].replace(/^\/db\//, ''), key: attach[2] };
          disk.set(attached.name, { state: 'encrypted', key: attached.key, tables: {} });
        } else if (sql.startsWith('DETACH')) attached = null;
        else if (sql.startsWith('PRAGMA busy_timeout')) return; // a connection setting: reads no page, works under any key
        else readable();
      },
      async runAsync() {
        readable();
        return { changes: 0 };
      },
      async getAllAsync<T>(sql: string) {
        log.sql.push(sql);
        readable();
        return Object.keys(file().tables).map((t) => ({ name: t })) as T[];
      },
      async getFirstAsync<T>(sql: string) {
        log.sql.push(sql);
        readable();
        if (sql.includes('sqlite_master') && control.readThrows) throw control.readThrows;
        if (sql.includes('sqlcipher_export')) {
          if (control.exportThrows) throw control.exportThrows;
          const target = disk.get(attached!.name)!;
          for (const [t, n] of Object.entries(file().tables)) target.tables[t] = n - (control.exportDropsRowOf === t ? 1 : 0);
          return {} as T;
        }
        if (sql.includes('sqlite_master')) return { n: Object.keys(file().tables).length } as T;
        const table = tableOf(sql);
        const source = sql.includes('enc."') ? disk.get(attached!.name)! : file();
        return { n: source.tables[table] ?? 0 } as T;
      },
      // Like expo-sqlite: the transaction runs on a NEW native connection, which has no key yet.
      async withExclusiveTransactionAsync(task) {
        await task(connection(name));
      },
      async closeAsync() {
        log.sql.push(`close ${name}`);
        if (control.closeThrows) throw control.closeThrows;
      },
    };
    return db;
  }

  const files: QueueDbFiles = {
    async state(name) {
      return disk.get(name)?.state ?? 'missing';
    },
    exists: (name) => disk.has(name),
    async move(from, to) {
      disk.set(to, disk.get(from)!);
      disk.delete(from);
      log.moves.push(`${from}→${to}`);
      if (++moves >= control.crashAfterMoves) throw new SimulatedCrash(`crashed after ${moves} moves`);
    },
    async remove(name) {
      disk.delete(name);
      log.removed.push(name);
    },
    async open(name) {
      if (!disk.has(name)) disk.set(name, { state: 'plain', tables: {}, fresh: true }); // SQLite creates it
      return connection(name);
    },
    async openNewConnection(name) {
      log.sql.push(`new connection ${name}`);
      return connection(name);
    },
    path: (name) => `/db/${name}`,
  };

  return {
    files,
    disk,
    control,
    log,
    /** A plain (pre-encryption) queue database with these row counts. */
    plain: (name: string, tables: Record<string, number>) => disk.set(name, { state: 'plain', tables }),
    encrypted: (name: string, key: string, tables: Record<string, number>) => disk.set(name, { state: 'encrypted', key, tables }),
    resetCrash: () => {
      moves = 0;
      control.crashAfterMoves = Infinity;
    },
  };
}
