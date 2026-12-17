import type { SqlExecutor, SqlParam, SqlRunResult } from '@anodos/local-core';

// Self-contained inline WASM SQLite 3 for Web (zero external .wasm fetch, zero COOP/COEP headers)
// eslint-disable-next-line @typescript-eslint/no-require-imports
const initSqlJs = require('sql.js/dist/sql-wasm-inline.js') as (cfg?: Record<string, unknown>) => Promise<{
  Database: new (data?: Uint8Array) => SqlJsDb;
}>;

interface SqlJsStatement {
  bind(params?: SqlParam[]): boolean;
  step(): boolean;
  getAsObject(): Record<string, unknown>;
  free(): void;
}

interface SqlJsDb {
  run(sql: string, params?: SqlParam[]): void;
  exec(sql: string): unknown[];
  prepare(sql: string): SqlJsStatement;
  getRowsModified(): number;
  export(): Uint8Array;
}

const IDB_NAME = 'anodos_local_sqlite_v2';
const IDB_STORE = 'db_snapshots';
const IDB_KEY = 'primary';

async function loadPersistedBytes(): Promise<Uint8Array | undefined> {
  if (typeof indexedDB === 'undefined') return undefined;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(IDB_STORE, 'readonly');
        const getReq = tx.objectStore(IDB_STORE).get(IDB_KEY);
        getReq.onsuccess = () => {
          const val = getReq.result;
          db.close();
          if (val instanceof Uint8Array) resolve(val);
          else if (val instanceof ArrayBuffer) resolve(new Uint8Array(val));
          else resolve(undefined);
        };
        getReq.onerror = () => {
          db.close();
          resolve(undefined);
        };
      };
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

async function savePersistedBytes(bytes: Uint8Array): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(bytes, IDB_KEY);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Web SQLite 3 adapter backed by `sql.js` inline WASM + IndexedDB binary persistence.
 * Executes the exact same 24-table SQL schema as native Android/iOS without COOP/COEP headers.
 */
export async function openPlatformSqliteExecutor(): Promise<SqlExecutor> {
  const SQL = await initSqlJs();
  const initialBytes = await loadPersistedBytes();
  const db = new SQL.Database(initialBytes);
  db.run('PRAGMA foreign_keys = ON;');

  let txDepth = 0;
  let transactionTail = Promise.resolve();
  let spSeq = 0;
  let dirty = false;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;

  const schedulePersist = () => {
    if (txDepth > 0) {
      dirty = true;
      return;
    }
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      void savePersistedBytes(db.export());
    }, 60);
  };

  const flushPersistNow = async () => {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    await savePersistedBytes(db.export());
  };

  return {
    async exec(sql: string): Promise<void> {
      db.exec(sql);
      schedulePersist();
    },
    async run(sql: string, params: SqlParam[] = []): Promise<SqlRunResult> {
      db.run(sql, params);
      const changes = db.getRowsModified();
      schedulePersist();
      return { changes };
    },
    async get<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | null> {
      const stmt = db.prepare(sql);
      try {
        if (params.length > 0) stmt.bind(params);
        if (!stmt.step()) return null;
        return stmt.getAsObject() as T;
      } finally {
        stmt.free();
      }
    },
    async all<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
      const stmt = db.prepare(sql);
      const rows: T[] = [];
      try {
        if (params.length > 0) stmt.bind(params);
        while (stmt.step()) {
          rows.push(stmt.getAsObject() as T);
        }
        return rows;
      } finally {
        stmt.free();
      }
    },
    async transaction<T>(fn: () => Promise<T>): Promise<T> {
      const run = async () => {
        const sp = `sp_${++spSeq}`;
        txDepth += 1;
        db.run(`SAVEPOINT ${sp}`);
        try {
          const res = await fn();
          db.run(`RELEASE SAVEPOINT ${sp}`);
          txDepth = Math.max(0, txDepth - 1);
          if (txDepth === 0 && dirty) {
            dirty = false;
            await flushPersistNow();
          }
          return res;
        } catch (err) {
          try {
            db.run(`ROLLBACK TO SAVEPOINT ${sp}`);
            db.run(`RELEASE SAVEPOINT ${sp}`);
          } catch {
            // ignore if savepoint already rolled back by outer failure
          }
          txDepth = Math.max(0, txDepth - 1);
          throw err;
        }
      };
      const next = transactionTail.then(run);
      transactionTail = next.then(() => undefined, () => undefined);
      return next;
    },
  };
}
