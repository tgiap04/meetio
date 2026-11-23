import { File } from 'expo-file-system';
import { defaultDatabaseDirectory, openDatabaseAsync } from 'expo-sqlite';
import type { DbFileState, QueueDbFiles, SqlDbHandle } from './queue-db-encryption';

/** Every plain SQLite file starts with these 16 bytes; an SQLCipher file starts with random salt. */
const SQLITE_HEADER = 'SQLite format 3\0';
/** A WAL database is up to three files; they move and go together. */
const COMPANIONS = ['', '-wal', '-shm'];

const directoryPath = (): string => String(defaultDatabaseDirectory).replace(/^file:\/\//, '');
const fileAt = (name: string) => new File(`file://${directoryPath()}/${name}`);

/** The queue database's files on the device (expo-file-system) and raw connections to them (expo-sqlite). */
export const nativeQueueDbFiles: QueueDbFiles = {
  async state(name): Promise<DbFileState> {
    const file = fileAt(name);
    if (!file.exists || file.size === 0) return 'missing'; // an empty file is a database not yet written
    const handle = file.open();
    try {
      const header = String.fromCharCode(...handle.readBytes(16));
      return header === SQLITE_HEADER ? 'plain' : 'encrypted';
    } finally {
      handle.close();
    }
  },

  exists: (name) => fileAt(name).exists,

  async move(from, to) {
    for (const suffix of COMPANIONS) {
      const source = fileAt(from + suffix);
      const target = fileAt(to + suffix);
      // A stale -wal left at the target would be replayed into the database moved there: never keep it.
      if (target.exists) target.delete();
      if (source.exists) await source.move(target);
    }
  },

  async remove(name) {
    for (const suffix of COMPANIONS) {
      const file = fileAt(name + suffix);
      if (file.exists) file.delete();
    }
  },

  open: async (name) => (await openDatabaseAsync(name)) as unknown as SqlDbHandle,

  openNewConnection: async (name) => (await openDatabaseAsync(name, { useNewConnection: true })) as unknown as SqlDbHandle,

  path: (name) => `${directoryPath()}/${name}`,
};
