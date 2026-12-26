PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  year INTEGER NOT NULL,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  venue TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  scoring_rule_version TEXT NOT NULL DEFAULT 'v1',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS stages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  order_no INTEGER NOT NULL,
  group_code TEXT,
  rules_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  school TEXT NOT NULL DEFAULT '',
  short_name TEXT,
  logo_url TEXT,
  seed INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  UNIQUE(event_id, code)
);
CREATE TABLE IF NOT EXISTS levels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  stage_id INTEGER REFERENCES stages(id) ON DELETE SET NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  order_no INTEGER NOT NULL,
  multiplier REAL NOT NULL DEFAULT 1,
  threshold REAL,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(event_id, code)
);
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  stage_id INTEGER NOT NULL REFERENCES stages(id) ON DELETE CASCADE,
  group_code TEXT,
  round_no INTEGER NOT NULL,
  match_no INTEGER NOT NULL,
  scheduled_at TEXT,
  field TEXT,
  format TEXT NOT NULL DEFAULT 'BO1',
  red_team_id INTEGER REFERENCES teams(id),
  blue_team_id INTEGER REFERENCES teams(id),
  status TEXT NOT NULL DEFAULT 'scheduled',
  source_ref TEXT,
  UNIQUE(event_id, round_no, match_no)
);
CREATE TABLE IF NOT EXISTS match_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  red_score REAL NOT NULL DEFAULT 0,
  blue_score REAL NOT NULL DEFAULT 0,
  winner_team_id INTEGER REFERENCES teams(id),
  result_status TEXT NOT NULL DEFAULT 'draft',
  source_ref TEXT,
  is_canonical INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS one_canonical_result ON match_results(match_id) WHERE is_canonical = 1;
CREATE TABLE IF NOT EXISTS exchanges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  team_id INTEGER NOT NULL REFERENCES teams(id),
  level_id INTEGER REFERENCES levels(id),
  category TEXT NOT NULL DEFAULT 'visual',
  quantity REAL NOT NULL DEFAULT 0,
  base_value REAL NOT NULL DEFAULT 0,
  multiplier REAL NOT NULL DEFAULT 1,
  total_value REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft',
  source_ref TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS overrides (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  field_path TEXT NOT NULL,
  override_value TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 100,
  valid_from TEXT,
  valid_to TEXT,
  reason TEXT,
  operator TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  before_json TEXT,
  after_json TEXT,
  operator TEXT,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS calculation_cache (
  cache_key TEXT PRIMARY KEY,
  event_id INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  calculated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
