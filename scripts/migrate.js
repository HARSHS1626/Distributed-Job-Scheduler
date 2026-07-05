// Simple forward-only migration runner. Applies migrations/*.sql in filename
// order, recording each in schema_migrations so reruns are no-ops.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { config } from '../src/config.js';

const client = new pg.Client({ connectionString: process.env.DATABASE_URL || config.databaseUrl });
await client.connect();
await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);

const dir = path.resolve(import.meta.dirname, '../migrations');
const files = (await readdir(dir)).filter(f => f.endsWith('.sql')).sort();
const { rows } = await client.query('SELECT filename FROM schema_migrations');
const applied = new Set(rows.map(r => r.filename));

for (const file of files) {
  if (applied.has(file)) continue;
  const sql = await readFile(path.join(dir, file), 'utf8');
  console.log(`applying ${file}...`);
  await client.query('BEGIN');
  try {
    await client.query(sql);
    await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(`failed on ${file}:`, err.message);
    process.exit(1);
  }
}
console.log('migrations up to date');
await client.end();
