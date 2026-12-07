/**
 * Applies SQL migrations forward-only and refuses a database that is newer than the code.
 *
 * Rules: files run in name order on one connection that allows several statements per file, and their checksums are recorded;
 * MariaDB commits DDL at once, so a file is recorded only after all of it ran (a failed file stops the start and is fixed by a new file).
 * Never: edits or re-runs an applied migration; a changed checksum stops the start instead of guessing.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createConnection } from 'mysql2/promise';
import { poolOptions, type DbConfig } from './db.ts';

export const MIGRATIONS_DIR = new URL('../../migrations/', import.meta.url).pathname;

export interface MigrationFile { id: string; sql: string; checksum: string }

/** Lists migration files with their checksums, in apply order. */
export function listMigrations(dir = MIGRATIONS_DIR): MigrationFile[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => {
      const sql = readFileSync(join(dir, f), 'utf8');
      return { id: f.replace(/\.sql$/, ''), sql, checksum: createHash('sha256').update(sql).digest('hex') };
    });
}

/** One hash for the whole migration set; the test template database is rebuilt only when it changes. */
export function migrationsHash(dir = MIGRATIONS_DIR): string {
  const h = createHash('sha256');
  for (const m of listMigrations(dir)) h.update(m.id).update(m.checksum);
  return h.digest('hex').slice(0, 16);
}

/** Applies pending migrations; throws if the database knows a migration the code does not. */
export async function migrate(config: DbConfig, dir = MIGRATIONS_DIR): Promise<string[]> {
  const conn = await createConnection({ ...poolOptions(config), multipleStatements: true } as Parameters<typeof createConnection>[0]);
  try {
    await conn.query('CREATE TABLE IF NOT EXISTS schema_migrations (id VARCHAR(100) NOT NULL PRIMARY KEY, checksum CHAR(64) NOT NULL, applied_at VARCHAR(32) NOT NULL)');
    const files = listMigrations(dir);
    const known = new Map(files.map((f) => [f.id, f]));
    const [rows] = await conn.query('SELECT id, checksum FROM schema_migrations ORDER BY id');
    const applied = rows as { id: string; checksum: string }[];
    for (const a of applied) {
      const f = known.get(a.id);
      if (!f) throw new Error(`Database has migration ${a.id} that this version does not know; refusing to run an older version.`);
      if (f.checksum !== a.checksum) throw new Error(`Migration ${a.id} changed after it was applied; migrations are forward-only.`);
    }
    const done = new Set(applied.map((a) => a.id));
    const ran: string[] = [];
    for (const f of files) {
      if (done.has(f.id)) continue;
      await conn.query(f.sql);
      await conn.query('INSERT INTO schema_migrations (id, checksum, applied_at) VALUES (?, ?, ?)', [f.id, f.checksum, new Date().toISOString()]);
      ran.push(f.id);
    }
    return ran;
  } finally {
    await conn.end();
  }
}
