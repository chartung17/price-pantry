import { describe, expect, it } from "vitest";
import { matchCanonicalItem, scoreDeal } from "../src/lib/scoring";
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

describe("matchCanonicalItem", () => {
  it("maps grocery titles to starter canonical slugs without confusing similar items", () => {
    expect(matchCanonicalItem("Whole Milk 1 Gallon")?.canonical_item).toBe("milk_whole");
    expect(matchCanonicalItem("Silk Unsweetened Almond Milk 64 fl oz")?.canonical_item).toBe("almond_milk");
    expect(matchCanonicalItem("Jif Creamy Peanut Butter 16 oz")?.canonical_item).toBe("peanut_butter");
    expect(matchCanonicalItem("Land O Lakes Salted Butter 1 lb")?.canonical_item).toBe("butter_salted");
    expect(matchCanonicalItem("Kraft Mac & Cheese 7.25 oz")?.canonical_item).toBe("mac_and_cheese");
  });
});
