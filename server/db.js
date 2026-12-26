import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = path.join(root, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const dbFile = process.env.DB_FILE || path.join(dataDir, 'competition.db');
export const db = new DatabaseSync(dbFile);
db.exec('PRAGMA foreign_keys = ON;');
export function migrate() {
  const schema = fs.readFileSync(path.join(root, 'server', 'schema.sql'), 'utf8');
  db.exec(schema);
}
export function json(value) { return JSON.stringify(value ?? {}); }
export function parseJson(value, fallback = {}) { try { return value ? JSON.parse(value) : fallback; } catch { return fallback; } }
export function now() { return new Date().toISOString(); }
export function audit(action, entityType, entityId, before, after, operator = 'system', reason = '') {
  db.prepare('INSERT INTO audit_log(action,entity_type,entity_id,before_json,after_json,operator,reason) VALUES(?,?,?,?,?,?,?)')
    .run(action, entityType, entityId ?? null, json(before), json(after), operator, reason);
}



