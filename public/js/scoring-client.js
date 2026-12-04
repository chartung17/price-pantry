/**
 * Client-side unit conversion and layered deal scoring engine.
 * Mirrors src/lib/units.ts and src/lib/scoring.ts for instant 0-latency UI toggling
 * (Brand Matters, per-item brand overrides, loyalty/multi-buy filters, personal baseline edits).
 */

const UNIT_FAMILY = {
  oz: "weight",
  lb: "weight",
  fl_oz: "volume",
  gal: "volume",
  ct: "count",
  roll: "roll"
};

export function roundUnitPrice(n) {
  return Math.round(n * 10000) / 10000;
}

export function normalizeBrandKey(brand) {
  if (!brand) return "";
  return String(brand)
    .trim()
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/\s+/g, " ");
}

export function convertQuantity(qty, fromUnit, toUnit) {
  if (!Number.isFinite(qty) || qty <= 0) return null;
  if (fromUnit === toUnit) return qty;
  if (UNIT_FAMILY[fromUnit] !== UNIT_FAMILY[toUnit]) return null;
  if (fromUnit === "lb" && toUnit === "oz") return qty * 16;
  if (fromUnit === "oz" && toUnit === "lb") return qty / 16;
  if (fromUnit === "gal" && toUnit === "fl_oz") return qty * 128;
  if (fromUnit === "fl_oz" && toUnit === "gal") return qty / 128;
  return null;
}

export function convertUnitPrice(unitPrice, fromUnit, toUnit) {
  if (!Number.isFinite(unitPrice) || unitPrice < 0) return null;
  if (fromUnit === toUnit) return unitPrice;
  const oneToInFrom = convertQuantity(1, toUnit, fromUnit);
  if (oneToInFrom === null) return null;
  return roundUnitPrice(unitPrice * oneToInFrom);
}

export function formatUnitLabel(unit) {
  if (unit === "fl_oz") return "fl oz";
  return unit || "ea";
}

export function formatUnitPrice(value, unit) {
  if (!Number.isFinite(value)) return "—";
  const formatted = value < 1 ? `$${value.toFixed(3).replace(/0$/, "")}` : `$${value.toFixed(2)}`;
  return `${formatted}/${formatUnitLabel(unit)}`;
}

export function formatMoney(value) {
  if (!Number.isFinite(value)) return "—";
  return `$${value.toFixed(2)}`;
}

export function scoreDeal(deal, baselinesBySlug, userOverrides, prefs) {
  let filteredReason = null;
  if (!prefs.includeLoyalty && deal.loyalty_required) {
    filteredReason = "loyalty";
  } else if (!prefs.includeMultiBuy && (deal.min_qty || 1) > 1) {
    filteredReason = "multi_buy";
  }

  const slug = deal.canonical_item || "";
  const baseItem = slug ? baselinesBySlug[slug] : null;
  const userOverride = slug ? userOverrides[slug] : null;

  const hasPerItemPref =
    slug && prefs.perItemBrandPreference && Object.prototype.hasOwnProperty.call(prefs.perItemBrandPreference, slug);
  const brandMattersForItem = hasPerItemPref ? Boolean(prefs.perItemBrandPreference[slug]) : Boolean(prefs.brandMatters);

  if (!baseItem && !userOverride) {
    return {
      ...deal,
      verdict: "no_baseline",
      verdict_label: "No Baseline",
      savings_pct: null,
      effective_baseline: null,
      baseline_unit: deal.normalized_unit,
      comparable_unit_price: deal.unit_price,
      baseline_source: null,
      compared_against: "none",
      brand_matters_applied: brandMattersForItem,
      has_per_item_override: hasPerItemPref,
      filtered_out_reason: filteredReason
    };
  }

  const targetUnit = userOverride?.unit || baseItem?.unit || deal.normalized_unit;
  const convertedUnitPrice = convertUnitPrice(deal.unit_price, deal.normalized_unit, targetUnit);

  if (convertedUnitPrice === null) {
    return {
      ...deal,
      verdict: "no_baseline",
      verdict_label: "Unit Mismatch",
      savings_pct: null,
      effective_baseline: null,
      baseline_unit: targetUnit,
      comparable_unit_price: deal.unit_price,
      baseline_source: baseItem?.source || null,
      compared_against: "none",
      brand_matters_applied: brandMattersForItem,
      has_per_item_override: hasPerItemPref,
      filtered_out_reason: filteredReason
    };
  }

  const brandKey = normalizeBrandKey(deal.brand);
  const useNameBrandTier = brandMattersForItem && !deal.is_store_brand && Boolean(brandKey);

  let effectiveBaseline = null;
  let baselineSource = null;
  let comparedAgainst = "store_brand";

  if (useNameBrandTier) {
    if (userOverride?.brand_overrides && Object.prototype.hasOwnProperty.call(userOverride.brand_overrides, brandKey)) {
      effectiveBaseline = userOverride.brand_overrides[brandKey];
      baselineSource = "personal_brand_override";
      comparedAgainst = "brand_override";
    } else if (baseItem?.brand_overrides && Object.prototype.hasOwnProperty.call(baseItem.brand_overrides, brandKey)) {
      effectiveBaseline = baseItem.brand_overrides[brandKey].unit_price;
      baselineSource = `${baseItem.brand_overrides[brandKey].source}_brand_override`;
      comparedAgainst = "brand_override";
    } else if (typeof userOverride?.name_brand_baseline === "number") {
      effectiveBaseline = userOverride.name_brand_baseline;
      baselineSource = "personal_override";
      comparedAgainst = "name_brand";
    } else if (baseItem) {
      effectiveBaseline = baseItem.name_brand_baseline;
      baselineSource = baseItem.source;
      comparedAgainst = "name_brand";
    }
  } else {
    if (typeof userOverride?.store_brand_baseline === "number") {
      effectiveBaseline = userOverride.store_brand_baseline;
      baselineSource = "personal_override";
      comparedAgainst = "store_brand";
    } else if (baseItem) {
      effectiveBaseline = baseItem.store_brand_baseline;
      baselineSource = baseItem.source;
      comparedAgainst = "store_brand";
    }
  }

  if (effectiveBaseline === null || effectiveBaseline <= 0) {
    return {
      ...deal,
      verdict: "no_baseline",
      verdict_label: "No Baseline",
      savings_pct: null,
      effective_baseline: null,
      baseline_unit: targetUnit,
      comparable_unit_price: convertedUnitPrice,
      baseline_source: null,
      compared_against: "none",
      brand_matters_applied: brandMattersForItem,
      has_per_item_override: hasPerItemPref,
      filtered_out_reason: filteredReason
    };
  }

  const savingsPct = Math.round(((effectiveBaseline - convertedUnitPrice) / effectiveBaseline) * 1000) / 10;

  let verdict;
  let verdictLabel;
  if (savingsPct >= 25) {
    verdict = "stock_up";
    verdictLabel = "Stock-Up Deal";
  } else if (savingsPct >= 10) {
    verdict = "good";
    verdictLabel = "Good Deal";
  } else if (savingsPct >= -5) {
    verdict = "fair";
    verdictLabel = "Everyday Price";
  } else {
    verdict = "skip";
    verdictLabel = !brandMattersForItem && !deal.is_store_brand ? "Pricier than Store Brand" : "Skip / High";
  }

  return {
    ...deal,
    verdict,
    verdict_label: verdictLabel,
    savings_pct: savingsPct,
    effective_baseline: roundUnitPrice(effectiveBaseline),
    baseline_unit: targetUnit,
    comparable_unit_price: convertedUnitPrice,
    baseline_source: baselineSource,
    compared_against: comparedAgainst,
    brand_matters_applied: brandMattersForItem,
    has_per_item_override: hasPerItemPref,
    filtered_out_reason: filteredReason
  };
}
