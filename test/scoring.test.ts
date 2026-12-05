import { describe, expect, it } from "vitest";
import { matchCanonicalItem, resolveCanonicalItem, scoreDeal, VALID_CANONICAL_SLUGS } from "../src/lib/scoring";
import type { BaselineItem, ExtractedDeal } from "../src/types";

const BASELINES: Record<string, BaselineItem> = {
  cheddar_cheese_block: {
    canonical_item: "cheddar_cheese_block",
    display_name: "Cheddar Cheese (Block/Shred)",
    category: "Dairy & Eggs",
    unit: "oz",
    store_brand_baseline: 0.25,
    name_brand_baseline: 0.4,
    typical_package_size: 8,
    typical_package_unit: "oz",
    source: "seed",
    bls_series_id: "APU0000710212",
    usda_commodity: "Cheese, Natural Cheddar",
    notes: null,
    updated_at: "2026-12-01T00:00:00Z",
    brand_overrides: {
      kraft: { brand: "Kraft", unit_price: 0.42, source: "seed" }
    }
  },
  butter_salted: {
    canonical_item: "butter_salted",
    display_name: "Salted Butter",
    category: "Dairy & Eggs",
    unit: "lb",
    store_brand_baseline: 4.19,
    name_brand_baseline: 5.79,
    typical_package_size: 1,
    typical_package_unit: "lb",
    source: "seed",
    bls_series_id: "APU0000FS1101",
    usda_commodity: "Butter",
    notes: null,
    updated_at: "2026-12-01T00:00:00Z",
    brand_overrides: {
      kerrygold: { brand: "Kerrygold", unit_price: 7.98, source: "seed" }
    }
  },
  chicken_breast_boneless: {
    canonical_item: "chicken_breast_boneless",
    display_name: "Boneless Skinless Chicken Breast",
    category: "Meat & Poultry",
    unit: "lb",
    store_brand_baseline: 3.49,
    name_brand_baseline: 4.99,
    typical_package_size: 1,
    typical_package_unit: "lb",
    source: "seed",
    bls_series_id: "APU0000706111",
    usda_commodity: "Chicken Breast, Boneless",
    notes: null,
    updated_at: "2026-12-01T00:00:00Z"
  },
  greek_yogurt: {
    canonical_item: "greek_yogurt",
    display_name: "Greek Yogurt",
    category: "Dairy & Eggs",
    unit: "oz",
    store_brand_baseline: 0.13,
    name_brand_baseline: 0.22,
    typical_package_size: 32,
    typical_package_unit: "oz",
    source: "seed",
    bls_series_id: null,
    usda_commodity: "Yogurt, Greek",
    notes: null,
    updated_at: "2026-12-01T00:00:00Z"
  },
  ice_cream: {
    canonical_item: "ice_cream",
    display_name: "Ice Cream",
    category: "Dairy & Eggs",
    unit: "fl_oz",
    store_brand_baseline: 0.065,
    name_brand_baseline: 0.115,
    typical_package_size: 48,
    typical_package_unit: "fl_oz",
    source: "seed",
    bls_series_id: "APU0000710411",
    usda_commodity: "Ice Cream",
    notes: null,
    updated_at: "2026-12-01T00:00:00Z"
  },
  soda_12pk: {
    canonical_item: "soda_12pk",
    display_name: "Soda (12 oz Cans)",
    category: "Beverages & Snacks",
    unit: "ct",
    store_brand_baseline: 0.38,
    name_brand_baseline: 0.68,
    typical_package_size: 12,
    typical_package_unit: "ct",
    source: "seed",
    bls_series_id: null,
    usda_commodity: "Carbonated Soft Drinks",
    notes: null,
    updated_at: "2026-12-01T00:00:00Z",
    brand_overrides: {
      pepsi: { brand: "Pepsi", unit_price: 0.7, source: "seed" }
    }
  },
  paper_towels: {
    canonical_item: "paper_towels",
    display_name: "Paper Towels (Double Roll)",
    category: "Frozen & Household",
    unit: "roll",
    store_brand_baseline: 1.25,
    name_brand_baseline: 2.15,
    typical_package_size: 6,
    typical_package_unit: "roll",
    source: "seed",
    bls_series_id: null,
    usda_commodity: "Paper Towels",
    notes: null,
    updated_at: "2026-12-01T00:00:00Z"
  },
  buns_rolls: {
    canonical_item: "buns_rolls",
    display_name: "Hamburger / Hot Dog Buns & Dinner Rolls",
    category: "Bakery & Pantry",
    unit: "ct",
    store_brand_baseline: 0.22,
    name_brand_baseline: 0.42,
    typical_package_size: 8,
    typical_package_unit: "ct",
    source: "seed",
    bls_series_id: null,
    usda_commodity: "Buns and Rolls",
    notes: null,
    updated_at: "2026-12-01T00:00:00Z"
  }
};

const KRAFT_CHEESE_DEAL: ExtractedDeal = {
  id: "d1",
  raw_title: "Kraft Shredded Cheddar 8 oz — 2/$5",
  canonical_item: "cheddar_cheese_block",
  display_name: "Kraft Shredded Cheddar",
  category: "Dairy & Eggs",
  brand: "Kraft",
  is_store_brand: false,
  price: 2.5,
  regular_price: 3.99,
  package_size: 8,
  package_unit: "oz",
  unit_price: 0.3125,
  normalized_unit: "oz",
  min_qty: 2,
  loyalty_required: true,
  loyalty_program: "Store Rewards",
  valid_from: "2026-12-04",
  valid_through: "2026-12-10"
};

describe("scoreDeal", () => {
  it("flags name-brand sale as pricier when Brand Matters is OFF", () => {
    const scored = scoreDeal(KRAFT_CHEESE_DEAL, BASELINES, {}, {
      brandMatters: false,
      includeLoyalty: true,
      includeMultiBuy: true
    });

    expect(scored.compared_against).toBe("store_brand");
    expect(scored.effective_baseline).toBe(0.25);
    expect(scored.verdict).toBe("skip");
    expect(scored.verdict_label).toBe("Pricier than Store Brand");
    expect(scored.savings_pct).toBeLessThan(0);
  });

  it("scores Kraft cheddar as Stock-Up Deal against Kraft brand override when Brand Matters is ON", () => {
    const scored = scoreDeal(KRAFT_CHEESE_DEAL, BASELINES, {}, {
      brandMatters: true,
      includeLoyalty: true,
      includeMultiBuy: true
    });

    expect(scored.compared_against).toBe("brand_override");
    expect(scored.effective_baseline).toBe(0.42);
    expect(scored.verdict).toBe("stock_up");
    expect(scored.savings_pct).toBeCloseTo(25.6, 1);
  });

  it("honors per-item brand preference override even when global Brand Matters is OFF", () => {
    const scored = scoreDeal(KRAFT_CHEESE_DEAL, BASELINES, {}, {
      brandMatters: false,
      perItemBrandPreference: { cheddar_cheese_block: true },
      includeLoyalty: true,
      includeMultiBuy: true
    });

    expect(scored.brand_matters_applied).toBe(true);
    expect(scored.compared_against).toBe("brand_override");
    expect(scored.verdict).toBe("stock_up");
  });

  it("prioritizes personal user localStorage overrides over D1 baselines", () => {
    const scored = scoreDeal(
      KRAFT_CHEESE_DEAL,
      BASELINES,
      { cheddar_cheese_block: { brand_overrides: { kraft: 0.35 } } },
      { brandMatters: true, includeLoyalty: true, includeMultiBuy: true }
    );

    expect(scored.effective_baseline).toBe(0.35);
    expect(scored.baseline_source).toBe("personal_brand_override");
    expect(scored.verdict).toBe("good");
  });

  it("converts oz deal pricing to lb baseline accurately (Kerrygold 8 oz butter)", () => {
    const kerrygoldDeal: ExtractedDeal = {
      id: "d2",
      raw_title: "Kerrygold Pure Irish Butter 8 oz $2.99",
      canonical_item: "butter_salted",
      display_name: "Kerrygold Salted Butter",
      category: "Dairy & Eggs",
      brand: "Kerrygold",
      is_store_brand: false,
      price: 2.99,
      regular_price: 4.49,
      package_size: 8,
      package_unit: "oz",
      unit_price: 0.3738,
      normalized_unit: "oz",
      min_qty: 1,
      loyalty_required: false,
      loyalty_program: null,
      valid_from: null,
      valid_through: null
    };

    const scored = scoreDeal(kerrygoldDeal, BASELINES, {}, {
      brandMatters: true,
      includeLoyalty: true,
      includeMultiBuy: true
    });

    expect(scored.baseline_unit).toBe("lb");
    expect(scored.comparable_unit_price).toBeCloseTo(5.98, 1);
    expect(scored.effective_baseline).toBe(7.98);
    expect(scored.verdict).toBe("stock_up");
  });

  it("resolves AI-invented slugs and estimates missing 1 ct package size from typical_package_size", () => {
    const chickenDeal: ExtractedDeal = {
      id: "d3",
      raw_title: "Boneless Skinless Chicken Breasts $2.49",
      canonical_item: "chicken_breast", // AI-invented shortened slug
      display_name: "Boneless Skinless Chicken Breasts",
      category: "Meat & Poultry",
      brand: null,
      is_store_brand: true,
      price: 2.49,
      regular_price: null,
      package_size: 1,
      package_unit: "ct", // missing size fallback
      unit_price: 2.49,
      normalized_unit: "ct",
      min_qty: 1,
      loyalty_required: false,
      loyalty_program: null,
      valid_from: null,
      valid_through: null
    };

    const scored = scoreDeal(chickenDeal, BASELINES, {}, {
      brandMatters: false,
      includeLoyalty: true,
      includeMultiBuy: true
    });

    expect(scored.canonical_item).toBe("chicken_breast_boneless");
    expect(scored.baseline_unit).toBe("lb");
    expect(scored.comparable_unit_price).toBeCloseTo(2.49, 2);
    expect(scored.size_estimated).toBe(true);
    expect(scored.estimated_package_label).toBe("Est. 1 lb");
    expect(scored.verdict).toBe("stock_up");
  });

  it("estimates single-serve 5.3 oz Greek yogurt cups when priced under $2.25 with missing size", () => {
    const yogurtDeal: ExtractedDeal = {
      id: "d4",
      raw_title: "Dannon Light + Fit Greek Yogurt 10/$10",
      canonical_item: "yogurt",
      display_name: "Dannon Greek Yogurt",
      category: "Dairy & Eggs",
      brand: "Dannon",
      is_store_brand: false,
      price: 1.0,
      regular_price: null,
      package_size: 1,
      package_unit: "ct",
      unit_price: 1.0,
      normalized_unit: "ct",
      min_qty: 10,
      loyalty_required: false,
      loyalty_program: null,
      valid_from: null,
      valid_through: null
    };

    const scored = scoreDeal(yogurtDeal, BASELINES, {}, {
      brandMatters: true,
      includeLoyalty: true,
      includeMultiBuy: true
    });

    expect(scored.canonical_item).toBe("greek_yogurt");
    expect(scored.size_estimated).toBe(true);
    expect(scored.estimated_package_label).toBe("Est. 5.3 oz");
    expect(scored.comparable_unit_price).toBeCloseTo(1 / 5.3, 3);
    expect(scored.verdict).toBe("good");
  });

  it("scores oz liquids/ice cream against fl_oz baselines and ct paper towels against roll baselines", () => {
    const iceCreamDeal: ExtractedDeal = {
      id: "d5",
      raw_title: "Blue Bunny Ice Cream 48 oz $2.99",
      canonical_item: "ice_cream",
      display_name: "Blue Bunny Ice Cream",
      category: "Dairy & Eggs",
      brand: "Blue Bunny",
      is_store_brand: false,
      price: 2.99,
      regular_price: null,
      package_size: 48,
      package_unit: "oz",
      unit_price: 0.0623,
      normalized_unit: "oz",
      min_qty: 1,
      loyalty_required: false,
      loyalty_program: null,
      valid_from: null,
      valid_through: null
    };
    const scoredIceCream = scoreDeal(iceCreamDeal, BASELINES, {}, {
      brandMatters: true,
      includeLoyalty: true,
      includeMultiBuy: true
    });
    expect(scoredIceCream.verdict).toBe("stock_up");
    expect(scoredIceCream.baseline_unit).toBe("fl_oz");

    const towelsDeal: ExtractedDeal = {
      id: "d6",
      raw_title: "Paper Towels 6 ct $6.00",
      canonical_item: "paper_towels",
      display_name: "Paper Towels",
      category: "Frozen & Household",
      brand: null,
      is_store_brand: true,
      price: 6.0,
      regular_price: null,
      package_size: 6,
      package_unit: "ct",
      unit_price: 1.0,
      normalized_unit: "ct",
      min_qty: 1,
      loyalty_required: false,
      loyalty_program: null,
      valid_from: null,
      valid_through: null
    };
    const scoredTowels = scoreDeal(towelsDeal, BASELINES, {}, {
      brandMatters: false,
      includeLoyalty: true,
      includeMultiBuy: true
    });
    expect(scoredTowels.verdict).toBe("good");
    expect(scoredTowels.comparable_unit_price).toBe(1.0);
  });

  it("rescues soda 12-packs parsed as 12 fl_oz and weight-listed hamburger buns", () => {
    const sodaDeal: ExtractedDeal = {
      id: "d7",
      raw_title: "Pepsi 3 for $17.97 — 12 fl oz",
      canonical_item: "soda_12pk",
      display_name: "Pepsi 12-Pack",
      category: "Beverages & Snacks",
      brand: "Pepsi",
      is_store_brand: false,
      price: 5.99,
      regular_price: null,
      package_size: 12,
      package_unit: "fl_oz",
      unit_price: 0.4992,
      normalized_unit: "fl_oz",
      min_qty: 3,
      loyalty_required: false,
      loyalty_program: null,
      valid_from: null,
      valid_through: null
    };
    const scoredSoda = scoreDeal(sodaDeal, BASELINES, {}, {
      brandMatters: true,
      includeLoyalty: true,
      includeMultiBuy: true
    });
    expect(scoredSoda.verdict).toBe("stock_up");
    expect(scoredSoda.comparable_unit_price).toBeCloseTo(0.4992, 3);
    expect(scoredSoda.size_estimated).toBe(true);

    const bunsDeal: ExtractedDeal = {
      id: "d8",
      raw_title: "Hamburger Buns 12 oz $1.29",
      canonical_item: "buns_rolls",
      display_name: "Hamburger Buns",
      category: "Bakery & Pantry",
      brand: null,
      is_store_brand: true,
      price: 1.29,
      regular_price: null,
      package_size: 12,
      package_unit: "oz",
      unit_price: 0.1075,
      normalized_unit: "oz",
      min_qty: 1,
      loyalty_required: false,
      loyalty_program: null,
      valid_from: null,
      valid_through: null
    };
    const scoredBuns = scoreDeal(bunsDeal, BASELINES, {}, {
      brandMatters: false,
      includeLoyalty: true,
      includeMultiBuy: true
    });
    expect(scoredBuns.verdict).toBe("stock_up");
    expect(scoredBuns.comparable_unit_price).toBeCloseTo(1.29 / 8, 3);
  });

  it("falls back to ad regular_price for uncatalogued specialty items instead of No Baseline", () => {
    const specialtyDeal: ExtractedDeal = {
      id: "d9",
      raw_title: "Artisan Floral Bouquet $9.99 (Reg. $14.99)",
      canonical_item: null,
      display_name: "Artisan Floral Bouquet",
      category: "Other",
      brand: null,
      is_store_brand: false,
      price: 9.99,
      regular_price: 14.99,
      package_size: 1,
      package_unit: "ct",
      unit_price: 9.99,
      normalized_unit: "ct",
      min_qty: 1,
      loyalty_required: false,
      loyalty_program: null,
      valid_from: null,
      valid_through: null
    };

    const scored = scoreDeal(specialtyDeal, BASELINES, {}, {
      brandMatters: false,
      includeLoyalty: true,
      includeMultiBuy: true
    });

    expect(scored.compared_against).toBe("ad_regular");
    expect(scored.verdict).toBe("stock_up");
    expect(scored.savings_pct).toBeCloseTo(33.4, 1);
  });

  it("applies loyalty and multi-buy filter flags", () => {
    const noLoyalty = scoreDeal(KRAFT_CHEESE_DEAL, BASELINES, {}, {
      brandMatters: true,
      includeLoyalty: false,
      includeMultiBuy: true
    });
    expect(noLoyalty.filtered_out_reason).toBe("loyalty");

    const noMulti = scoreDeal(KRAFT_CHEESE_DEAL, BASELINES, {}, {
      brandMatters: true,
      includeLoyalty: true,
      includeMultiBuy: false
    });
    expect(noMulti.filtered_out_reason).toBe("multi_buy");
  });
});

describe("matchCanonicalItem and resolveCanonicalItem", () => {
  it("maps grocery titles to starter canonical slugs without confusing similar items", () => {
    expect(matchCanonicalItem("Whole Milk 1 Gallon")?.canonical_item).toBe("milk_whole");
    expect(matchCanonicalItem("Silk Unsweetened Almond Milk 64 fl oz")?.canonical_item).toBe("almond_milk");
    expect(matchCanonicalItem("Planet Oat Oatmilk 52 oz")?.canonical_item).toBe("almond_milk");
    expect(matchCanonicalItem("Jif Creamy Peanut Butter 16 oz")?.canonical_item).toBe("peanut_butter");
    expect(matchCanonicalItem("Land O Lakes Salted Butter 1 lb")?.canonical_item).toBe("butter_salted");
    expect(matchCanonicalItem("Kraft Mac & Cheese 7.25 oz")?.canonical_item).toBe("mac_and_cheese");
    expect(matchCanonicalItem("Campbell's Chunky Soup 18.6 oz")?.canonical_item).toBe("canned_soup");
    expect(matchCanonicalItem("Charmin Ultra Soft Bath Tissue 12 Mega Rolls")?.canonical_item).toBe("toilet_paper");
    expect(matchCanonicalItem("Pillsbury Grands! Biscuits 16.3 oz")?.canonical_item).toBe("refrigerated_dough");
    expect(matchCanonicalItem("Dole Chopped Salad Kit 11 oz")?.canonical_item).toBe("salad_kit");
    expect(matchCanonicalItem("Just Bare Lightly Breaded Chicken Breast Bites 24 oz")?.canonical_item).toBe("chicken_nuggets");
    expect(matchCanonicalItem("Boneless Skinless Chicken Breasts")?.canonical_item).toBe("chicken_breast_boneless");
  });

  it("resolves AI-invented slugs through aliases and title matching", () => {
    expect(resolveCanonicalItem("chicken_breast", "Chicken Breasts")?.canonical_item).toBe("chicken_breast_boneless");
    expect(resolveCanonicalItem("ground_beef", "80% Lean Ground Beef")?.canonical_item).toBe("ground_beef_80_20");
    expect(resolveCanonicalItem("unknown_slug_xyz", "Tide Liquid Laundry Detergent 84 oz")?.canonical_item).toBe("laundry_detergent");
  });

  it("includes expanded everyday grocery staples across all store aisles", () => {
    expect(VALID_CANONICAL_SLUGS.size).toBeGreaterThanOrEqual(125);
    for (const slug of [
      "milk_whole", "almond_milk", "cottage_cheese", "coffee_creamer", "refrigerated_dough",
      "chicken_breast_boneless", "pork_loin", "beef_steak", "sausage_links", "shrimp_frozen",
      "salad_kit", "lettuce_head", "mushrooms", "sweet_potatoes",
      "buns_rolls", "canned_soup", "broth_stock", "pasta_rice_sides", "salad_dressing",
      "crackers", "cookies", "granola_bars", "sports_drinks", "bottled_water", "coffee_pods",
      "frozen_meals", "frozen_fries_tots", "toilet_paper", "dish_soap", "cat_litter", "pet_food_dry"
    ]) {
      expect(VALID_CANONICAL_SLUGS.has(slug), `Missing canonical slug ${slug}`).toBe(true);
    }
  });
});
