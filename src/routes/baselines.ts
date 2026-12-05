import type { BaselineItem, Env, NormalizedUnit } from "../types";
import { refreshBaselinesJob } from "../lib/baselines-refresh";
import { errorResponse, jsonResponse } from "../lib/http";

interface BaselineRow {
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
  usda_commodity: string | null;
  notes: string | null;
  updated_at: string;
}

interface BrandOverrideRow {
  canonical_item: string;
  brand: string;
  brand_normalized: string;
  unit_price: number;
  source: string;
}

export async function handleGetBaselines(env: Env): Promise<Response> {
  try {
    const [itemsRes, overridesRes, lastRun] = await Promise.all([
      env.DB.prepare(
        `SELECT canonical_item, display_name, category, unit,
                store_brand_baseline, name_brand_baseline,
                typical_package_size, typical_package_unit,
                source, bls_series_id, usda_commodity, notes, updated_at
         FROM baseline_prices
         ORDER BY category ASC, display_name ASC`
      ).all<BaselineRow>(),
      env.DB.prepare(
        `SELECT canonical_item, brand, brand_normalized, unit_price, source
         FROM baseline_brand_overrides`
      ).all<BrandOverrideRow>(),
      env.DB.prepare(
        `SELECT source, status, items_updated, ran_at
         FROM baseline_refresh_runs
         ORDER BY id DESC LIMIT 1`
      ).first<{ source: string; status: string; items_updated: number; ran_at: string }>()
    ]);

    const overridesByItem = new Map<string, Record<string, { brand: string; unit_price: number; source: string }>>();
    for (const ov of overridesRes.results ?? []) {
      const bucket = overridesByItem.get(ov.canonical_item) ?? {};
      bucket[ov.brand_normalized] = {
        brand: ov.brand,
        unit_price: ov.unit_price,
        source: ov.source
      };
      overridesByItem.set(ov.canonical_item, bucket);
    }

    const items: BaselineItem[] = (itemsRes.results ?? []).map((row) => ({
      ...row,
      brand_overrides: overridesByItem.get(row.canonical_item) ?? {}
    }));

    return jsonResponse(
      {
        count: items.length,
        last_refresh: lastRun ?? null,
        items
      },
      200,
      { "Cache-Control": "public, max-age=300" }
    );
  } catch (err) {
    console.error("Failed to fetch baselines from D1:", err);
    return errorResponse("Failed to load the starter price book. Please try again in a moment.", 500);
  }
}

export async function handleRefreshBaselines(env: Env): Promise<Response> {
  try {
    const summary = await refreshBaselinesJob(env);
    return jsonResponse(summary);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to refresh baselines.";
    return errorResponse(message, 500);
  }
}
