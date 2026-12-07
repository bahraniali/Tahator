/**
 * Regenerates server/src/db/schema.ts (the Kysely types) from the migrations: migrates a scratch database, runs kysely-codegen on it,
 * and drops it again. With --check it fails when the committed file differs, so types and migrations change in the same commit.
 *
 * Rules: the scratch database is named «<DB_DATABASE or tahator>_types» and is always dropped at the end.
 * Never: points codegen at a real database.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { dbConfigFromEnv, poolOptions } from '../server/src/db/db.ts';
import { migrate } from '../server/src/db/migrate.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = dbConfigFromEnv();
const config = { ...base, password: process.env.DB_PASSWORD ?? 'tahator-dev', database: `${process.env.DB_DATABASE ?? 'tahator'}_types` };
const check = process.argv.includes('--check');
const target = join(root, 'server/src/db/schema.ts');
const out = check ? join(root, '.cache/schema.check.ts') : target;

const admin = await mysql.createConnection(poolOptions({ ...config, database: '' }) as mysql.ConnectionOptions);
try {
  await admin.query(`DROP DATABASE IF EXISTS \`${config.database}\``);
  await admin.query(`CREATE DATABASE \`${config.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await migrate(config);
  const url = `mysql://${encodeURIComponent(config.user)}:${encodeURIComponent(config.password)}@${config.host}:${config.port}/${config.database}`;
  execFileSync(join(root, 'node_modules/.bin/kysely-codegen'), ['--dialect', 'mysql', '--url', url, '--out-file', out, '--exclude-pattern', 'schema_migrations', '--log-level', 'error'], { stdio: 'inherit' });
} finally {
  await admin.query(`DROP DATABASE IF EXISTS \`${config.database}\``);
  await admin.end();
}
if (check) {
  const same = readFileSync(out, 'utf8') === readFileSync(target, 'utf8');
  rmSync(out, { force: true });
  if (!same) {
    console.error('server/src/db/schema.ts is stale — run npm run db:types');
    process.exit(1);
  }
  console.log('schema.ts matches the migrations');
}
