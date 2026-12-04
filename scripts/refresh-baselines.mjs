#!/usr/bin/env node
/**
 * Standalone CLI script to fetch fresh BLS CPI Average Retail Food Prices (Public API v1, no key required)
 * and print a SQL update file you can apply to local or remote D1 via Wrangler.
 *
 * Usage:
 *   npm run baselines:refresh
 *   npx wrangler d1 execute price-pantry-db --local --file=./bls-refresh.sql
 */

import { writeFileSync } from "node:fs";

const SERIES_MAP = [
  { slug: "milk_whole", series: "APU0000709112", divisor: 1 },
  { slug: "eggs_large", series: "APU0000708111", divisor: 12 },
  { slug: "butter_salted", series: "APU0000FS1101", divisor: 1 },
  { slug: "cheddar_cheese_block", series: "APU0000710212", divisor: 16 },
  { slug: "ice_cream", series: "APU0000710411", divisor: 64 },
  { slug: "chicken_breast_boneless", series: "APU0000706111", divisor: 1 },
  { slug: "chicken_thighs", series: "APU0000706212", divisor: 1 },
  { slug: "ground_beef_80_20", series: "APU0000703112", divisor: 1 },
  { slug: "bacon", series: "APU0000704111", divisor: 16 },
  { slug: "pork_chops", series: "APU0000704212", divisor: 1 },
  { slug: "bananas", series: "APU0000711211", divisor: 1 },
  { slug: "apples", series: "APU0000711111", divisor: 1 },
  { slug: "oranges", series: "APU0000711311", divisor: 1 },
  { slug: "strawberries", series: "APU0000711415", divisor: 16 },
  { slug: "grapes", series: "APU0000711412", divisor: 1 },
  { slug: "potatoes_russet", series: "APU0000712112", divisor: 1 },
  { slug: "tomatoes_roma", series: "APU0000712311", divisor: 1 },
  { slug: "broccoli_crowns", series: "APU0000712401", divisor: 1 },
  { slug: "bread_sandwich", series: "APU0000702111", divisor: 16 },
  { slug: "pasta_dry", series: "APU0000701322", divisor: 16 },
  { slug: "rice_white", series: "APU0000701312", divisor: 16 },
  { slug: "flour_all_purpose", series: "APU0000701111", divisor: 1 },
  { slug: "peanut_butter", series: "APU0000716141", divisor: 16 },
  { slug: "sugar_granulated", series: "APU0000715211", divisor: 1 },
  { slug: "coffee_ground", series: "APU0000717311", divisor: 16 }
];

const round4 = (n) => Math.round(n * 10000) / 10000;

async function main() {
  const year = new Date().getUTCFullYear();
  console.log(`Fetching ${SERIES_MAP.length} BLS CPI food series for ${year - 1}–${year}...`);

  const resp = await fetch("https://api.bls.gov/publicAPI/v1/timeseries/data/", {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "PricePantry-CLI/0.1" },
    body: JSON.stringify({
      seriesid: SERIES_MAP.map((s) => s.series),
      startyear: String(year - 1),
      endyear: String(year)
    })
  });

  if (!resp.ok) {
    throw new Error(`BLS API request failed with HTTP ${resp.status}`);
  }

  const json = await resp.json();
  const bySeries = new Map(SERIES_MAP.map((s) => [s.series, s]));
  const lines = [
    `-- Auto-generated BLS CPI retail baseline refresh (${new Date().toISOString()})`
  ];

  let updated = 0;
  for (const s of json?.Results?.series ?? []) {
    const meta = bySeries.get(s.seriesID);
    const latest = s.data?.find((d) => Number.isFinite(parseFloat(d.value)));
    if (!meta || !latest) continue;

    const unitAvg = parseFloat(latest.value) / meta.divisor;
    const store = round4(unitAvg * 0.85);
    const name = round4(unitAvg * 1.15);
    lines.push(
      `UPDATE baseline_prices SET store_brand_baseline = ${store}, name_brand_baseline = ${name}, source = 'bls_cpi', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE canonical_item = '${meta.slug}';`
    );
    updated += 1;
  }

  const outPath = "bls-refresh.sql";
  writeFileSync(outPath, `${lines.join("\n")}\n`, "utf8");
  console.log(`Wrote ${updated} baseline updates to ${outPath}`);
  console.log(`Apply locally:  npx wrangler d1 execute price-pantry-db --local --file=${outPath}`);
  console.log(`Apply remotely: npx wrangler d1 execute price-pantry-db --remote --file=${outPath}`);
}

main().catch((err) => {
  console.error("Failed to refresh BLS baselines:", err.message);
  process.exit(1);
});
