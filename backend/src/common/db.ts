import { Pool, PoolClient, types } from 'pg';
import { config } from '../config';

// Keep DATE as 'YYYY-MM-DD'; NUMERIC already arrives as a string.
types.setTypeParser(1082, (value) => value);

const needsSsl = /supabase\.co|supabase\.com|sslmode=require/i.test(config.databaseUrl);
const connectionString = needsSsl
  ? config.databaseUrl.replace(/([?&])sslmode=[^&]*&?/i, '$1').replace(/[?&]$/, '')
  : config.databaseUrl;
const sslConfig = process.env.DB_SSL_CA
  ? { ca: process.env.DB_SSL_CA, rejectUnauthorized: true }
  : { rejectUnauthorized: false };
export const pool = new Pool({
  connectionString,
  ...(needsSsl ? { ssl: sslConfig } : {}),
});

export type Db = Pool | PoolClient;

export async function rows<T = any>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query(sql, params)).rows as T[];
}

export async function one<T = any>(db: Db, sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await rows<T>(db, sql, params))[0];
}

export async function tx<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function insert<T = any>(db: Db, table: string, data: Record<string, unknown>): Promise<T> {
  const keys = Object.keys(data).filter((key) => data[key] !== undefined);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`;
  return (await one<T>(db, sql, keys.map((key) => data[key])))!;
}

/** Column names come from validated DTO properties, never from raw request keys. */
export async function update<T = any>(db: Db, table: string, id: string, data: Record<string, unknown>): Promise<T> {
  const keys = Object.keys(data).filter((key) => data[key] !== undefined);
  if (!keys.length) return (await one<T>(db, `SELECT * FROM ${table} WHERE id = $1`, [id]))!;
  const sets = keys.map((key, i) => `${key} = $${i + 2}`).join(', ');
  return (await one<T>(db, `UPDATE ${table} SET ${sets} WHERE id = $1 RETURNING *`, [id, ...keys.map((k) => data[k])]))!;
}
