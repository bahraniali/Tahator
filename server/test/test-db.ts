/**
 * One real MariaDB database per test worker: `<prefix>_w<VITEST_POOL_ID>`, copied from a template that is migrated once per migration set.
 *
 * Rules: the prefix comes from TEST_DB_DATABASE (default tahator_test), so worktrees and parallel agents never share a database;
 * the structure is copied with SHOW CREATE TABLE (keeps foreign keys) and SHOW CREATE TRIGGER; a reset truncates every table
 * that has rows and refills the reference rows that migrations seed (SEED_TABLES) from the template; a test (fresh-db.test.ts) proves a reset database equals a fully migrated one.
 * Never: points at a database whose name does not start with the test prefix; uses a fixed path in /tmp.
 */
import { createConnection, type Connection } from 'mysql2/promise';
import { dbConfigFromEnv, poolOptions, type DbConfig } from '../src/db/db.ts';
import { migrate, migrationsHash } from '../src/db/migrate.ts';

export const TEST_PREFIX = process.env.TEST_DB_DATABASE ?? 'tahator_test';

/** Tables whose rows come from a migration (reference data); a copy or a reset brings them back from the template. */
export const SEED_TABLES = ['currencies', 'categories', 'asset_types', 'asset_type_attrs'];

/** Connection settings for tests: the dev user unless DB_* says otherwise. */
export function testConfig(database: string): DbConfig {
  const base = dbConfigFromEnv();
  if (!database.startsWith(TEST_PREFIX)) throw new Error(`refusing to use ${database}: not a test database`);
  return { ...base, password: process.env.DB_PASSWORD ?? 'tahator-dev', database, connectionLimit: 4 };
}

async function admin(): Promise<Connection> {
  const c = testConfig(TEST_PREFIX);
  return createConnection({ ...poolOptions({ ...c, database: '' }), multipleStatements: true } as Parameters<typeof createConnection>[0]);
}

const q = (name: string) => '`' + name.replace(/`/g, '') + '`';

/** Lists the base tables of a database. */
export async function tablesOf(conn: Connection, db: string): Promise<string[]> {
  const [rows] = await conn.query("SELECT table_name t FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE' ORDER BY table_name", [db]);
  return (rows as { t: string }[]).map((r) => r.t);
}

/** CREATE statements of every table (without the auto-increment counter) and trigger, for copying and comparing. */
export async function structureOf(conn: Connection, db: string): Promise<{ tables: Record<string, string>; triggers: Record<string, string> }> {
  const tables: Record<string, string> = {};
  for (const t of await tablesOf(conn, db)) {
    const [r] = await conn.query(`SHOW CREATE TABLE ${q(db)}.${q(t)}`);
    tables[t] = String((r as Record<string, string>[])[0]!['Create Table']).replace(/ AUTO_INCREMENT=\d+/, '');
  }
  const triggers: Record<string, string> = {};
  const [tr] = await conn.query('SELECT trigger_name n FROM information_schema.triggers WHERE trigger_schema = ? ORDER BY trigger_name', [db]);
  for (const { n } of tr as { n: string }[]) {
    const [r] = await conn.query(`SHOW CREATE TRIGGER ${q(db)}.${q(n)}`);
    triggers[n] = String((r as Record<string, string>[])[0]!['SQL Original Statement']).replace(/DEFINER=`[^`]*`@`[^`]*`\s*/, '');
  }
  return { tables, triggers };
}

async function hashOf(conn: Connection, db: string): Promise<string | null> {
  try {
    const [r] = await conn.query(`SELECT v FROM ${q(db)}._test_meta WHERE k = 'hash'`);
    return (r as { v: string }[])[0]?.v ?? null;
  } catch {
    return null;
  }
}

/** Migrates the template database when the migration set changed (guarded by a named lock so workers do it once). */
async function ensureTemplate(conn: Connection): Promise<string> {
  const tpl = `${TEST_PREFIX}_tpl`;
  const hash = migrationsHash();
  await conn.query("SELECT GET_LOCK('tahator_test_template', 120)");
  try {
    if ((await hashOf(conn, tpl)) !== hash) {
      await conn.query(`DROP DATABASE IF EXISTS ${q(tpl)}`);
      await conn.query(`CREATE DATABASE ${q(tpl)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      await migrate(testConfig(tpl));
      await conn.query(`CREATE TABLE ${q(tpl)}._test_meta (k VARCHAR(20) PRIMARY KEY, v VARCHAR(100) NOT NULL)`);
      await conn.query(`INSERT INTO ${q(tpl)}._test_meta VALUES ('hash', ?)`, [hash]);
    }
  } finally {
    await conn.query("SELECT RELEASE_LOCK('tahator_test_template')");
  }
  return tpl;
}

/** Copies the template's structure, triggers and migration rows into a new database. */
export async function copyDatabase(conn: Connection, from: string, to: string): Promise<void> {
  const s = await structureOf(conn, from);
  await conn.query(`DROP DATABASE IF EXISTS ${q(to)}`);
  await conn.query(`CREATE DATABASE ${q(to)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await conn.query(`USE ${q(to)}`);
  await conn.query('SET FOREIGN_KEY_CHECKS = 0');
  for (const ddl of Object.values(s.tables)) await conn.query(ddl);
  await conn.query('SET FOREIGN_KEY_CHECKS = 1');
  for (const ddl of Object.values(s.triggers)) await conn.query(ddl);
  await conn.query(`INSERT INTO ${q(to)}.schema_migrations SELECT * FROM ${q(from)}.schema_migrations`);
  await conn.query(`INSERT INTO ${q(to)}._test_meta SELECT * FROM ${q(from)}._test_meta`);
  for (const t of SEED_TABLES) await conn.query(`INSERT INTO ${q(to)}.${q(t)} SELECT * FROM ${q(from)}.${q(t)}`);
}

let ready: Promise<string> | null = null;

/** The database of this worker, created on first use and reset (every table emptied) on each call. */
export async function workerDatabase(): Promise<string> {
  const name = `${TEST_PREFIX}_w${process.env.VITEST_POOL_ID ?? process.pid}`;
  ready ??= (async () => {
    const conn = await admin();
    try {
      const tpl = await ensureTemplate(conn);
      if ((await hashOf(conn, name)) !== (await hashOf(conn, tpl))) await copyDatabase(conn, tpl, name);
    } finally {
      await conn.end();
    }
    return name;
  })();
  await ready;
  return name;
}

let resetConn: Connection | null = null;

/** Empties every table of the worker database that holds rows (migration records stay). */
export async function resetDatabase(name: string): Promise<void> {
  resetConn ??= await admin();
  const [rows] = await resetConn.query(
    "SELECT table_name t FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE' AND table_name NOT IN ('schema_migrations', '_test_meta')", [name]);
  const tables = (rows as { t: string }[]).map((r) => r.t);
  const filled: string[] = [];
  for (const t of tables) {
    const [r] = await resetConn.query(`SELECT 1 FROM ${q(name)}.${q(t)} LIMIT 1`);
    if ((r as unknown[]).length) filled.push(t);
  }
  const seeds = SEED_TABLES.filter((t) => filled.includes(t));
  const wipe = filled.filter((t) => !SEED_TABLES.includes(t));
  if (wipe.length) await resetConn.query(`SET FOREIGN_KEY_CHECKS = 0; ${wipe.map((t) => `TRUNCATE TABLE ${q(name)}.${q(t)};`).join(' ')} SET FOREIGN_KEY_CHECKS = 1;`);
  // Reference rows: put back exactly the template's, so a test that added or switched off a category leaves nothing behind.
  const tpl = `${TEST_PREFIX}_tpl`;
  for (const t of SEED_TABLES) {
    if (seeds.includes(t)) await resetConn.query(`SET FOREIGN_KEY_CHECKS = 0; DELETE FROM ${q(name)}.${q(t)}; SET FOREIGN_KEY_CHECKS = 1;`);
    await resetConn.query(`INSERT INTO ${q(name)}.${q(t)} SELECT * FROM ${q(tpl)}.${q(t)}`);
  }
}

/** Closes the reset connection (called after each test file). */
export async function closeTestAdmin(): Promise<void> {
  await resetConn?.end();
  resetConn = null;
}
