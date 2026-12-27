import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = path.join(root, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const dbFile = process.env.DB_FILE || path.join(dataDir, 'competition.db');
fs.mkdirSync(path.dirname(path.resolve(dbFile)), { recursive: true });

export const db = new DatabaseSync(dbFile);
db.exec('PRAGMA foreign_keys = ON;');
try { db.exec('PRAGMA journal_mode = WAL;'); } catch (error) { console.warn('WAL mode unavailable:', error.message); }
try { db.exec('PRAGMA synchronous = NORMAL;'); } catch {}

function tableExists(name) {
  return Boolean(db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?").get(name));
}

function columns(name) {
  if (!tableExists(name)) return new Set();
  return new Set(db.prepare(`PRAGMA table_info(${name})`).all().map((row) => row.name));
}

function addColumn(table, column, definition) {
  if (!columns(table).has(column)) {
    try {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    } catch (error) {
      if (/non-constant default/i.test(error.message)) {
        const safeDefinition = definition.replace(/\s+DEFAULT\s+CURRENT_TIMESTAMP\b/ig, '');
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${safeDefinition}`);
      } else if (!/duplicate column/i.test(error.message)) {
        throw error;
      }
    }
  }
}

function createSchema() {
  const schema = fs.readFileSync(path.join(root, 'server', 'schema.sql'), 'utf8');
  try { db.exec(schema); } catch (error) {
    // Older databases can contain duplicate canonical rows. The migration below
    // repairs those rows and then retries the schema statements that matter.
    console.warn('Schema bootstrap warning:', error.message);
  }
}

export function migrate() {
  createSchema();

  // Legacy events used `year` and had no zone or update timestamp.
  addColumn('events', 'season', "TEXT DEFAULT '2027'");
  addColumn('events', 'year', 'INTEGER');
  addColumn('events', 'zone', "TEXT DEFAULT ''");
  addColumn('events', 'venue', "TEXT DEFAULT ''");
  addColumn('events', 'timezone', "TEXT DEFAULT 'Asia/Shanghai'");
  addColumn('events', 'status', "TEXT DEFAULT 'draft'");
  addColumn('events', 'scoring_rule_version', "TEXT DEFAULT 'swiss-v1'");
  addColumn('events', 'scoring_config_json', "TEXT NOT NULL DEFAULT '{}'");
  addColumn('events', 'featured_match_id', 'INTEGER');
  addColumn('events', 'created_at', "TEXT DEFAULT CURRENT_TIMESTAMP");
  addColumn('events', 'updated_at', "TEXT DEFAULT CURRENT_TIMESTAMP");
  if (tableExists('events')) {
    db.exec("UPDATE events SET season=COALESCE(NULLIF(season,''), CAST(year AS TEXT), '2027'), zone=COALESCE(zone,''), venue=COALESCE(venue,''), timezone=COALESCE(timezone,'Asia/Shanghai'), scoring_rule_version=COALESCE(scoring_rule_version,'swiss-v1'), updated_at=COALESCE(updated_at,created_at,CURRENT_TIMESTAMP)");
  }

  addColumn('stages', 'stage_code', "TEXT DEFAULT 'SWISS'");
  addColumn('stages', 'type', "TEXT DEFAULT 'SWISS'");
  addColumn('stages', 'name', "TEXT DEFAULT ''");
  addColumn('stages', 'order_no', 'INTEGER DEFAULT 0');
  addColumn('stages', 'group_code', 'TEXT');
  addColumn('stages', 'rules_json', "TEXT DEFAULT '{}' ");
  if (tableExists('stages')) {
    db.exec("UPDATE stages SET stage_code=CASE WHEN upper(COALESCE(stage_code,'')) IN ('TRAINING','SWISS','KO') THEN upper(stage_code) WHEN lower(COALESCE(type,'')) IN ('knockout','ko') THEN 'KO' WHEN lower(COALESCE(type,'')) IN ('training','train') THEN 'TRAINING' ELSE 'SWISS' END, type=COALESCE(type,stage_code), rules_json=COALESCE(rules_json,'{}')");
  }

  addColumn('teams', 'team_key', 'TEXT');
  addColumn('teams', 'school', "TEXT DEFAULT ''");
  addColumn('teams', 'short_name', 'TEXT');
  addColumn('teams', 'logo_url', "TEXT DEFAULT ''");
  addColumn('teams', 'color', "TEXT DEFAULT '#64748b'");
  addColumn('teams', 'seed', 'INTEGER');
  addColumn('teams', 'status', "TEXT DEFAULT 'active'");
  addColumn('teams', 'total_damage', 'INTEGER DEFAULT 0');
  addColumn('teams', 'kills', 'INTEGER DEFAULT 0');
  addColumn('teams', 'total_econ', 'INTEGER DEFAULT 0');
  addColumn('teams', 'rune_active', 'INTEGER DEFAULT 0');
  addColumn('teams', 'avg_score', 'REAL');
  if (tableExists('teams')) {
    const rows = db.prepare('SELECT id FROM teams WHERE team_key IS NULL OR team_key = \'\' ORDER BY id').all();
    const stmt = db.prepare("UPDATE teams SET team_key=?, color=COALESCE(color,'#64748b'), logo_url=COALESCE(logo_url,''), status=COALESCE(status,'active'), total_damage=COALESCE(total_damage,0), kills=COALESCE(kills,0), total_econ=COALESCE(total_econ,0), rune_active=COALESCE(rune_active,0) WHERE id=?");
    rows.forEach((row) => stmt.run(`t${String(row.id).padStart(2, '0')}`, row.id));
    try { db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_event_team_key ON teams(event_id, team_key)'); } catch (error) { console.warn('Team key index warning:', error.message); }
  }

  addColumn('matches', 'match_code', 'TEXT');
  addColumn('matches', 'date_key', 'TEXT');
  addColumn('matches', 'time_slot', 'TEXT');
  addColumn('matches', 'display_no', 'TEXT');
  addColumn('matches', 'bo_format', "TEXT DEFAULT 'BO1'");
  addColumn('matches', 'arena', "TEXT DEFAULT ''");
  addColumn('matches', 'field', 'TEXT');
  addColumn('matches', 'format', 'TEXT');
  addColumn('matches', 'scheduled_at', 'TEXT');
  addColumn('matches', 'bracket_node_id', 'TEXT');
  addColumn('matches', 'bracket_order', 'INTEGER');
  addColumn('matches', 'red_placeholder', 'TEXT');
  addColumn('matches', 'blue_placeholder', 'TEXT');
  addColumn('matches', 'status', "TEXT DEFAULT 'upcoming'");
  addColumn('matches', 'source_ref', 'TEXT');
  if (tableExists('matches')) {
    db.exec("UPDATE matches SET match_code=COALESCE(NULLIF(match_code,''), 'LEGACY-'||id), bo_format=COALESCE(bo_format,format,'BO1'), arena=COALESCE(arena,field,''), time_slot=COALESCE(time_slot,scheduled_at), display_no=COALESCE(display_no,CAST(match_no AS TEXT)), status=COALESCE(status,'upcoming')");
    try { db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_matches_event_code ON matches(event_id, match_code)'); } catch (error) { console.warn('Match code index warning:', error.message); }
  }

  addColumn('match_results', 'games_json', "TEXT DEFAULT '[]'");
  addColumn('match_results', 'reason', 'TEXT');
  addColumn('match_results', 'source_ref', 'TEXT');
  addColumn('match_results', 'result_status', "TEXT DEFAULT 'draft'");
  addColumn('match_results', 'is_canonical', 'INTEGER DEFAULT 0');
  if (tableExists('match_results')) {
    db.exec("UPDATE match_results SET games_json=COALESCE(games_json,'[]'), result_status=COALESCE(result_status,'draft')");
    // Keep the newest canonical result when repairing an old database.
    const duplicateMatches = db.prepare('SELECT match_id FROM match_results WHERE is_canonical=1 GROUP BY match_id HAVING COUNT(*)>1').all();
    const clear = db.prepare('UPDATE match_results SET is_canonical=0 WHERE match_id=? AND id<>?');
    duplicateMatches.forEach(({ match_id }) => {
      const newest = db.prepare('SELECT id FROM match_results WHERE match_id=? AND is_canonical=1 ORDER BY id DESC LIMIT 1').get(match_id);
      if (newest) clear.run(match_id, newest.id);
    });
    try { db.exec('CREATE UNIQUE INDEX IF NOT EXISTS one_canonical_result ON match_results(match_id) WHERE is_canonical=1'); } catch (error) { console.warn('Canonical result index warning:', error.message); }
  }

  addColumn('audit_log', 'event_id', 'INTEGER');
  addColumn('audit_log', 'reason', "TEXT DEFAULT ''");
  addColumn('audit_log', 'operator', "TEXT DEFAULT 'system'");
  addColumn('audit_log', 'before_json', 'TEXT');
  addColumn('audit_log', 'after_json', 'TEXT');

  // These tables are created by schema.sql for fresh databases and are safe to
  // create here again for legacy databases.
  db.exec(`
    CREATE TABLE IF NOT EXISTS schedule_days (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      date_key TEXT NOT NULL,
      short TEXT NOT NULL,
      week TEXT NOT NULL,
      label TEXT NOT NULL,
      sub TEXT NOT NULL,
      order_no INTEGER NOT NULL DEFAULT 0,
      UNIQUE(event_id, date_key)
    );
    CREATE TABLE IF NOT EXISTS swiss_round_byes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      round_no INTEGER NOT NULL,
      team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      bye_points REAL NOT NULL DEFAULT 1,
      UNIQUE(event_id, round_no)
    );
    CREATE TABLE IF NOT EXISTS bracket_nodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      stage_code TEXT NOT NULL,
      node_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      theme TEXT NOT NULL DEFAULT 'teal',
      col_no INTEGER NOT NULL DEFAULT 0,
      order_no INTEGER NOT NULL DEFAULT 0,
      slot_count INTEGER NOT NULL DEFAULT 0,
      slots_json TEXT NOT NULL DEFAULT '[]',
      meta_json TEXT NOT NULL DEFAULT '{}',
      UNIQUE(event_id, node_id)
    );
    CREATE TABLE IF NOT EXISTS bracket_edges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      stage_code TEXT NOT NULL,
      from_node_id TEXT NOT NULL,
      to_node_id TEXT NOT NULL,
      edge_type TEXT NOT NULL,
      order_no INTEGER NOT NULL DEFAULT 0,
      UNIQUE(event_id, from_node_id, to_node_id, edge_type)
    );
    CREATE TABLE IF NOT EXISTS match_team_stats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      simple_score REAL NOT NULL DEFAULT 0,
      peg_score REAL NOT NULL DEFAULT 0,
      step_score REAL NOT NULL DEFAULT 0,
      vision_score REAL NOT NULL DEFAULT 0,
      vision_level REAL NOT NULL DEFAULT 0,
      golf_count REAL NOT NULL DEFAULT 0,
      sandbag_count REAL NOT NULL DEFAULT 0,
      energy_count REAL NOT NULL DEFAULT 0,
      bonus_score REAL NOT NULL DEFAULT 0,
      penalty_score REAL NOT NULL DEFAULT 0,
      total_score REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(match_id, team_id)
    );
    CREATE TABLE IF NOT EXISTS admin_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin',
      using_default_password INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS admin_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS calculation_cache (
      cache_key TEXT PRIMARY KEY,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      payload_json TEXT NOT NULL,
      input_hash TEXT NOT NULL,
      calculated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  addColumn('bracket_nodes', 'slots_json', "TEXT DEFAULT '[]'");

  addColumn('match_games', 'red_length_mm', 'REAL');
  addColumn('match_games', 'red_width_mm', 'REAL');
  addColumn('match_games', 'red_height_mm', 'REAL');
  addColumn('match_games', 'blue_length_mm', 'REAL');
  addColumn('match_games', 'blue_width_mm', 'REAL');
  addColumn('match_games', 'blue_height_mm', 'REAL');

  // Foreign key enforcement must remain on after migrations.
  db.exec('PRAGMA foreign_keys = ON;');
  try {
    db.exec('CREATE INDEX IF NOT EXISTS idx_matches_event_date ON matches(event_id,date_key,round_no,match_no); CREATE INDEX IF NOT EXISTS idx_results_match_canonical ON match_results(match_id,is_canonical); CREATE INDEX IF NOT EXISTS idx_stats_match ON match_team_stats(match_id); CREATE INDEX IF NOT EXISTS idx_overrides_entity ON overrides(event_id,entity_type,entity_id,deleted_at); CREATE INDEX IF NOT EXISTS idx_audit_event ON audit_log(event_id,id DESC);');
  } catch (error) { console.warn('Index migration warning:', error.message); }
  return db;
}

export function json(value) {
  return JSON.stringify(value === undefined ? null : value);
}

export function parseJson(value, fallback = {}) {
  try { return value === null || value === undefined || value === '' ? fallback : JSON.parse(value); } catch { return fallback; }
}

export function now() { return new Date().toISOString(); }

export function audit(action, entityType, entityId, before, after, operator = 'system', reason = '', eventId = null) {
  if (operator && typeof operator === 'object') {
    const options = operator;
    operator = options.operator ?? 'system';
    reason = options.reason ?? '';
    eventId = options.eventId ?? null;
  }
  db.prepare(`INSERT INTO audit_log(event_id, action, entity_type, entity_id, before_json, after_json, operator, reason)
              VALUES(?,?,?,?,?,?,?,?)`)
    .run(eventId ?? null, action, entityType, entityId ?? null, json(before), json(after), operator ?? 'system', reason ?? '');
}
