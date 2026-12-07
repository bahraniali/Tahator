/**
 * Opens the MariaDB pool through Kysely and runs work inside transactions; the only module that creates database connections.
 *
 * Rules: every multi-step write runs inside tx(); the outermost tx() takes the named write lock (GET_LOCK), so two changes
 * that must not race (two brokers locking one unit) run one after the other, across processes; nested tx() calls become savepoints;
 * inside a tx every query goes through that transaction's connection (`db.q`); queries are counted per request for the slow log.
 * Never: string-concatenates user input into SQL; every value goes through a bound parameter.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { CompiledQuery, Kysely, MysqlDialect, sql, type Transaction } from 'kysely';
import { createPool, type PoolOptions } from 'mysql2';
import type { DB } from './schema.ts';

export type Row = Record<string, unknown>;
export type Param = string | number | bigint | null | Uint8Array | boolean;
export type Q = Kysely<DB> | Transaction<DB>;

export interface DbConfig { host: string; port: number; user: string; password: string; database: string; socketPath?: string; connectionLimit?: number }

/** Reads the connection settings from the environment (DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_DATABASE, DB_SOCKET). */
export function dbConfigFromEnv(env: NodeJS.ProcessEnv = process.env): DbConfig {
  return {
    host: env.DB_HOST ?? '127.0.0.1',
    port: Number(env.DB_PORT ?? 3306),
    user: env.DB_USER ?? 'tahator',
    password: env.DB_PASSWORD ?? '',
    database: env.DB_DATABASE ?? 'tahator',
    socketPath: env.DB_SOCKET || undefined,
  };
}

/** mysql2 options shared by the app pool and the migration connection. */
export function poolOptions(c: DbConfig, extra: Partial<PoolOptions> = {}): PoolOptions {
  return {
    host: c.host, port: c.port, user: c.user, password: c.password, database: c.database, socketPath: c.socketPath,
    connectionLimit: c.connectionLimit ?? 10,
    charset: 'utf8mb4_unicode_ci',
    timezone: 'Z',
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: false,
    decimalNumbers: true,
    ...extra,
  };
}

interface TxState { trx: Transaction<DB>; depth: number }

const WRITE_LOCK = 'tahator_write';

/** The database: a Kysely instance plus the transaction context of the current async call chain. */
export class Db {
  readonly kysely: Kysely<DB>;
  private als = new AsyncLocalStorage<TxState>();
  queryCount = 0;

  constructor(readonly config: DbConfig) {
    this.kysely = new Kysely<DB>({
      dialect: new MysqlDialect({ pool: createPool(poolOptions(config)) }),
      log: () => { this.queryCount++; },
    });
  }

  /** The query builder for this moment: the open transaction when inside tx(), else the pool. */
  get q(): Q {
    return this.als.getStore()?.trx ?? this.kysely;
  }

  /** True while inside tx(). */
  get inTx(): boolean {
    return this.als.getStore() !== undefined;
  }

  private async raw<T>(text: string, params: Param[]) {
    return this.q.executeQuery<T>(CompiledQuery.raw(text, params as unknown[]));
  }

  /** Returns all rows of a raw query (kept for the few queries the builder cannot say well). */
  async all<T = Row>(text: string, ...params: Param[]): Promise<T[]> {
    return (await this.raw<T>(text, params)).rows;
  }

  /** Returns the first row of a raw query, or undefined. */
  async get<T = Row>(text: string, ...params: Param[]): Promise<T | undefined> {
    return (await this.raw<T>(text, params)).rows[0];
  }

  /** Runs a raw write and returns the new row id and the number of matched rows. */
  async run(text: string, ...params: Param[]): Promise<{ id: number; changes: number }> {
    const r = await this.raw(text, params);
    return { id: Number(r.insertId ?? 0), changes: Number(r.numAffectedRows ?? 0) };
  }

  /** Returns a single sum as bigint, so large ledger totals never lose precision. */
  async sumBig(text: string, ...params: Param[]): Promise<bigint> {
    const row = (await this.raw<Record<string, unknown>>(text, params)).rows[0];
    const v = row ? Object.values(row)[0] : 0;
    return v === null || v === undefined ? 0n : BigInt(String(v).split('.')[0]!);
  }

  /**
   * Runs fn in one transaction. The outermost call takes the named write lock first, so it sees every earlier commit
   * and no other writer interleaves (one writer at a time, so a unit share is never promised twice).
   */
  async tx<T>(fn: () => Promise<T>): Promise<T> {
    const st = this.als.getStore();
    if (st) {
      const name = sql.raw(`sp${st.depth}`);
      await sql`SAVEPOINT ${name}`.execute(st.trx);
      try {
        const r = await this.als.run({ trx: st.trx, depth: st.depth + 1 }, fn);
        await sql`RELEASE SAVEPOINT ${name}`.execute(st.trx);
        return r;
      } catch (e) {
        await sql`ROLLBACK TO SAVEPOINT ${name}`.execute(st.trx);
        throw e;
      }
    }
    return this.kysely.connection().execute(async (conn) => {
      const got = await sql<{ ok: number | null }>`SELECT GET_LOCK(${WRITE_LOCK}, 30) ok`.execute(conn);
      if (got.rows[0]?.ok !== 1) throw new Error('write lock timeout');
      try {
        return await conn.transaction().execute((trx) => this.als.run({ trx, depth: 1 }, fn));
      } finally {
        await sql`SELECT RELEASE_LOCK(${WRITE_LOCK})`.execute(conn);
      }
    });
  }

  async close(): Promise<void> {
    await this.kysely.destroy();
  }
}

/** The new row id of an INSERT result. */
export function idOf(r: { insertId?: bigint | number }): number {
  return Number(r.insertId ?? 0);
}

/** How many rows an UPDATE or DELETE matched. */
export function changed(r: { numUpdatedRows?: bigint; numDeletedRows?: bigint } | { numUpdatedRows?: bigint; numDeletedRows?: bigint }[]): number {
  const x = Array.isArray(r) ? r[0] : r;
  return Number(x?.numUpdatedRows ?? x?.numDeletedRows ?? 0);
}
