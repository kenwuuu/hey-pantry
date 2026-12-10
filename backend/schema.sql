-- Hey Pantry inventory store (SQLite). Replaces the Airtable "Pantry" base.
-- Mirrors src/contracts/inventory.ts; the FastAPI service maps rows 1:1 to InventoryItem JSON.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS location (
  id          TEXT PRIMARY KEY,          -- cabinet / appliance id from the kitchen config, e.g. 'U3', 'fridge'
  label       TEXT NOT NULL,
  shelves     INTEGER NOT NULL DEFAULT 1 CHECK (shelves >= 1)
);

CREATE TABLE IF NOT EXISTS inventory_item (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  quantity    REAL NOT NULL CHECK (quantity >= 0),
  unit        TEXT NOT NULL CHECK (unit IN ('g','kg','ml','l','pcs','tsp','tbsp','cup')),
  reorder_at  REAL NOT NULL DEFAULT 0,
  location_id TEXT NOT NULL REFERENCES location(id) ON UPDATE CASCADE,
  shelf       INTEGER NOT NULL DEFAULT 0 CHECK (shelf >= 0),
  opened_on   TEXT,                      -- ISO date YYYY-MM-DD
  expires_on  TEXT,                      -- ISO date YYYY-MM-DD
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS inventory_item_location ON inventory_item(location_id, shelf);
CREATE INDEX IF NOT EXISTS inventory_item_name ON inventory_item(name COLLATE NOCASE);

-- The active recipe and its progress are committed together.
CREATE TABLE IF NOT EXISTS cooking_session (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  recipe_json TEXT NOT NULL,
  step_index  INTEGER NOT NULL CHECK (step_index >= 0),
  -- 'gather': collecting ingredients before step one; 'cook': working through the steps.
  phase       TEXT NOT NULL DEFAULT 'gather' CHECK (phase IN ('gather', 'cook'))
);

-- Append-only audit of quantity changes (voice or UI), for reconciling stock.
CREATE TABLE IF NOT EXISTS inventory_event (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id     TEXT NOT NULL REFERENCES inventory_item(id) ON DELETE CASCADE,
  at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  delta       REAL NOT NULL,
  source      TEXT NOT NULL CHECK (source IN ('voice','ui','import')),
  transcript  TEXT
);

-- Stock status is derived, never stored (see src/inventory/status.ts):
--   expired   expires_on < today
--   out       quantity <= 0
--   expiring  expires_on within 7 days
--   low       reorder_at > 0 AND quantity <= reorder_at
--   ok        otherwise
