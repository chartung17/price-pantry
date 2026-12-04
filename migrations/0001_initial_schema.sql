-- Price Pantry D1 Initial Schema
-- Designed for aggressive caching within Cloudflare Workers Free Tier limits.

CREATE TABLE IF NOT EXISTS zip_cache (
  zip TEXT PRIMARY KEY,
  city TEXT NOT NULL,
  state TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS store_cache (
  cache_key TEXT PRIMARY KEY,
  zip TEXT NOT NULL,
  radius_m INTEGER NOT NULL,
  stores_json TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'overpass',
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_store_cache_zip ON store_cache (zip);
CREATE INDEX IF NOT EXISTS idx_store_cache_expires ON store_cache (expires_at);

CREATE TABLE IF NOT EXISTS ad_cache (
  url_hash TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  store_name TEXT,
  status TEXT NOT NULL, -- 'ok' | 'fallback_required'
  extraction_mode TEXT, -- 'workers-ai-text' | 'workers-ai-vision' | 'local-heuristic' | 'browser-rendering'
  fallback_reason TEXT, -- 'bot_blocked' | 'store_picker' | 'js_required' | 'fetch_failed'
  payload_json TEXT NOT NULL,
  valid_from TEXT,
  valid_through TEXT,
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ad_cache_expires ON ad_cache (expires_at);

CREATE TABLE IF NOT EXISTS baseline_prices (
  canonical_item TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit TEXT NOT NULL, -- 'oz' | 'lb' | 'fl_oz' | 'ct' | 'gal' | 'roll'
  store_brand_baseline REAL NOT NULL,
  name_brand_baseline REAL NOT NULL,
  typical_package_size REAL,
  typical_package_unit TEXT,
  source TEXT NOT NULL DEFAULT 'seed', -- 'seed' | 'bls_cpi' | 'usda_ams'
  bls_series_id TEXT,
  bls_unit_divisor REAL DEFAULT 1, -- divides raw BLS series price into this item's unit
  usda_commodity TEXT,
  notes TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_baseline_prices_category ON baseline_prices (category);

CREATE TABLE IF NOT EXISTS baseline_brand_overrides (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  canonical_item TEXT NOT NULL,
  brand TEXT NOT NULL,
  brand_normalized TEXT NOT NULL,
  unit_price REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'seed',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(canonical_item, brand_normalized),
  FOREIGN KEY (canonical_item) REFERENCES baseline_prices (canonical_item) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_brand_overrides_item ON baseline_brand_overrides (canonical_item);

CREATE TABLE IF NOT EXISTS baseline_refresh_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL, -- 'bls_cpi' | 'usda_ams' | 'cron_all'
  status TEXT NOT NULL, -- 'ok' | 'partial' | 'error'
  items_updated INTEGER NOT NULL DEFAULT 0,
  details_json TEXT,
  ran_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
