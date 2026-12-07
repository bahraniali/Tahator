/**
 * Opens the SQLite database and runs work inside transactions; the only module that touches node:sqlite directly.
 *
 * Rules: every write runs inside tx(); nested tx() calls become savepoints; queries are counted per request for the slow log.
 * Never: string-concatenates user input into SQL; every value goes through a bound parameter.
 */
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';

export type Row = Record<string, unknown>;
export type Param = string | number | bigint | null | Uint8Array;

/** A thin wrapper over DatabaseSync that counts queries and caches prepared statements. */
export class Db {
  readonly raw: DatabaseSync;
  private cache = new Map<string, StatementSync>();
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
  async all<T = Row>(sql: string, ...params: Param[]): Promise<T[]> {
    return this.stmt(sql).all(...params) as T[];
  }

  /** Returns the first row of a query, or undefined. */
  async get<T = Row>(sql: string, ...params: Param[]): Promise<T | undefined> {
    return this.stmt(sql).get(...params) as T | undefined;
  }

  /** Runs a write and returns the new row id and change count. */
  async run(sql: string, ...params: Param[]): Promise<{ id: number; changes: number }> {
    const r = this.stmt(sql).run(...params);
    return { id: Number(r.lastInsertRowid), changes: Number(r.changes) };
  }

  /** Returns a sum as bigint, so large ledger totals never lose precision. */
  async sumBig(sql: string, ...params: Param[]): Promise<bigint> {
    const s = this.raw.prepare(sql);
    s.setReadBigInts(true);
    this.queryCount++;
    const row = s.get(...params) as Record<string, bigint | null> | undefined;
    const v = row ? Object.values(row)[0] : 0n;
    return typeof v === 'bigint' ? v : 0n;
  }

  /** Executes raw SQL text (migrations only). */
  async exec(sql: string): Promise<void> {
    this.raw.exec(sql);
  }

  private als = new AsyncLocalStorage<number>();
  private queue: Promise<unknown> = Promise.resolve();

  /**
   * Runs fn in one transaction. Outermost calls are queued one after another (the write lock),
   * so two concurrent multi-step changes never interleave; nested calls become savepoints.
   */
  async tx<T>(fn: () => Promise<T>): Promise<T> {
    const depth = this.als.getStore();
    if (depth !== undefined) {
      const name = `sp${depth}`;
      this.raw.exec(`SAVEPOINT ${name}`);
      try {
        const r = await this.als.run(depth + 1, fn);
        this.raw.exec(`RELEASE ${name}`);
        return r;
      } catch (e) {
        this.raw.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
        throw e;
      }
    }
    const run = async () => {
      this.raw.exec('BEGIN IMMEDIATE');
      try {
        const r = await this.als.run(1, fn);
        this.raw.exec('COMMIT');
        return r;
      } catch (e) {
        this.raw.exec('ROLLBACK');
        throw e;
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  close(): void {
    this.cache.clear();
    this.raw.close();
  }
}
