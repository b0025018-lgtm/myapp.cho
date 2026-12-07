-- =============================================================================
-- Choshux AI Shift Scheduler - Cloudflare D1 (SQLite) Schema
-- =============================================================================
PRAGMA foreign_keys = ON;

-- 1. stores: 店舗マスタ（営業時間・曜日/時間帯別必要人数とスキル要件）
CREATE TABLE IF NOT EXISTS stores (
  store_id TEXT PRIMARY KEY,
  store_name TEXT NOT NULL,
  open_time TEXT NOT NULL,                  -- 'HH:MM' 形式 (例: '10:00')
  close_time TEXT NOT NULL,                 -- 'HH:MM' 形式 (例: '23:00')
  required_slots_json TEXT NOT NULL CHECK (json_valid(required_slots_json)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. staff: スタッフマスタ（匿名ID運用でAIへの個人情報送信を防止）
CREATE TABLE IF NOT EXISTS staff (
  staff_id TEXT PRIMARY KEY,                -- 例: 'staff_01' 〜 'staff_30'
  store_id TEXT NOT NULL,
  display_name TEXT NOT NULL,               -- UI表示名（AIプロンプトには渡さない）
  access_token TEXT NOT NULL UNIQUE,        -- スタッフ専用シフト提出URL用トークン
  role_skills_json TEXT NOT NULL CHECK (json_valid(role_skills_json)), -- 例: '["hall","register"]'
  hourly_wage INTEGER NOT NULL CHECK (hourly_wage >= 0),
  max_hours_per_week REAL NOT NULL CHECK (max_hours_per_week > 0 AND max_hours_per_week <= 60),
  is_dependent INTEGER NOT NULL DEFAULT 0 CHECK (is_dependent IN (0, 1)), -- 1: 扶養内希望
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (store_id) REFERENCES stores(store_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_staff_store_id ON staff(store_id);
CREATE INDEX IF NOT EXISTS idx_staff_access_token ON staff(access_token);

-- 3. shift_requests: スタッフ希望シフト（自然文メモ＋AI構造化制約）
CREATE TABLE IF NOT EXISTS shift_requests (
  request_id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  target_date TEXT NOT NULL,                -- 'YYYY-MM-DD'
  availability_type TEXT NOT NULL CHECK (availability_type IN ('available', 'partial', 'unavailable')),
  available_start TEXT,                     -- 'HH:MM' (unavailable の場合は NULL)
  available_end TEXT,                       -- 'HH:MM' (unavailable の場合は NULL)
  raw_memo TEXT,                            -- スタッフ入力の自然文メモ
  parsed_constraints_json TEXT CHECK (parsed_constraints_json IS NULL OR json_valid(parsed_constraints_json)),
  is_submitted INTEGER NOT NULL DEFAULT 0 CHECK (is_submitted IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (store_id) REFERENCES stores(store_id) ON DELETE CASCADE,
  FOREIGN KEY (staff_id) REFERENCES staff(staff_id) ON DELETE CASCADE,
  UNIQUE (store_id, staff_id, target_date)
);

CREATE INDEX IF NOT EXISTS idx_shift_requests_store_date ON shift_requests(store_id, target_date);
CREATE INDEX IF NOT EXISTS idx_shift_requests_staff_date ON shift_requests(staff_id, target_date);

-- 4. shifts: 生成・確定シフト（休憩時間・AI推論理由・労務コンプライアンス警告）
CREATE TABLE IF NOT EXISTS shifts (
  shift_id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  shift_date TEXT NOT NULL,                 -- 'YYYY-MM-DD'
  start_time TEXT NOT NULL,                 -- 'HH:MM'
  end_time TEXT NOT NULL,                   -- 'HH:MM'
  break_minutes INTEGER NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  assigned_role TEXT NOT NULL,              -- 例: 'hall', 'kitchen', 'drink', 'register', 'leader'
  ai_reasoning TEXT,                        -- AIによる割り当て理由・配慮コメント
  compliance_warnings_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(compliance_warnings_json)),
  is_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (is_confirmed IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (store_id) REFERENCES stores(store_id) ON DELETE CASCADE,
  FOREIGN KEY (staff_id) REFERENCES staff(staff_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_shifts_store_date ON shifts(store_id, shift_date);
CREATE INDEX IF NOT EXISTS idx_shifts_staff_date ON shifts(staff_id, shift_date);
CREATE INDEX IF NOT EXISTS idx_shifts_confirmed ON shifts(store_id, shift_date, is_confirmed);
