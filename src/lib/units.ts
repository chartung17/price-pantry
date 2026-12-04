import type { NormalizedUnit } from "../types";

export interface ParsedSize {
  size: number;
  unit: NormalizedUnit;
}

export interface ParsedOfferPrice {
  effectiveUnitTotalPrice: number;
  minQty: number;
}

const UNIT_FAMILY: Record<NormalizedUnit, "weight" | "volume" | "count" | "roll"> = {
  oz: "weight",
  lb: "weight",
  fl_oz: "volume",
  gal: "volume",
  ct: "count",
  roll: "roll"
};

/**
 * Converts a quantity from `fromUnit` into `toUnit` when both share a physical family.
 * Returns null if units are incompatible (e.g., oz vs ct).
 */
export function convertQuantity(qty: number, fromUnit: NormalizedUnit, toUnit: NormalizedUnit): number | null {
  if (!Number.isFinite(qty) || qty <= 0) return null;
  if (fromUnit === toUnit) return qty;
  if (UNIT_FAMILY[fromUnit] !== UNIT_FAMILY[toUnit]) return null;

  if (fromUnit === "lb" && toUnit === "oz") return qty * 16;
  if (fromUnit === "oz" && toUnit === "lb") return qty / 16;
  if (fromUnit === "gal" && toUnit === "fl_oz") return qty * 128;
  if (fromUnit === "fl_oz" && toUnit === "gal") return qty / 128;
  return null;
}

/**
 * Converts a unit price ($/fromUnit) into ($/toUnit).
 * Example: $3.20/lb -> $0.20/oz.
 */
export function convertUnitPrice(unitPrice: number, fromUnit: NormalizedUnit, toUnit: NormalizedUnit): number | null {
  if (!Number.isFinite(unitPrice) || unitPrice < 0) return null;
  if (fromUnit === toUnit) return unitPrice;
  const oneToInFrom = convertQuantity(1, toUnit, fromUnit);
  if (oneToInFrom === null) return null;
  return roundUnitPrice(unitPrice * oneToInFrom);
}

export function roundUnitPrice(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function normalizeRawUnit(rawUnit: string | null | undefined): { unit: NormalizedUnit; multiplier: number } | null {
  if (!rawUnit) return null;
  const u = rawUnit.trim().toLowerCase().replace(/\.$/, "");
  switch (u) {
    case "oz":
    case "ounce":
    case "ounces":
      return { unit: "oz", multiplier: 1 };
    case "lb":
    case "lbs":
    case "pound":
    case "pounds":
      return { unit: "lb", multiplier: 1 };
    case "g":
    case "gram":
    case "grams":
      return { unit: "oz", multiplier: 0.03527396 };
    case "kg":
    case "kilogram":
    case "kilograms":
      return { unit: "lb", multiplier: 2.2046226 };
    case "fl oz":
    case "fl_oz":
    case "floz":
    case "fluid oz":
    case "fluid ounce":
    case "fluid ounces":
      return { unit: "fl_oz", multiplier: 1 };
    case "pt":
    case "pint":
    case "pints":
      return { unit: "fl_oz", multiplier: 16 };
    case "qt":
    case "quart":
    case "quarts":
      return { unit: "fl_oz", multiplier: 32 };
    case "gal":
    case "gallon":
    case "gallons":
      return { unit: "gal", multiplier: 1 };
    case "ml":
    case "milliliter":
    case "milliliters":
      return { unit: "fl_oz", multiplier: 0.033814 };
    case "l":
    case "liter":
    case "liters":
    case "litre":
    case "litres":
      return { unit: "fl_oz", multiplier: 33.814 };
    case "ct":
    case "count":
    case "ea":
    case "each":
    case "pk":
    case "pack":
    case "cans":
    case "can":
    case "bottles":
    case "bottle":
    case "bars":
    case "cups":
    case "pouches":
      return { unit: "ct", multiplier: 1 };
    case "doz":
    case "dozen":
      return { unit: "ct", multiplier: 12 };
    case "roll":
    case "rolls":
    case "double roll":
    case "double rolls":
      return { unit: "roll", multiplier: 1 };
    default:
      return null;
  }
}

/**
 * Parses package size from product title or size string.
 * Supports patterns like "16 oz", "2 x 12 oz", "12-16 oz" (takes midpoint or lower? uses lower conservative size? actually midpoint or single),
 * "12 pk / 12 fl oz", "Half Gallon", "1 Gallon", "Dozen", "$1.99/lb".
 */
export function parsePackageSize(text: string): ParsedSize | null {
  if (!text) return null;
  const cleaned = text.replace(/,/g, " ").trim();

  // Multi-pack like "12 pk 12 oz" or "12 x 12 fl oz" -> if soda/cans treat as 12 ct, otherwise multiply
  const multipackMatch = cleaned.match(
    /(\d+(?:\.\d+)?)\s*(?:x|×|pk|pack)\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*(fl\.?\s*oz|oz|g|ml|lb|lbs)\b/i
  );
  if (multipackMatch) {
    const count = parseFloat(multipackMatch[1]);
    const eachSize = parseFloat(multipackMatch[2]);
    const rawU = normalizeRawUnit(multipackMatch[3].replace(/\s+/g, " "));
    if (count > 0 && eachSize > 0 && rawU) {
      // For canned beverages like "12 pk 12 fl oz", count is often most intuitive if caller asks for ct,
      // but total volume is accurate for fl_oz. Let's check for explicit cans/soda keyword.
      if (/\b(cans?|soda|cola|pepsi|coke|coca-cola|sparkling|seltzer|la\s*croix|bubly|sprite|dr\s*pepper)\b/i.test(cleaned)) {
        return { size: count, unit: "ct" };
      }
      return {
        size: roundUnitPrice(count * eachSize * rawU.multiplier),
        unit: rawU.unit
      };
    }
  }

  // Half gallon / gallon / dozen phrases
  if (/\bhalf\s*-?\s*gal(?:lon)?\b/i.test(cleaned)) {
    return { size: 64, unit: "fl_oz" };
  }
  if (/\b1\s*gal(?:lon)?\b/i.test(cleaned) || /\bgallon\b/i.test(cleaned)) {
    return { size: 1, unit: "gal" };
  }
  if (/\b(?:1\s*)?dozen\b/i.test(cleaned)) {
    return { size: 12, unit: "ct" };
  }

  // Range like "12-16 oz" -> use average size for fair estimate
  const rangeMatch = cleaned.match(
    /(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*(fl\.?\s*oz|fluid\s*oz|oz|ounces?|lbs?|pounds?|kg|g|grams?|ml|liters?|litres?|l|gal(?:lon)?s?|qts?|quarts?|pts?|pints?|ct|count|pk|pack|rolls?)\b/i
  );
  if (rangeMatch) {
    const low = parseFloat(rangeMatch[1]);
    const high = parseFloat(rangeMatch[2]);
    const rawU = normalizeRawUnit(rangeMatch[3].replace(/\s+/g, " "));
    if (low > 0 && high >= low && rawU) {
      const avg = (low + high) / 2;
      return { size: roundUnitPrice(avg * rawU.multiplier), unit: rawU.unit };
    }
  }

  // Standard "16 oz", "1.5 lb", "52 fl oz", "6 rolls", "12 ct"
  const standardMatch = cleaned.match(
    /(\d+(?:\.\d+)?)\s*-?\s*(fl\.?\s*oz|fluid\s*oz|oz|ounces?|lbs?|pounds?|kg|g|grams?|ml|liters?|litres?|l|gal(?:lon)?s?|qts?|quarts?|pts?|pints?|ct|count|pk|pack|cans?|rolls?|ea|each)\b/i
  );
  if (standardMatch) {
    const qty = parseFloat(standardMatch[1]);
    const rawU = normalizeRawUnit(standardMatch[2].replace(/\s+/g, " "));
    if (qty > 0 && rawU) {
      return { size: roundUnitPrice(qty * rawU.multiplier), unit: rawU.unit };
    }
  }

  // Per-lb pricing like "$1.99/lb" or "per lb"
  if (/\/\s*lb\b|\bper\s+lb\b|\bper\s+pound\b/i.test(cleaned)) {
    return { size: 1, unit: "lb" };
  }
  if (/\/\s*ea\b|\beach\b/i.test(cleaned)) {
    return { size: 1, unit: "ct" };
  }

  return null;
}

/**
 * Parses promotional price strings like:
 * - "$2.99" -> { effectiveUnitTotalPrice: 2.99, minQty: 1 }
 * - "2/$5" or "2 for $5" -> { effectiveUnitTotalPrice: 2.5, minQty: 2 }
 * - "3/$10" -> { effectiveUnitTotalPrice: 3.3333, minQty: 3 }
 * - "99¢" -> { effectiveUnitTotalPrice: 0.99, minQty: 1 }
 */
export function parseOfferPrice(text: string): ParsedOfferPrice | null {
  if (!text) return null;
  const multiMatch = text.match(/\b(\d{1,2})\s*(?:\/|for)\s*\$\s*(\d+(?:\.\d{1,2})?)/i);
  if (multiMatch) {
    const qty = parseInt(multiMatch[1], 10);
    const total = parseFloat(multiMatch[2]);
    if (qty > 0 && total > 0) {
      return {
        effectiveUnitTotalPrice: roundUnitPrice(total / qty),
        minQty: qty
      };
    }
  }

  const dollarMatch = text.match(/\$\s*(\d+(?:\.\d{1,2})?)/);
  if (dollarMatch) {
    const price = parseFloat(dollarMatch[1]);
    if (price > 0) {
      return { effectiveUnitTotalPrice: price, minQty: 1 };
    }
  }

  const centsMatch = text.match(/\b(\d{1,2})\s*(?:¢|cents?\b)/i);
  if (centsMatch) {
    const cents = parseInt(centsMatch[1], 10);
    if (cents > 0) {
      return { effectiveUnitTotalPrice: roundUnitPrice(cents / 100), minQty: 1 };
    }
  }

  return null;
}

export function computeUnitPrice(price: number, size: number): number {
  if (!Number.isFinite(price) || !Number.isFinite(size) || size <= 0) return 0;
  return roundUnitPrice(price / size);
}
