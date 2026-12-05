export interface Env {
  ASSETS?: Fetcher;
  DB: D1Database;
  AI?: Ai;
  /** Cloudflare Browser Run (Browser Rendering) binding — 10 min/day included on Workers Free */
  BROWSER?: BrowserRun;
  AI_TEXT_MODEL?: string;
  AI_VISION_MODEL?: string;
  APP_ENV?: string;
}

export type NormalizedUnit = "oz" | "lb" | "fl_oz" | "gal" | "ct" | "roll";

export type ExtractionMode =
  | "workers-ai-text"
  | "workers-ai-vision"
  | "local-heuristic"
  | "browser-rendering"
  | "browser-rendering-vision"
  | "sample";

export type FallbackReason =
  | "bot_blocked"
  | "store_picker"
  | "js_required"
  | "fetch_failed"
  | "no_deals_found";

export interface ExtractedDeal {
  id: string;
  raw_title: string;
  canonical_item: string | null;
  display_name: string;
  category: string;
  brand: string | null;
  is_store_brand: boolean;
  price: number;
  regular_price: number | null;
  package_size: number;
  package_unit: NormalizedUnit;
  unit_price: number;
  normalized_unit: NormalizedUnit;
  min_qty: number;
  loyalty_required: boolean;
  loyalty_program: string | null;
  valid_from: string | null;
  valid_through: string | null;
  notes?: string | null;
}

export interface AdExtractionResponse {
  status: "ok" | "fallback_required";
  cached?: boolean;
  source_url?: string;
  store_name: string;
  extraction_mode?: ExtractionMode;
  fallback_reason?: FallbackReason;
  message?: string;
  suggested_fallback?: "screenshot_or_text";
  valid_from?: string | null;
  valid_through?: string | null;
  deals: ExtractedDeal[];
  /** Additional flyer image URLs discovered on image-based ad pages (process 1 per request) */
  additional_flyer_images?: string[];
  /** When vision extraction used an image discovered on a page */
  extracted_image_url?: string;
  /** Lightweight diagnostic metadata to explain how a page was processed */
  debug?: {
    http_status?: number;
    text_chars?: number;
    price_mentions?: number;
    flyer_images_found?: number;
    ai_error?: string;
    browser_used?: boolean;
    browser_ms_used?: number;
    browser_error?: string;
  };
}

export interface BaselineItem {
  canonical_item: string;
  display_name: string;
  category: string;
  unit: NormalizedUnit;
  store_brand_baseline: number;
  name_brand_baseline: number;
  typical_package_size: number | null;
  typical_package_unit: string | null;
  source: string;
  bls_series_id: string | null;
  bls_unit_divisor?: number | null;
  usda_commodity: string | null;
  notes: string | null;
  updated_at: string;
  brand_overrides?: Record<string, { brand: string; unit_price: number; source: string }>;
}

export interface StoreChainInfo {
  id: string;
  name: string;
  adUrl: string;
  extractionHint: "html" | "image" | "store_picker" | "bot_blocked";
  loyaltyProgram?: string;
  notes?: string;
}

export interface NearbyStore {
  id: string;
  name: string;
  brand: string | null;
  address: string | null;
  city: string | null;
  lat: number;
  lon: number;
  distance_miles: number;
  chain_id: string | null;
  weekly_ad_url: string | null;
  extraction_hint: "html" | "image" | "store_picker" | "bot_blocked" | "unknown";
  loyalty_program: string | null;
  fallback_search_url: string;
  osm_shop: string;
}

export interface ReceiptItem {
  raw_title: string;
  canonical_item: string | null;
  display_name: string;
  brand: string | null;
  is_store_brand: boolean;
  price: number;
  package_size: number;
  package_unit: NormalizedUnit;
  unit_price: number;
  normalized_unit: NormalizedUnit;
}
