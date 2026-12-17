import * as SQLite from 'expo-sqlite';
import type { SqlExecutor, SqlParam, SqlRunResult } from '@anodos/local-core';

const DB_NAME = 'anodos_local_v2.db';

/**
 * Native Android & iOS SQLite adapter backed by `expo-sqlite` with WAL journaling,
 * busy timeout, foreign key enforcement, and serialized ACID transactions so concurrent
 * background Codeforces catalog syncs and foreground ML updates never collide.
 * Zero `sql.js` bytes are bundled into native builds.
 */
export async function openPlatformSqliteExecutor(): Promise<SqlExecutor & { close?: () => Promise<void> }> {
  const db = await SQLite.openDatabaseAsync(DB_NAME);
  try {
    await db.execAsync('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  } catch (error) {
    await db.closeAsync().catch(() => {});
    throw error;
  }

  let spSeq = 0;
  let txChain: Promise<unknown> = Promise.resolve();

  const executor: SqlExecutor & { close: () => Promise<void> } = {
    close: () => db.closeAsync(),
    async exec(sql: string): Promise<void> {
      await db.execAsync(sql);
    },
    async run(sql: string, params: SqlParam[] = []): Promise<SqlRunResult> {
      const result = await db.runAsync(sql, params);
      return { changes: result.changes };
    },
    async get<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | null> {
      const row = await db.getFirstAsync<T>(sql, params);
      return row ?? null;
    },
    async all<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
      return db.getAllAsync<T>(sql, params);
    },
    async transaction<T>(fn: () => Promise<T>): Promise<T> {
      const runTx = async (): Promise<T> => {
        const sp = `sp_${++spSeq}`;
        await db.execAsync(`SAVEPOINT ${sp}`);
        try {
          const res = await fn();
          await db.execAsync(`RELEASE SAVEPOINT ${sp}`);
          return res;
        } catch (err) {
          try {
            await db.execAsync(`ROLLBACK TO SAVEPOINT ${sp}`);
            await db.execAsync(`RELEASE SAVEPOINT ${sp}`);
          } catch {
            // ignore if outer rollback already cleared savepoint
          }
          throw err;
        }
      };

      const next = txChain.then(runTx, runTx);
      txChain = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
  };

  return executor;
}
