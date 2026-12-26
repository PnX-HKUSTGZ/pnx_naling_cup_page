import crypto from 'node:crypto';
import { db, audit, now } from './db.js';

const DEFAULT_PASSWORD = 'pnx2027admin';
const SESSION_DAYS = 7;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const digest = crypto.scryptSync(String(password), salt, 64);
  return `scrypt$${salt.toString('hex')}$${digest.toString('hex')}`;
}

export function verifyPassword(password, encoded) {
  if (typeof encoded !== 'string') return false;
  const parts = encoded.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const salt = Buffer.from(parts[1], 'hex');
    const expected = Buffer.from(parts[2], 'hex');
    const actual = crypto.scryptSync(String(password), salt, expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    username: row.username,
    role: row.role,
    usingDefaultPassword: Boolean(row.using_default_password)
  };
}

export function ensureDefaultAdmin() {
  const count = db.prepare('SELECT COUNT(*) AS count FROM admin_users').get().count;
  if (Number(count) > 0) return db.prepare('SELECT * FROM admin_users ORDER BY id LIMIT 1').get();
  const username = process.env.ADMIN_USERNAME || 'admin';
  const password = process.env.ADMIN_PASSWORD || DEFAULT_PASSWORD;
  const result = db.prepare(`INSERT INTO admin_users(username,password_hash,role,using_default_password)
                             VALUES(?,?,?,?)`)
    .run(username, hashPassword(password), 'admin', password === DEFAULT_PASSWORD ? 1 : 0);
  const user = db.prepare('SELECT * FROM admin_users WHERE id=?').get(Number(result.lastInsertRowid));
  audit('create', 'admin_user', user.id, null, publicUser(user), 'system', 'default administrator initialized', null);
  return user;
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  db.prepare('INSERT INTO admin_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)')
    .run(sha256(token), Number(userId), expiresAt);
  return { token, expiresAt };
}

function parseCookies(header) {
  const result = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) result[key] = decodeURIComponent(value);
  }
  return result;
}

export function getTokenFromRequest(req) {
  const auth = req.headers.authorization || '';
  const bearer = /^Bearer\s+(.+)$/i.exec(auth);
  if (bearer) return bearer[1].trim();
  return parseCookies(req.headers.cookie || '').pnx_session || null;
}

export function getSessionUser(req) {
  const token = getTokenFromRequest(req);
  if (!token) return null;
  const row = db.prepare(`SELECT u.*
                          FROM admin_sessions s
                          JOIN admin_users u ON u.id=s.user_id
                          WHERE s.token_hash=? AND s.expires_at>?`)
    .get(sha256(token), now());
  return publicUser(row);
}

export function deleteSession(req) {
  const token = getTokenFromRequest(req);
  if (token) db.prepare('DELETE FROM admin_sessions WHERE token_hash=?').run(sha256(token));
}

export function changePassword(userId, currentPassword, newPassword) {
  if (String(newPassword || '').length < 6) {
    const error = new Error('new password must be at least 6 characters');
    error.statusCode = 400;
    throw error;
  }
  const row = db.prepare('SELECT * FROM admin_users WHERE id=?').get(Number(userId));
  if (!row || !verifyPassword(currentPassword, row.password_hash)) {
    const error = new Error('current password is incorrect');
    error.statusCode = 400;
    throw error;
  }
  db.prepare(`UPDATE admin_users
              SET password_hash=?, using_default_password=0, updated_at=CURRENT_TIMESTAMP
              WHERE id=?`)
    .run(hashPassword(newPassword), Number(userId));
  const updated = db.prepare('SELECT * FROM admin_users WHERE id=?').get(Number(userId));
  audit('update', 'admin_user', userId, publicUser(row), publicUser(updated), publicUser(updated).username, 'password changed', null);
  return publicUser(updated);
}

export function setSessionCookie(token) {
  return `pnx_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/`;
}

export function clearSessionCookie() {
  return 'pnx_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0';
}

export function requireAuth(req, res) {
  const user = getSessionUser(req);
  if (!user && res) {
    res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'unauthorized' }));
    return null;
  }
  return user;
}

export { publicUser, DEFAULT_PASSWORD };
