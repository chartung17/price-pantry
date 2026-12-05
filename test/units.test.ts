import { describe, expect, it } from "vitest";
import { computeUnitPrice, convertQuantity, convertUnitPrice, parseOfferPrice, parsePackageSize } from "../src/lib/units";

describe("parsePackageSize", () => {
  it("parses standard weights and volumes", () => {
    expect(parsePackageSize("Kraft Shredded Cheddar 8 oz")).toEqual({ size: 8, unit: "oz" });
    expect(parsePackageSize("Boneless Chicken Breast 2.5 lb")).toEqual({ size: 2.5, unit: "lb" });
    expect(parsePackageSize("Tropicana Orange Juice 52 fl oz")).toEqual({ size: 52, unit: "fl_oz" });
    expect(parsePackageSize("Whole Milk Half Gallon")).toEqual({ size: 64, unit: "fl_oz" });
    expect(parsePackageSize("Whole Milk 1 Gallon")).toEqual({ size: 1, unit: "gal" });
    expect(parsePackageSize("Grade A Large Eggs 1 Dozen")).toEqual({ size: 12, unit: "ct" });
  });

  it("parses metric units into US canonical units", () => {
    const parsed = parsePackageSize("Extra Virgin Olive Oil 500 ml");
    expect(parsed?.unit).toBe("fl_oz");
    expect(parsed?.size).toBeCloseTo(16.907, 2);
  });

  it("parses multi-packs and soda 12-packs appropriately", () => {
    expect(parsePackageSize("Coca-Cola 12 pk 12 fl oz cans")).toEqual({ size: 12, unit: "ct" });
    expect(parsePackageSize("Pepsi 12/12 oz cans")).toEqual({ size: 12, unit: "ct" });
    expect(parsePackageSize("Purified Bottled Water 24 pk 16.9 oz")).toEqual({ size: 24, unit: "ct" });
    expect(parsePackageSize("Organic Broth 2 x 16 oz")).toEqual({ size: 32, unit: "oz" });
    expect(parsePackageSize("Charmin Bath Tissue 12 mega rolls")).toEqual({ size: 12, unit: "roll" });
  });

  it("parses ranges and per-lb pricing", () => {
    expect(parsePackageSize("Selected Cereal 12-16 oz")).toEqual({ size: 14, unit: "oz" });
    expect(parsePackageSize("Boneless Chicken Breast $1.99/lb")).toEqual({ size: 1, unit: "lb" });
    expect(parsePackageSize("Fresh Pork Loin $2.49 lb.")).toEqual({ size: 1, unit: "lb" });
  });
});

describe("parseOfferPrice", () => {
  it("parses single dollar, multi-buy, and cents offers", () => {
    expect(parseOfferPrice("$2.99")).toEqual({ effectiveUnitTotalPrice: 2.99, minQty: 1 });
    expect(parseOfferPrice("2/$5")).toEqual({ effectiveUnitTotalPrice: 2.5, minQty: 2 });
    expect(parseOfferPrice("3 for $10")).toEqual({ effectiveUnitTotalPrice: 3.3333, minQty: 3 });
    expect(parseOfferPrice("99¢")).toEqual({ effectiveUnitTotalPrice: 0.99, minQty: 1 });
    expect(parseOfferPrice("Expires 12/5/2026 $4.98 w/ H PERKS card")).toEqual({
      effectiveUnitTotalPrice: 4.98,
      minQty: 1
    });
  });
});

describe("unit conversion", () => {
  it("converts within weight, volume, and grocery-equivalent oz/fl_oz/ct/roll families", () => {
    expect(convertQuantity(1, "lb", "oz")).toBe(16);
    expect(convertQuantity(16, "oz", "lb")).toBe(1);
    expect(convertQuantity(1, "gal", "fl_oz")).toBe(128);
    expect(convertQuantity(64, "oz", "fl_oz")).toBe(64);
    expect(convertQuantity(64, "oz", "gal")).toBe(0.5);
    expect(convertQuantity(12, "ct", "roll")).toBe(12);
    expect(convertUnitPrice(3.2, "lb", "oz")).toBeCloseTo(0.2, 4);
    expect(convertUnitPrice(0.25, "oz", "lb")).toBeCloseTo(4.0, 4);
    expect(convertUnitPrice(0.0625, "oz", "fl_oz")).toBeCloseTo(0.0625, 4);
    expect(convertUnitPrice(0.05, "oz", "gal")).toBeCloseTo(6.4, 4);
    expect(convertUnitPrice(1.25, "ct", "roll")).toBeCloseTo(1.25, 4);
    expect(computeUnitPrice(2.5, 8)).toBe(0.3125);
  });

  it("returns null for incompatible unit families", () => {
    expect(convertQuantity(12, "ct", "oz")).toBeNull();
    expect(convertUnitPrice(0.25, "ct", "lb")).toBeNull();
  });
});
