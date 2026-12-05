import type { NormalizedUnit } from "../types";

export interface ParsedSize {
  size: number;
  unit: NormalizedUnit;
}

export interface ParsedOfferPrice {
  effectiveUnitTotalPrice: number;
  minQty: number;
}

const UNIT_FAMILY: Record<NormalizedUnit, "measure" | "count"> = {
  oz: "measure",
  lb: "measure",
  fl_oz: "measure",
  gal: "measure",
  ct: "count",
  roll: "count"
};

/**
 * Scale factor into base unit of each family:
 * - measure base = 1 US ounce / fluid ounce (1 oz ≈ 1 fl oz for grocery flyer comparability)
 * - count base   = 1 piece / roll
 */
const UNIT_SCALE: Record<NormalizedUnit, number> = {
  oz: 1,
  fl_oz: 1,
  lb: 16,
  gal: 128,
  ct: 1,
  roll: 1
};

/**
 * Converts a quantity from `fromUnit` into `toUnit` when both share a compatible grocery family.
 * Treats `oz`/`fl_oz` (and `lb`/`gal`) as US grocery-equivalent measures since weekly ads
 * routinely omit "fl" on liquids, ice cream, broth, and detergent, and treats `ct`/`roll`
 * as equivalent count units for paper goods.
 * Returns null if units are incompatible (e.g., ct vs oz/lb).
 */
export function convertQuantity(qty: number, fromUnit: NormalizedUnit, toUnit: NormalizedUnit): number | null {
  if (!Number.isFinite(qty) || qty <= 0) return null;
  if (fromUnit === toUnit) return qty;
  if (UNIT_FAMILY[fromUnit] !== UNIT_FAMILY[toUnit]) return null;

  return (qty * UNIT_SCALE[fromUnit]) / UNIT_SCALE[toUnit];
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
  const u = rawUnit.trim().toLowerCase().replace(/\.$/, "").replace(/\s+/g, " ");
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
    case "fl. oz":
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
    case "k-cup":
    case "k-cups":
    case "kcup":
    case "kcups":
    case "pod":
    case "pods":
    case "pac":
    case "pacs":
      return { unit: "ct", multiplier: 1 };
    case "doz":
    case "dozen":
      return { unit: "ct", multiplier: 12 };
    case "roll":
    case "rolls":
    case "double roll":
    case "double rolls":
    case "mega roll":
    case "mega rolls":
    case "triple roll":
    case "triple rolls":
    case "big roll":
    case "big rolls":
    case "super roll":
    case "super rolls":
    case "family roll":
    case "family rolls":
      return { unit: "roll", multiplier: 1 };
    default:
      return null;
  }
}

/**
 * Parses package size from product title or size string.
 * Supports patterns like "16 oz", "2 x 12 oz", "12-16 oz", "12 pk / 12 fl oz",
 * "12/12 oz", "6 mega rolls", "Half Gallon", "1 Gallon", "Dozen", "$1.99/lb".
 */
export function parsePackageSize(text: string): ParsedSize | null {
  if (!text) return null;
  const cleaned = text.replace(/,/g, " ").trim();

  // Multi-pack like "12 pk 12 oz", "12-pack 12 fl oz", "12 x 12 fl oz", or "12/12 oz"
  const multipackMatch = cleaned.match(
    /(\d+(?:\.\d+)?)\s*(?:x|×|\/|-?\s*pk\b|-?\s*pack\b)\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*(fl\.?\s*oz|oz|g|ml|lb|lbs)\b/i
  );
  if (multipackMatch) {
    const count = parseFloat(multipackMatch[1]);
    const eachSize = parseFloat(multipackMatch[2]);
    const rawU = normalizeRawUnit(multipackMatch[3].replace(/\s+/g, " "));
    if (count > 0 && eachSize > 0 && rawU) {
      if (
        /\b(cans?|soda|cola|pepsi|coke|coca-?cola|sparkling|seltzer|la\s*croix|bubly|sprite|dr\.?\s*pepper|mountain\s*dew|mtn\s*dew|7up|water|bottles?|gatorade|powerade)\b/i.test(
          cleaned
        )
      ) {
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

  // Strip dollar prices (e.g. "$2.49", "$5.99") before matching numeric package sizes so
  // "$2.49 lb." or "$5.99 ea." are never misparsed as 2.49 lb or 5.99 ct.
  const withoutPrices = cleaned.replace(/\$\s*\d+(?:\.\d{1,2})?/g, " ");

  // Range like "12-16 oz" or "6-12 mega rolls" -> use average size for fair estimate
  const rangeMatch = withoutPrices.match(
    /(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*(fl\.?\s*oz|fluid\s*oz|oz|ounces?|lbs?|pounds?|kg|g|grams?|ml|liters?|litres?|l|gal(?:lon)?s?|qts?|quarts?|pts?|pints?|ct|count|pk|pack|k-?cups?|pods?|pacs?|(?:(?:mega|double|triple|big|super|family)\s+)?rolls?)\b/i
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

  // Standard "16 oz", "1.5 lb", "52 fl oz", "6 mega rolls", "12 ct", "12-pack"
  const standardMatch = withoutPrices.match(
    /(\d+(?:\.\d+)?)\s*-?\s*(fl\.?\s*oz|fluid\s*oz|oz|ounces?|lbs?|pounds?|kg|g|grams?|ml|liters?|litres?|l|gal(?:lon)?s?|qts?|quarts?|pts?|pints?|ct|count|pk|pack|cans?|bottles?|k-?cups?|pods?|pacs?|(?:(?:mega|double|triple|big|super|family)\s+)?rolls?|ea|each)\b/i
  );
  if (standardMatch) {
    const qty = parseFloat(standardMatch[1]);
    const rawU = normalizeRawUnit(standardMatch[2].replace(/\s+/g, " "));
    if (qty > 0 && rawU) {
      return { size: roundUnitPrice(qty * rawU.multiplier), unit: rawU.unit };
    }
  }

  // Per-lb pricing like "$1.99/lb", "$1.99 lb.", or "per lb"
  if (/\/\s*lb\.?\b|\bper\s+lb\.?\b|\bper\s+pound\b|\$\s*\d+(?:\.\d{1,2})?\s+lb\.?\b/i.test(cleaned)) {
    return { size: 1, unit: "lb" };
  }
  if (/\/\s*ea\.?\b|\beach\b|\$\s*\d+(?:\.\d{1,2})?\s+ea\.?\b/i.test(cleaned)) {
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
