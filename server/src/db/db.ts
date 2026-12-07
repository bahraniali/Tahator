/**
 * Opens the SQLite database and runs work inside transactions; the only module that touches node:sqlite directly.
 *
 * Rules: every write runs inside tx(); nested tx() calls become savepoints; queries are counted per request for the slow log.
 * Never: string-concatenates user input into SQL; every value goes through a bound parameter.
 */
import { DatabaseSync, type StatementSync } from 'node:sqlite';

export type Row = Record<string, unknown>;
export type Param = string | number | bigint | null | Uint8Array;

/** A thin wrapper over DatabaseSync that counts queries and caches prepared statements. */
export class Db {
  readonly raw: DatabaseSync;
  private cache = new Map<string, StatementSync>();
  private depth = 0;
  queryCount = 0;

  constructor(file: string) {
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  }

  private stmt(sql: string): StatementSync {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      this.cache.set(sql, s);
    }
    this.queryCount++;
    return s;
  }

  /** Returns all rows of a query. */
  all<T = Row>(sql: string, ...params: Param[]): T[] {
    return this.stmt(sql).all(...params) as T[];
  }

  /** Returns the first row of a query, or undefined. */
  get<T = Row>(sql: string, ...params: Param[]): T | undefined {
    return this.stmt(sql).get(...params) as T | undefined;
  }

  /** Runs a write and returns the new row id and change count. */
  run(sql: string, ...params: Param[]): { id: number; changes: number } {
    const r = this.stmt(sql).run(...params);
    return { id: Number(r.lastInsertRowid), changes: Number(r.changes) };
  }

  /** Returns a sum as bigint, so large ledger totals never lose precision. */
  sumBig(sql: string, ...params: Param[]): bigint {
    const s = this.raw.prepare(sql);
    s.setReadBigInts(true);
    this.queryCount++;
    const row = s.get(...params) as Record<string, bigint | null> | undefined;
    const v = row ? Object.values(row)[0] : 0n;
    return typeof v === 'bigint' ? v : 0n;
  }

  /** Executes raw SQL text (migrations only). */
  exec(sql: string): void {
    this.raw.exec(sql);
  }

  /**
   * Runs fn in one transaction. The outermost call takes the write lock up front (BEGIN IMMEDIATE),
   * so two concurrent multi-step changes (for example two brokers locking one unit) never interleave.
   */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) {
      const name = `sp${this.depth}`;
      this.raw.exec(`SAVEPOINT ${name}`);
      this.depth++;
      try {
        const r = fn();
        this.raw.exec(`RELEASE ${name}`);
        return r;
      } catch (e) {
        this.raw.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
        throw e;
      } finally {
        this.depth--;
      }
    }
    this.raw.exec('BEGIN IMMEDIATE');
    this.depth = 1;
    try {
      const r = fn();
      this.raw.exec('COMMIT');
      return r;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    } finally {
      this.depth = 0;
    }
  }

  close(): void {
    this.cache.clear();
    this.raw.close();
  }
}
