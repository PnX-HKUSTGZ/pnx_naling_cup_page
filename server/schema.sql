PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season TEXT NOT NULL,
  year INTEGER,
  zone TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  venue TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  status TEXT NOT NULL DEFAULT 'draft',
  scoring_rule_version TEXT NOT NULL DEFAULT 'swiss-v1',
  scoring_config_json TEXT NOT NULL DEFAULT '{}',
  featured_match_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS stages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  stage_code TEXT NOT NULL,
  type TEXT,
  name TEXT NOT NULL,
  order_no INTEGER NOT NULL DEFAULT 0,
  group_code TEXT,
  rules_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE(event_id, stage_code)
);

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

CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_key TEXT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  school TEXT NOT NULL DEFAULT '',
  short_name TEXT,
  logo_url TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#64748b',
  seed INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  total_damage INTEGER NOT NULL DEFAULT 0,
  kills INTEGER NOT NULL DEFAULT 0,
  total_econ INTEGER NOT NULL DEFAULT 0,
  rune_active INTEGER NOT NULL DEFAULT 0,
  avg_score REAL,
  UNIQUE(event_id, team_key)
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
  match_code TEXT,
  group_code TEXT,
  date_key TEXT,
  time_slot TEXT,
  round_no INTEGER NOT NULL DEFAULT 0,
  match_no INTEGER NOT NULL DEFAULT 0,
  display_no TEXT,
  bo_format TEXT NOT NULL DEFAULT 'BO1',
  arena TEXT NOT NULL DEFAULT '',
  field TEXT,
  format TEXT,
  scheduled_at TEXT,
  bracket_node_id TEXT,
  bracket_order INTEGER,
  red_team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  blue_team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  red_placeholder TEXT,
  blue_placeholder TEXT,
  status TEXT NOT NULL DEFAULT 'upcoming',
  source_ref TEXT,
  UNIQUE(event_id, match_code)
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

CREATE TABLE IF NOT EXISTS match_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  red_score REAL NOT NULL DEFAULT 0,
  blue_score REAL NOT NULL DEFAULT 0,
  winner_team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  games_json TEXT NOT NULL DEFAULT '[]',
  result_status TEXT NOT NULL DEFAULT 'draft',
  source_ref TEXT,
  reason TEXT,
  is_canonical INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS one_canonical_result
  ON match_results(match_id) WHERE is_canonical = 1;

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
  event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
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
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  payload_json TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  calculated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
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

CREATE TABLE IF NOT EXISTS match_games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  game_no INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'upcoming',
  result_status TEXT NOT NULL DEFAULT 'draft',
  red_use_simple INTEGER NOT NULL DEFAULT 0,
  blue_use_simple INTEGER NOT NULL DEFAULT 0,
  red_yellow_cards INTEGER NOT NULL DEFAULT 0,
  blue_yellow_cards INTEGER NOT NULL DEFAULT 0,
  red_red_card INTEGER NOT NULL DEFAULT 0,
  blue_red_card INTEGER NOT NULL DEFAULT 0,
  red_weight_kg REAL,
  red_length_mm REAL,
  red_width_mm REAL,
  red_height_mm REAL,
  red_max_dim_mm REAL,
  blue_weight_kg REAL,
  blue_length_mm REAL,
  blue_width_mm REAL,
  blue_height_mm REAL,
  blue_max_dim_mm REAL,
  red_spec_penalty_pct REAL NOT NULL DEFAULT 0,
  blue_spec_penalty_pct REAL NOT NULL DEFAULT 0,
  red_manual_adjust REAL NOT NULL DEFAULT 0,
  blue_manual_adjust REAL NOT NULL DEFAULT 0,
  red_raw_score REAL NOT NULL DEFAULT 0,
  blue_raw_score REAL NOT NULL DEFAULT 0,
  red_final_score REAL NOT NULL DEFAULT 0,
  blue_final_score REAL NOT NULL DEFAULT 0,
  winner_side TEXT,
  reason TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(match_id, game_no)
);

CREATE TABLE IF NOT EXISTS match_game_exchanges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL REFERENCES match_games(id) ON DELETE CASCADE,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  side TEXT NOT NULL,
  team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  zone TEXT NOT NULL,
  level_code TEXT NOT NULL DEFAULT '',
  level_order INTEGER NOT NULL DEFAULT 0,
  ore_type TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  base_value REAL NOT NULL DEFAULT 0,
  applied_multiplier REAL NOT NULL DEFAULT 1,
  score REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(game_id, side, zone, level_code, ore_type)
);

CREATE INDEX IF NOT EXISTS idx_matches_event_date ON matches(event_id, date_key, round_no, match_no);
CREATE INDEX IF NOT EXISTS idx_results_match_canonical ON match_results(match_id, is_canonical);
CREATE INDEX IF NOT EXISTS idx_stats_match ON match_team_stats(match_id);
CREATE INDEX IF NOT EXISTS idx_match_games_match ON match_games(match_id, game_no);
CREATE INDEX IF NOT EXISTS idx_game_exchanges_game ON match_game_exchanges(game_id);
CREATE INDEX IF NOT EXISTS idx_game_exchanges_match ON match_game_exchanges(match_id);
CREATE INDEX IF NOT EXISTS idx_overrides_entity ON overrides(event_id, entity_type, entity_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_audit_event ON audit_log(event_id, id DESC);
