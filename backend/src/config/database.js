import mysql from 'mysql2/promise';
import { env } from './env.js';

/**
 * MySQL connection pool configured with utf8mb4 and dateStrings
 * so timestamp columns serialize consistently as strings.
 */
export const pool = mysql.createPool({
  host: env.db.host,
  port: env.db.port,
  database: env.db.database,
  user: env.db.user,
  password: env.db.password,
  charset: 'utf8mb4',
  dateStrings: true,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

/**
 * Executes a parameterized SQL statement against the pool.
 */
export async function query(sql, params = []) {
  const [rows] = await pool.execute(sql, params);
  return rows;
}

/**
 * Tests database connectivity with a lightweight query.
 */
export async function testConnection() {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch (err) {
    console.error('Database connection test failed:', err.message);
    return false;
  }
}
