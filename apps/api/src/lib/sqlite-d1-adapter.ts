import type { D1Database, D1PreparedStatement, D1Result, D1ExecResult } from '@cloudflare/workers-types';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Lightweight Cloudflare D1Database adapter backed by better-sqlite3 for deterministic
 * local integration testing with full SQLite foreign key and constraint enforcement.
 */
class SqlitePreparedStatement {
  private boundValues: unknown[] = [];

  constructor(
    private readonly db: Database.Database,
    private readonly sql: string,
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    this.boundValues = values.map((v) => (v === undefined ? null : v));
    return this as unknown as D1PreparedStatement;
  }

  async first<T = unknown>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...this.boundValues) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName) {
      return (row[colName] ?? null) as T | null;
    }
    return row as T;
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const results = stmt.all(...this.boundValues) as T[];
    return {
      results,
      success: true,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: results.length,
        rows_written: 0,
        last_row_id: 0,
        changed_db: false,
        changes: 0,
      },
    };
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...this.boundValues);
    return {
      results: [] as T[],
      success: true,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: 0,
        rows_written: info.changes,
        last_row_id: Number(info.lastInsertRowid),
        changed_db: info.changes > 0,
        changes: info.changes,
      },
    };
  }

  async raw<T = unknown[]>(): Promise<T[]> {
    const stmt = this.db.prepare(this.sql);
    return stmt.raw(true).all(...this.boundValues) as T[];
  }
}

export function createSqliteD1Database(filename: string = ':memory:'): {
  d1: D1Database;
  raw: Database.Database;
  applyMigrations: (migrationsDir: string) => void;
  close: () => void;
} {
  const sqlite = new Database(filename);
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('journal_mode = WAL');

  const d1 = {
    prepare(query: string): D1PreparedStatement {
      return new SqlitePreparedStatement(sqlite, query) as unknown as D1PreparedStatement;
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const results: D1Result<T>[] = [];
      const tx = sqlite.transaction(() => {
        for (const st of statements) {
          const impl = st as unknown as {
            db: Database.Database;
            sql: string;
            boundValues: unknown[];
          };
          const prepared = impl.db.prepare(impl.sql);
          if (prepared.reader) {
            const rows = prepared.all(...impl.boundValues) as T[];
            results.push({
              results: rows,
              success: true,
              meta: {
                duration: 0,
                size_after: 0,
                rows_read: rows.length,
                rows_written: 0,
                last_row_id: 0,
                changed_db: false,
                changes: 0,
              },
            });
          } else {
            const info = prepared.run(...impl.boundValues);
            results.push({
              results: [] as T[],
              success: true,
              meta: {
                duration: 0,
                size_after: 0,
                rows_read: 0,
                rows_written: info.changes,
                last_row_id: Number(info.lastInsertRowid),
                changed_db: info.changes > 0,
                changes: info.changes,
              },
            });
          }
        }
      });
      tx();
      return results;
    },
    async exec(query: string): Promise<D1ExecResult> {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
    async dump(): Promise<ArrayBuffer> {
      const buf = sqlite.serialize();
      const copy = new Uint8Array(buf.byteLength);
      copy.set(buf);
      return copy.buffer;
    },
    withSession() {
      return d1;
    },
  } as unknown as D1Database;

  return {
    d1,
    raw: sqlite,
    applyMigrations(migrationsDir: string) {
      const files = fs
        .readdirSync(migrationsDir)
        .filter((f) => f.endsWith('.sql'))
        .sort();
      for (const file of files) {
        const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
        sqlite.exec(sql);
      }
    },
    close() {
      sqlite.close();
    },
  };
}
