import crypto from 'node:crypto';
import { pool } from '../config/database.js';

export const SESSION_COOKIE = 'nexus_session';
export const USER_PREFS_COOKIE = 'nexus_user_prefs';
export const GUEST_SEARCH_COOKIE = 'nexus_guest_searches';

class AuthError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
  }
}

const sessions = new Map();
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function hashPassword(rawPassword) {
  return crypto
    .createHash('sha256')
    .update(`nexus-salt:${rawPassword}`, 'utf8')
    .digest('hex');
}

export const authService = {
  /**
   * Ensures the users and user_sessions tables exist, seeds default admin,
   * and restores active sessions from MySQL.
   */
  async init() {
    const createUsersSql = `
      CREATE TABLE IF NOT EXISTS users (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        email VARCHAR(190) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        role VARCHAR(32) NOT NULL DEFAULT 'USER',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `;

    const createSessionsSql = `
      CREATE TABLE IF NOT EXISTS user_sessions (
        token VARCHAR(64) PRIMARY KEY,
        user_id BIGINT NOT NULL,
        expires_at DATETIME NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        KEY idx_user_sessions_expires (expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `;

    try {
      await pool.query(createUsersSql);
      await pool.query(createSessionsSql);
    } catch (err) {
      console.error('Notice: Could not auto-create auth tables:', err.message);
      return;
    }

    try {
      const [existing] = await pool.execute(
        'SELECT id FROM users WHERE email = ?',
        ['admin@nexus.ai']
      );
      if (existing.length === 0) {
        await pool.execute(
          'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)',
          ['Nexus Admin', 'admin@nexus.ai', hashPassword('admin123'), 'ADMIN']
        );
      }
    } catch (err) {
      console.error('Notice: Could not seed default admin user:', err.message);
    }

    try {
      await pool.query('DELETE FROM user_sessions WHERE expires_at <= NOW()');
      const [rows] = await pool.query(`
        SELECT s.token, u.id, u.name, u.email, u.role
        FROM user_sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.expires_at > NOW()
      `);
      for (const row of rows) {
        sessions.set(row.token, {
          id: row.id,
          name: row.name,
          email: row.email,
          role: row.role,
        });
      }
    } catch (err) {
      console.error('Notice: Could not restore active sessions:', err.message);
    }
  },

  async createSession(user) {
    const token = crypto.randomUUID();
    sessions.set(token, user);

    try {
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
      await pool.execute(
        'INSERT INTO user_sessions (token, user_id, expires_at) VALUES (?, ?, ?)',
        [token, user.id, expiresAt]
      );
    } catch (err) {
      console.error('Notice: Could not persist session to database:', err.message);
    }

    return token;
  },

  getSession(token) {
    if (!token || typeof token !== 'string' || !token.trim()) {
      return null;
    }
    return sessions.get(token.trim()) || null;
  },

  async invalidateSession(token) {
    if (token && typeof token === 'string' && token.trim()) {
      const cleanToken = token.trim();
      sessions.delete(cleanToken);
      try {
        await pool.execute('DELETE FROM user_sessions WHERE token = ?', [cleanToken]);
      } catch (err) {
        console.error('Notice: Could not delete session from database:', err.message);
      }
    }
  },

  isAdmin(token) {
    const session = this.getSession(token);
    return session !== null && String(session.role).toUpperCase() === 'ADMIN';
  },

  async signup(name, email, password) {
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanName =
      name && name.trim()
        ? name.trim()
        : cleanEmail.includes('@')
          ? cleanEmail.slice(0, cleanEmail.indexOf('@'))
          : 'Nexus Explorer';

    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new AuthError('Please enter a valid email address.', 400);
    }
    if (!password || password.length < 4) {
      throw new AuthError('Password must be at least 4 characters.', 400);
    }

    const [existing] = await pool.execute(
      'SELECT id FROM users WHERE email = ?',
      [cleanEmail]
    );
    if (existing.length > 0) {
      throw new AuthError('An account with this email already exists.', 400);
    }

    const [result] = await pool.execute(
      "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'USER')",
      [cleanName, cleanEmail, hashPassword(password)]
    );

    return {
      id: result.insertId || 0,
      name: cleanName,
      email: cleanEmail,
      role: 'USER',
    };
  },

  async login(email, password) {
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail || !password) {
      throw new AuthError('Email and password are required.', 400);
    }

    const [rows] = await pool.execute(
      'SELECT id, name, email, password_hash, role FROM users WHERE email = ?',
      [cleanEmail]
    );

    if (rows.length === 0) {
      throw new AuthError('Invalid email or password.', 401);
    }

    const user = rows[0];
    if (user.password_hash !== hashPassword(password)) {
      throw new AuthError('Invalid email or password.', 401);
    }

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    };
  },
};
