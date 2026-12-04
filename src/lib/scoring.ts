import type { BaselineItem, ExtractedDeal, NormalizedUnit } from "../types";
import { convertUnitPrice, roundUnitPrice } from "./units";

export type DealVerdict = "stock_up" | "good" | "fair" | "skip" | "no_baseline";

export interface UserBaselineOverride {
  store_brand_baseline?: number;
  name_brand_baseline?: number;
  unit?: NormalizedUnit;
  brand_overrides?: Record<string, number>;
}

export interface ScoringPreferences {
  /** Global toggle: true = compare name-brand against name-brand/brand baseline; false = compare everything to cheapest/store brand */
  brandMatters: boolean;
  /** Per-canonical-item override: true = force brand-matters, false = force store-brand */
  perItemBrandPreference?: Record<string, boolean>;
  includeLoyalty: boolean;
  includeMultiBuy: boolean;
}

export interface ScoredDeal extends ExtractedDeal {
  verdict: DealVerdict;
  verdict_label: string;
  savings_pct: number | null;
  effective_baseline: number | null;
  baseline_unit: NormalizedUnit;
  comparable_unit_price: number;
  baseline_source: string | null;
  compared_against: "brand_override" | "name_brand" | "store_brand" | "none";
  brand_matters_applied: boolean;
  filtered_out_reason: "loyalty" | "multi_buy" | null;
}

export function normalizeBrandKey(brand: string | null | undefined): string {
  if (!brand) return "";
  return brand
    .trim()
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/\s+/g, " ");
}

/**
 * Resolves the effective baseline unit price for a deal across all layers:
 * 1. User's personal localStorage brand override (when brand matters)
 * 2. User's personal localStorage store/name-brand baseline
 * 3. D1 brand-specific baseline override (e.g. Kraft, Kerrygold)
 * 4. D1 baseline_prices (seed / bls_cpi / usda_ams)
 */
export function scoreDeal(
  deal: ExtractedDeal,
  baselinesBySlug: Record<string, BaselineItem>,
  userOverrides: Record<string, UserBaselineOverride>,
  prefs: ScoringPreferences
): ScoredDeal {
  let filteredReason: "loyalty" | "multi_buy" | null = null;
  if (!prefs.includeLoyalty && deal.loyalty_required) {
    filteredReason = "loyalty";
  } else if (!prefs.includeMultiBuy && deal.min_qty > 1) {
    filteredReason = "multi_buy";
  }

  const slug = deal.canonical_item ?? "";
  const baseItem = slug ? baselinesBySlug[slug] : undefined;
  const userOverride = slug ? userOverrides[slug] : undefined;

  const brandMattersForItem =
    slug && prefs.perItemBrandPreference && slug in prefs.perItemBrandPreference
      ? prefs.perItemBrandPreference[slug]
      : prefs.brandMatters;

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
      filtered_out_reason: filteredReason
    };
  }

  const targetUnit: NormalizedUnit = userOverride?.unit ?? baseItem?.unit ?? deal.normalized_unit;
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
      baseline_source: baseItem?.source ?? null,
      compared_against: "none",
      brand_matters_applied: brandMattersForItem,
      filtered_out_reason: filteredReason
    };
  }

  const brandKey = normalizeBrandKey(deal.brand);
  const useNameBrandTier = brandMattersForItem && !deal.is_store_brand && Boolean(brandKey);

  let effectiveBaseline: number | null = null;
  let baselineSource: string | null = null;
  let comparedAgainst: ScoredDeal["compared_against"] = "store_brand";

  if (useNameBrandTier) {
    // 1. User personal brand-specific override
    if (userOverride?.brand_overrides && brandKey in userOverride.brand_overrides) {
      effectiveBaseline = userOverride.brand_overrides[brandKey];
      baselineSource = "personal_brand_override";
      comparedAgainst = "brand_override";
    }
    // 2. D1 seeded/shared brand-specific override
    else if (baseItem?.brand_overrides && brandKey in baseItem.brand_overrides) {
      effectiveBaseline = baseItem.brand_overrides[brandKey].unit_price;
      baselineSource = `${baseItem.brand_overrides[brandKey].source}_brand_override`;
      comparedAgainst = "brand_override";
    }
    // 3. User personal name-brand baseline
    else if (typeof userOverride?.name_brand_baseline === "number") {
      effectiveBaseline = userOverride.name_brand_baseline;
      baselineSource = "personal_override";
      comparedAgainst = "name_brand";
    }
    // 4. D1 name-brand baseline
    else if (baseItem) {
      effectiveBaseline = baseItem.name_brand_baseline;
      baselineSource = baseItem.source;
      comparedAgainst = "name_brand";
    }
  } else {
    // Compare to cheapest / store-brand baseline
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
      filtered_out_reason: filteredReason
    };
  }

  const savingsPct = Math.round(((effectiveBaseline - convertedUnitPrice) / effectiveBaseline) * 1000) / 10;

  let verdict: DealVerdict;
  let verdictLabel: string;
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
    filtered_out_reason: filteredReason
  };
}

export function scoreDeals(
  deals: ExtractedDeal[],
  baselinesBySlug: Record<string, BaselineItem>,
  userOverrides: Record<string, UserBaselineOverride>,
  prefs: ScoringPreferences
): ScoredDeal[] {
  return deals.map((d) => scoreDeal(d, baselinesBySlug, userOverrides, prefs));
}

/**
 * Lightweight keyword matcher mapping free-text grocery item titles to canonical starter slugs.
 * Used as a fast post-processing / local-heuristic mapper without heavy CPU usage.
 */
const CANONICAL_RULES: Array<{ slug: string; category: string; pattern: RegExp }> = [
  { slug: "almond_milk", category: "Dairy & Eggs", pattern: /\b(almond|oat|soy|coconut)\s*milk\b/i },
  { slug: "milk_whole", category: "Dairy & Eggs", pattern: /\b(whole|2%|1%|skim|vitamin\s*d)?\s*milk\b/i },
  { slug: "eggs_large", category: "Dairy & Eggs", pattern: /\b(large|extra\s+large|grade\s*a|cage\s*free|pasture)?\s*eggs?\b/i },
  { slug: "peanut_butter", category: "Bakery & Pantry", pattern: /\bpeanut\s+butter\b/i },
  { slug: "butter_salted", category: "Dairy & Eggs", pattern: /\b(salted|unsalted|sweet\s+cream|irish)?\s*butter\b/i },
  { slug: "cream_cheese", category: "Dairy & Eggs", pattern: /\bcream\s+cheese\b/i },
  { slug: "mozzarella_shredded", category: "Dairy & Eggs", pattern: /\bmozzarella\b/i },
  { slug: "cheddar_cheese_block", category: "Dairy & Eggs", pattern: /\b(cheddar|colby|monterey|shredded\s+cheese|chunk\s+cheese|cheese\s+block)\b/i },
  { slug: "greek_yogurt", category: "Dairy & Eggs", pattern: /\b(greek\s+)?yogurt\b/i },
  { slug: "sour_cream", category: "Dairy & Eggs", pattern: /\bsour\s+cream\b/i },
  { slug: "ice_cream", category: "Dairy & Eggs", pattern: /\bice\s+cream\b/i },
  { slug: "chicken_breast_boneless", category: "Meat & Poultry", pattern: /\bchicken\s+breast/i },
  { slug: "chicken_thighs", category: "Meat & Poultry", pattern: /\bchicken\s+thigh/i },
  { slug: "ground_beef_80_20", category: "Meat & Poultry", pattern: /\bground\s+(beef|chuck|sirloin)\b/i },
  { slug: "ground_turkey", category: "Meat & Poultry", pattern: /\bground\s+turkey\b/i },
  { slug: "bacon", category: "Meat & Poultry", pattern: /\bbacon\b/i },
  { slug: "pork_chops", category: "Meat & Poultry", pattern: /\bpork\s+chops?\b/i },
  { slug: "salmon_fillet", category: "Meat & Poultry", pattern: /\bsalmon\b/i },
  { slug: "deli_turkey", category: "Meat & Poultry", pattern: /\b(deli|sliced|oven\s+roasted)\s+turkey\b/i },
  { slug: "bananas", category: "Produce", pattern: /\bbananas?\b/i },
  { slug: "apples", category: "Produce", pattern: /\b(gala|fuji|honeycrisp|granny\s+smith|pink\s+lady|red\s+delicious)?\s*apples?\b(?!.*juice|.*sauce|.*cider)/i },
  { slug: "oranges", category: "Produce", pattern: /\b(navel|valencia|mandarin|cara\s+cara)?\s*oranges?\b(?!.*juice)/i },
  { slug: "strawberries", category: "Produce", pattern: /\bstrawberr(y|ies)\b/i },
  { slug: "blueberries", category: "Produce", pattern: /\bblueberr(y|ies)\b/i },
  { slug: "grapes", category: "Produce", pattern: /\bgrapes?\b/i },
  { slug: "avocados", category: "Produce", pattern: /\bavocados?\b/i },
  { slug: "potatoes_russet", category: "Produce", pattern: /\b(russet|yukon|red|idaho)?\s*potatoes?\b(?!.*chips)/i },
  { slug: "onions_yellow", category: "Produce", pattern: /\b(yellow|white|sweet|vidalia|red)?\s*onions?\b/i },
  { slug: "tomatoes_roma", category: "Produce", pattern: /\b(roma|vine|beefsteak|cherry|grape)?\s*tomatoes?\b(?!.*paste|.*sauce|.*diced|.*crushed|.*canned)/i },
  { slug: "broccoli_crowns", category: "Produce", pattern: /\bbroccoli\b(?!.*frozen)/i },
  { slug: "baby_spinach", category: "Produce", pattern: /\b(baby\s+spinach|spring\s+mix|salad\s+mix|arugula)\b/i },
  { slug: "carrots_baby", category: "Produce", pattern: /\b(baby\s+)?carrots?\b/i },
  { slug: "bell_peppers", category: "Produce", pattern: /\bbell\s+peppers?\b/i },
  { slug: "mac_and_cheese", category: "Bakery & Pantry", pattern: /\bmac(aroni)?\s*(&|and|'?n'?)\s*cheese\b/i },
  { slug: "pasta_sauce", category: "Bakery & Pantry", pattern: /\b(marinara|pasta\s+sauce|spaghetti\s+sauce|alfredo\s+sauce)\b/i },
  { slug: "pasta_dry", category: "Bakery & Pantry", pattern: /\b(spaghetti|penne|rotini|rigatoni|fusilli|linguine|fettuccine|elbow\s+macaroni|pasta)\b/i },
  { slug: "bread_sandwich", category: "Bakery & Pantry", pattern: /\b(sandwich|white|wheat|whole\s+grain|sourdough|honey\s+wheat)?\s*bread\b/i },
  { slug: "tortillas_flour", category: "Bakery & Pantry", pattern: /\btortillas?\b(?!.*chips)/i },
  { slug: "rice_white", category: "Bakery & Pantry", pattern: /\b(white|jasmine|basmati|long\s+grain|brown)\s+rice\b/i },
  { slug: "oats_rolled", category: "Bakery & Pantry", pattern: /\b(rolled\s+oats|old\s+fashioned\s+oats|quick\s+oats|oatmeal)\b/i },
  { slug: "cereal_breakfast", category: "Bakery & Pantry", pattern: /\b(cereal|cheerios|frosted\s+flakes|corn\s+flakes|honey\s+bunches|raisin\s+bran|mini\s+wheats)\b/i },
  { slug: "flour_all_purpose", category: "Bakery & Pantry", pattern: /\b(all[- ]purpose|unbleached|bread)\s+flour\b/i },
  { slug: "olive_oil_extra_virgin", category: "Bakery & Pantry", pattern: /\bolive\s+oil\b/i },
  { slug: "canned_tomatoes", category: "Bakery & Pantry", pattern: /\b(crushed|diced|stewed|whole\s+peeled|fire\s+roasted)\s+tomatoes\b/i },
  { slug: "black_beans_canned", category: "Bakery & Pantry", pattern: /\b(black|pinto|kidney|garbanzo|cannellini)\s+beans\b/i },
  { slug: "canned_tuna", category: "Bakery & Pantry", pattern: /\b(chunk\s+light|albacore|solid\s+white)?\s*tuna\b/i },
  { slug: "ketchup", category: "Bakery & Pantry", pattern: /\bketchup\b/i },
  { slug: "mayonnaise", category: "Bakery & Pantry", pattern: /\bmayo(nnaise)?\b/i },
  { slug: "sugar_granulated", category: "Bakery & Pantry", pattern: /\b(granulated|white|pure\s+cane)\s+sugar\b/i },
  { slug: "coffee_ground", category: "Beverages & Snacks", pattern: /\b(ground|roast|whole\s+bean)?\s*coffee\b/i },
  { slug: "orange_juice", category: "Beverages & Snacks", pattern: /\borange\s+juice\b/i },
  { slug: "soda_12pk", category: "Beverages & Snacks", pattern: /\b(coca-?cola|coke|pepsi|sprite|dr\s+pepper|mountain\s+dew|7up|root\s+beer|soda)\b/i },
  { slug: "sparkling_water", category: "Beverages & Snacks", pattern: /\b(sparkling\s+water|seltzer|la\s*croix|bubly|waterloo|polar)\b/i },
  { slug: "tortilla_chips", category: "Beverages & Snacks", pattern: /\b(tortilla\s+chips|tostitos|doritos)\b/i },
  { slug: "potato_chips", category: "Beverages & Snacks", pattern: /\b(potato\s+chips|lay'?s|ruffles|kettle\s+brand|cape\s+cod)\b/i },
  { slug: "frozen_pizza", category: "Frozen & Household", pattern: /\b(frozen\s+)?pizza\b/i },
  { slug: "frozen_vegetables", category: "Frozen & Household", pattern: /\bfrozen\s+(vegetables|broccoli|peas|corn|green\s+beans|mixed\s+veggies)\b/i },
  { slug: "paper_towels", category: "Frozen & Household", pattern: /\bpaper\s+towels?\b/i },
  { slug: "laundry_detergent", category: "Frozen & Household", pattern: /\blaundry\s+detergent\b|\btide\b|\bgain\s+liquid\b/i }
];

export function matchCanonicalItem(title: string): { canonical_item: string; category: string } | null {
  for (const rule of CANONICAL_RULES) {
    if (rule.pattern.test(title)) {
      return { canonical_item: rule.slug, category: rule.category };
    }
  }
  return null;
}
