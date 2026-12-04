import type { Env } from "../types";
import { roundUnitPrice } from "./units";

export interface BaselineRefreshSummary {
  status: "ok" | "partial" | "error";
  blsUpdated: number;
  usdaChecked: boolean;
  usdaUpdated: number;
  errors: string[];
  ranAt: string;
}

interface BlsSeriesRow {
  canonical_item: string;
  bls_series_id: string;
  bls_unit_divisor: number | null;
  store_brand_baseline: number;
  name_brand_baseline: number;
}

interface BlsApiResponse {
  status?: string;
  Results?: {
    series?: Array<{
      seriesID: string;
      data?: Array<{
        year: string;
        period: string;
        value: string;
      }>;
    }>;
  };
}

/**
 * Fetches free BLS CPI Average Retail Food Prices (Public API v1 — no API key required,
 * up to 25 series per request) and updates D1 baseline_prices.
 *
 * Because BLS publishes national blended average prices across store & name brands,
 * we derive:
 * - store_brand_baseline = round(blsUnitPrice * 0.85)
 * - name_brand_baseline  = round(blsUnitPrice * 1.15)
 */
async function refreshFromBlsCpi(env: Env, errors: string[]): Promise<number> {
  const rowsResult = await env.DB.prepare(
    `SELECT canonical_item, bls_series_id, bls_unit_divisor, store_brand_baseline, name_brand_baseline
     FROM baseline_prices
     WHERE bls_series_id IS NOT NULL AND bls_series_id != ''`
  ).all<BlsSeriesRow>();

  const rows = rowsResult.results ?? [];
  if (rows.length === 0) return 0;

  const bySeries = new Map<string, BlsSeriesRow>();
  for (const r of rows) {
    bySeries.set(r.bls_series_id, r);
  }

  const seriesIds = Array.from(bySeries.keys());
  const currentYear = new Date().getUTCFullYear();
  let updated = 0;

  // BLS v1 allows max 25 series per request
  for (let i = 0; i < seriesIds.length; i += 25) {
    const batch = seriesIds.slice(i, i + 25);
    try {
      const resp = await fetch("https://api.bls.gov/publicAPI/v1/timeseries/data/", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "PricePantry/0.1"
        },
        body: JSON.stringify({
          seriesid: batch,
          startyear: String(currentYear - 1),
          endyear: String(currentYear)
        })
      });

      if (!resp.ok) {
        errors.push(`BLS API returned HTTP ${resp.status}`);
        continue;
      }

      const json = (await resp.json()) as BlsApiResponse;
      const seriesList = json.Results?.series ?? [];
      const statements: D1PreparedStatement[] = [];

      for (const s of seriesList) {
        const meta = bySeries.get(s.seriesID);
        if (!meta) continue;
        const latest = s.data?.find((d) => Number.isFinite(parseFloat(d.value)));
        if (!latest) continue;

        const rawPrice = parseFloat(latest.value);
        const divisor = meta.bls_unit_divisor && meta.bls_unit_divisor > 0 ? meta.bls_unit_divisor : 1;
        const avgUnitPrice = rawPrice / divisor;
        if (!Number.isFinite(avgUnitPrice) || avgUnitPrice <= 0) continue;

        const storeBaseline = roundUnitPrice(avgUnitPrice * 0.85);
        const nameBaseline = roundUnitPrice(avgUnitPrice * 1.15);

        statements.push(
          env.DB.prepare(
            `UPDATE baseline_prices
             SET store_brand_baseline = ?,
                 name_brand_baseline = ?,
                 source = 'bls_cpi',
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE canonical_item = ?`
          ).bind(storeBaseline, nameBaseline, meta.canonical_item)
        );
      }

      if (statements.length > 0) {
        await env.DB.batch(statements);
        updated += statements.length;
      }
    } catch (err) {
      errors.push(`BLS batch error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return updated;
}

/**
 * Queries USDA AMS Market News public retail specialty crops / advertised prices feed
 * (free, no key required on the public JSON summary endpoints) as a weekly retail feature hook.
 * Gracefully records partial status if USDA changes or rate-limits the endpoint.
 */
async function refreshFromUsdaAms(env: Env, errors: string[]): Promise<{ checked: boolean; updated: number }> {
  // USDA AMS MARS public retail report slug 3324 (National Retail Report - Specialty Crops)
  const usdaEndpoint = "https://marsapi.ams.usda.gov/services/v1.2/reports/3324?lastReports=1";
  try {
    const resp = await fetch(usdaEndpoint, {
      headers: {
        Accept: "application/json",
        "User-Agent": "PricePantry/0.1"
      }
    });

    if (!resp.ok) {
      // USDA MARS v1.2 sometimes requires a free API key depending on report; keep BLS as primary
      errors.push(`USDA AMS endpoint returned HTTP ${resp.status} (optional feed skipped)`);
      return { checked: true, updated: 0 };
    }

    const json = (await resp.json()) as { results?: Array<Record<string, unknown>> };
    const rows = json.results ?? [];
    if (rows.length === 0) return { checked: true, updated: 0 };

    const baseRows = await env.DB.prepare(
      `SELECT canonical_item, usda_commodity FROM baseline_prices WHERE usda_commodity IS NOT NULL`
    ).all<{ canonical_item: string; usda_commodity: string }>();

    const commodities = baseRows.results ?? [];
    const statements: D1PreparedStatement[] = [];

    for (const c of commodities) {
      const target = c.usda_commodity.toLowerCase();
      const match = rows.find((r) => {
        const comm = String(r.commodity ?? "").toLowerCase();
        return comm && (target.includes(comm) || comm.includes(target.split(",")[0]));
      });
      if (!match) continue;

      const avg = Number(match.wtd_avg_price ?? match.average_price ?? match.weighted_average_price);
      if (!Number.isFinite(avg) || avg <= 0 || avg > 50) continue;

      statements.push(
        env.DB.prepare(
          `UPDATE baseline_prices
           SET notes = COALESCE(notes, '') || ' [USDA weekly feature avg: $' || ? || ']',
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE canonical_item = ? AND notes NOT LIKE '%USDA weekly feature%'`
        ).bind(avg.toFixed(2), c.canonical_item)
      );
    }

    if (statements.length > 0) {
      await env.DB.batch(statements);
    }
    return { checked: true, updated: statements.length };
  } catch (err) {
    errors.push(`USDA AMS fetch skipped: ${err instanceof Error ? err.message : String(err)}`);
    return { checked: true, updated: 0 };
  }
}

export async function refreshBaselinesJob(env: Env): Promise<BaselineRefreshSummary> {
  const ranAt = new Date().toISOString();
  const errors: string[] = [];

  const blsUpdated = await refreshFromBlsCpi(env, errors);
  const usda = await refreshFromUsdaAms(env, errors);

  const totalUpdated = blsUpdated + usda.updated;
  const status: BaselineRefreshSummary["status"] =
    totalUpdated > 0 && errors.length === 0 ? "ok" : totalUpdated > 0 ? "partial" : errors.length > 0 ? "error" : "ok";

  try {
    await env.DB.prepare(
      `INSERT INTO baseline_refresh_runs (source, status, items_updated, details_json)
       VALUES ('cron_all', ?, ?, ?)`
    )
      .bind(
        status,
        totalUpdated,
        JSON.stringify({ blsUpdated, usdaChecked: usda.checked, usdaUpdated: usda.updated, errors })
      )
      .run();
  } catch (err) {
    console.warn("Could not log baseline refresh run:", err);
  }

  return {
    status,
    blsUpdated,
    usdaChecked: usda.checked,
    usdaUpdated: usda.updated,
    errors,
    ranAt
  };
}
