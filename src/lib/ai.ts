import type { Env, ExtractedDeal, ExtractionMode, NormalizedUnit, ReceiptItem } from "../types";
import { isKnownStoreBrand } from "./chains";
import { extractDateRangeFromText } from "./html-extract";
import { matchCanonicalItem, resolveCanonicalItem, VALID_CANONICAL_SLUGS } from "./scoring";
import { computeUnitPrice, normalizeRawUnit, parseOfferPrice, parsePackageSize, roundUnitPrice } from "./units";

const DEFAULT_TEXT_MODEL = "@cf/meta/llama-3.1-8b-instruct-fast";
const DEFAULT_VISION_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";

const CANONICAL_SLUGS_HINT = Array.from(VALID_CANONICAL_SLUGS).join(", ");

const DEAL_EXTRACTION_SYSTEM_PROMPT = `You extract grocery weekly ad deals into strict JSON.
Return ONLY a valid JSON object matching this exact structure (no markdown fences, no commentary):
{
  "store_name": "string or null",
  "valid_from": "YYYY-MM-DD or null",
  "valid_through": "YYYY-MM-DD or null",
  "deals": [
    {
      "raw_title": "Original item text",
      "display_name": "Clean concise product name",
      "canonical_item": "exact slug from [${CANONICAL_SLUGS_HINT}] or null",
      "category": "Dairy & Eggs | Meat & Poultry | Produce | Bakery & Pantry | Beverages & Snacks | Frozen & Household | Other",
      "brand": "Brand name or null",
      "is_store_brand": false,
      "price": 2.99,
      "regular_price": null,
      "package_size": 16,
      "package_unit": "oz | lb | fl_oz | gal | ct | roll",
      "min_qty": 1,
      "loyalty_required": false,
      "loyalty_program": "e.g. Digital Coupon, Club Card, or null"
    }
  ]
}
Rules:
- For canonical_item, ONLY use an exact slug from the list above (or null if none fits). Never invent new slugs.
- For multi-buy offers like "2/$5" or "3 for $17.97", set price to per-item price (2.50 or 5.99) and min_qty to 2 or 3.
- If a deal shows both a regular price and a lower loyalty/member card price (e.g. "$5.48" and "$4.98 w/ member card, 40 oz."), set price to the lower loyalty price (4.98), regular_price to 5.48, loyalty_required=true, and set loyalty_program.
- For meat, seafood, or produce priced per pound (e.g. "$3.99/lb" or "per lb."), set package_size=1 and package_unit="lb".
- For canned/bottled multipacks like "12-pack 12 fl oz cans" or "24-pack bottled water", set package_size to the number of cans/bottles (12 or 24) and package_unit="ct".
- For paper towels and toilet paper, set package_size to the number of rolls and package_unit="roll".
- Only include priced grocery items. Skip clip-only dollar-off coupons ("Save $1.00 when you buy TWO..."), store hours, navigation links, and disclaimers.`;

const RECEIPT_SYSTEM_PROMPT = `You extract purchased grocery items from a receipt image into strict JSON.
Return ONLY a valid JSON object (no markdown fences):
{
  "store_name": "string or null",
  "purchase_date": "YYYY-MM-DD or null",
  "items": [
    {
      "raw_title": "Receipt line text",
      "display_name": "Clean product name",
      "canonical_item": "exact slug from [${CANONICAL_SLUGS_HINT}] or null",
      "brand": "Brand name or null",
      "is_store_brand": false,
      "price": 3.49,
      "package_size": 16,
      "package_unit": "oz | lb | fl_oz | gal | ct | roll"
    }
  ]
}
Exclude tax, subtotal, total, discounts/coupons lines, and payment lines.`;

export interface AiExtractionOutput {
  store_name: string | null;
  valid_from: string | null;
  valid_through: string | null;
  deals: ExtractedDeal[];
  mode: ExtractionMode;
  ai_error?: string;
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Try finding outermost JSON object
  }

  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function coerceDeal(
  raw: Record<string, unknown>,
  idx: number,
  storeName: string | null,
  validFrom: string | null,
  validThrough: string | null
): ExtractedDeal | null {
  const rawTitle = String(raw.raw_title ?? raw.display_name ?? "").trim();
  const displayName = String(raw.display_name ?? rawTitle).trim();
  const price = Number(raw.price);
  if (!displayName || !Number.isFinite(price) || price <= 0 || price > 500) {
    return null;
  }

  const brand = typeof raw.brand === "string" && raw.brand.trim() ? raw.brand.trim() : null;
  const isStoreBrand = Boolean(raw.is_store_brand) || isKnownStoreBrand(brand, storeName);

  let packageSize = Number(raw.package_size);
  let packageUnit: NormalizedUnit | null = null;
  if (typeof raw.package_unit === "string") {
    const u = normalizeRawUnit(raw.package_unit);
    if (u) {
      packageUnit = u.unit;
      if (Number.isFinite(packageSize) && packageSize > 0) {
        packageSize = roundUnitPrice(packageSize * u.multiplier);
      }
    }
  }

  if (!packageUnit || !Number.isFinite(packageSize) || packageSize <= 0) {
    const parsedSize = parsePackageSize(rawTitle) ?? parsePackageSize(displayName);
    if (parsedSize) {
      packageSize = parsedSize.size;
      packageUnit = parsedSize.unit;
    } else {
      packageSize = 1;
      packageUnit = "ct";
    }
  }

  const canonicalFromAi =
    typeof raw.canonical_item === "string" && raw.canonical_item.trim() ? raw.canonical_item.trim() : null;
  const resolved = resolveCanonicalItem(canonicalFromAi, `${displayName} ${rawTitle}`);
  const canonicalItem = resolved?.canonical_item ?? null;
  const category =
    typeof raw.category === "string" && raw.category.trim() && raw.category !== "Other"
      ? raw.category.trim()
      : resolved?.category ?? "Other";

  // Normalize soda/sparkling water 12-packs where AI extracted "12 fl oz" (per can) or "144 fl oz" (total)
  if (
    (canonicalItem === "soda_12pk" || canonicalItem === "sparkling_water") &&
    (packageUnit === "fl_oz" || packageUnit === "oz")
  ) {
    if (packageSize >= 11.5 && packageSize <= 16.9 && price >= 2.5) {
      packageSize = 12;
      packageUnit = "ct";
    } else if (packageSize >= 72 && packageSize <= 360) {
      packageSize = Math.max(6, Math.round(packageSize / 12));
      packageUnit = "ct";
    }
  }

  const minQtyRaw = Number(raw.min_qty);
  const minQty = Number.isFinite(minQtyRaw) && minQtyRaw >= 1 ? Math.round(minQtyRaw) : 1;
  const regularPriceRaw = Number(raw.regular_price);
  const regularPrice =
    Number.isFinite(regularPriceRaw) && regularPriceRaw > price ? roundUnitPrice(regularPriceRaw) : null;

  const loyaltyProgram =
    typeof raw.loyalty_program === "string" && raw.loyalty_program.trim() ? raw.loyalty_program.trim() : null;
  const loyaltyRequired = Boolean(raw.loyalty_required) || Boolean(loyaltyProgram);

  const unitPrice = computeUnitPrice(price, packageSize);

  return {
    id: `deal_${idx}_${Math.random().toString(36).slice(2, 8)}`,
    raw_title: rawTitle || displayName,
    canonical_item: canonicalItem,
    display_name: displayName,
    category,
    brand,
    is_store_brand: isStoreBrand,
    price: roundUnitPrice(price),
    regular_price: regularPrice,
    package_size: roundUnitPrice(packageSize),
    package_unit: packageUnit,
    unit_price: unitPrice,
    normalized_unit: packageUnit,
    min_qty: minQty,
    loyalty_required: loyaltyRequired,
    loyalty_program: loyaltyProgram,
    valid_from: validFrom,
    valid_through: validThrough
  };
}

/**
 * Strips repetitive UI/coupon boilerplate and prioritizes priced deal blocks
 * so Workers AI gets dense, high-signal grocery deals within its prompt budget.
 */
export function compactAdTextForAi(rawText: string, maxChars = 13500): string {
  const noiseLineRe =
    /^(shop items?|log in(?: to clip)?|sign up now!?|show more|see all|view print ads|filter & sort|sort by|relevance|privacy policy|terms of use|cookie|all rights reserved|create your shopping list|get deals in your inbox|choose your news.*)$/i;
  const couponLineRe = /^(?:save\s+\$[\d.]+|\$[\d.]+\s+off)\b/i;

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !noiseLineRe.test(l) && !/ image$/i.test(l));

  // If already compact, keep everything
  const joined = lines.join("\n");
  if (joined.length <= maxChars) return joined;

  // Otherwise keep date headers + windows around priced non-coupon lines
  const priceLineRe = /\$\s*\d+(?:\.\d{2})?|\b\d+\s*(?:\/|for)\s*\$\d+|\b\d{1,2}\s*¢/i;
  const dateLineRe = /\b(valid|expires?|good\s+thru|weekly\s+ad|\d{1,2}\/\d{1,2}\/\d{2,4})\b/i;
  const keepIndices = new Set<number>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (dateLineRe.test(line) && i < 20) {
      keepIndices.add(i);
    }
    if (priceLineRe.test(line) && !couponLineRe.test(line) && !/^when you buy\b/i.test(line)) {
      if (i > 0 && !couponLineRe.test(lines[i - 1])) keepIndices.add(i - 1);
      keepIndices.add(i);
      if (i + 1 < lines.length && !couponLineRe.test(lines[i + 1])) keepIndices.add(i + 1);
      if (i + 2 < lines.length && /^expires?\b/i.test(lines[i + 2])) keepIndices.add(i + 2);
    }
  }

  const focused = Array.from(keepIndices)
    .sort((a, b) => a - b)
    .map((i) => lines[i])
    .join("\n");

  return (focused.length >= 200 ? focused : joined).slice(0, maxChars);
}

const KNOWN_BRANDS = [
  "Kraft", "Kerrygold", "Chobani", "Fage", "Barilla", "Rao's", "Jif", "Heinz",
  "Philadelphia", "Coca-Cola", "Pepsi", "Lay's", "Frito-Lay", "Tide", "Bounty",
  "Tillamook", "Land O Lakes", "Tropicana", "Simply", "Folgers", "Starbucks",
  "General Mills", "Kellogg's", "Quaker", "Tyson", "Perdue", "Hormel", "Oscar Mayer",
  "Dole", "Driscoll's", "Dannon", "Farmland", "Kemps", "Campbell's", "Knorr",
  "Blue Bunny", "Jack's", "Just Bare", "Marie Callender's", "Hy-Vee", "Gustare Vita",
  "Best Choice", "Great Value", "Friendly Farms", "Simply Nature", "Kirkland",
  "Good & Gather", "Kroger", "Simple Truth", "Signature Select"
];

function detectBrand(title: string): string | null {
  for (const candidate of KNOWN_BRANDS) {
    const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\b${escaped}\\b`, "i").test(title)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Fast, zero-dependency local heuristic parser used when Workers AI is unavailable
 * or returns empty output. Handles both single-line pasted ads and multi-line cards
 * like Hy-Vee (`$5.48` / `Hy-Vee Peanut Butter` / `Expires 12/5/2026 $4.98 w/ H PERKS card, 40 oz.`).
 */
export function heuristicParseDealsFromText(text: string, storeNameHint?: string | null): AiExtractionOutput {
  const dates = extractDateRangeFromText(text);
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 2 && !/^(shop items?|log in(?: to clip)?|show more)$/i.test(l) && !/ image$/i.test(l));

  const deals: ExtractedDeal[] = [];
  const loyaltyRe =
    /\b(h\s+perks|hy-?vee\s+perks|perks|loyalty|digital\s+coupon|club\s+price|plus\s+card|mvp|for\s+u|mperks|with\s+card|member\s+price)\b/i;
  const regPriceRe = /\b(?:reg(?:ular)?\.?|was|orig\.?)\s*\$?\s*(\d+(?:\.\d{2})?)/i;
  const standalonePriceRe = /^(?:\$\s*\d+(?:\.\d{2})?(?:\s*(?:\/|per)\s*lb\.?)?|\d+\s*(?:\/|for)\s*\$\s*\d+(?:\.\d{2})?)$/i;
  const couponSkipRe = /\b(save\s+\$|save\s+up\s+to|\$\d+(?:\.\d{2})?\s+off|when\s+you\s+buy|minimum\s+purchase|gift\s+card|delivery\s+fee|spend\s+\$\d+)\b/i;

  for (let i = 0; i < lines.length && deals.length < 60; i++) {
    let line = lines[i];

    // Skip clip-only manufacturer coupons
    if (couponSkipRe.test(line)) continue;

    // Pattern A: Hy-Vee vertical card layout:
    //   Line i:   "$5.48" or "2 for $3.00" or "$1.68 per lb."
    //   Line i+1: "Hy-Vee Peanut Butter"
    //   Line i+2: "Expires 12/5/2026 $4.98 w/ H PERKS card, 40 oz."
    if (standalonePriceRe.test(line) && i + 1 < lines.length && !standalonePriceRe.test(lines[i + 1])) {
      const priceLine = line;
      const titleLine = lines[i + 1];
      let detailLine = "";
      if (i + 2 < lines.length && /^expires?\b/i.test(lines[i + 2])) {
        detailLine = lines[i + 2];
        i += 2;
      } else {
        i += 1;
      }

      if (couponSkipRe.test(titleLine) || titleLine.length < 3 || titleLine.length > 110) continue;

      const baseOffer = parseOfferPrice(priceLine);
      if (!baseOffer) continue;

      // Check if detailLine contains a lower PERKS / loyalty card price
      const loyaltyMatch = detailLine.match(loyaltyRe);
      const detailOffer = loyaltyMatch ? parseOfferPrice(detailLine) : null;

      let finalPrice = baseOffer.effectiveUnitTotalPrice;
      let regularPrice: number | null = null;
      let minQty = baseOffer.minQty;
      if (detailOffer && detailOffer.effectiveUnitTotalPrice < finalPrice) {
        regularPrice = finalPrice;
        finalPrice = detailOffer.effectiveUnitTotalPrice;
      }

      const parsedSize =
        parsePackageSize(`${titleLine} ${priceLine} ${detailLine}`) ?? { size: 1, unit: "ct" as NormalizedUnit };
      const brand = detectBrand(titleLine);
      const matched = matchCanonicalItem(titleLine);

      const deal = coerceDeal(
        {
          raw_title: `${titleLine} — ${priceLine}${detailLine ? ` (${detailLine})` : ""}`,
          display_name: titleLine,
          canonical_item: matched?.canonical_item ?? null,
          category: matched?.category ?? "Other",
          brand,
          is_store_brand: isKnownStoreBrand(brand, storeNameHint),
          price: finalPrice,
          regular_price: regularPrice,
          package_size: parsedSize.size,
          package_unit: parsedSize.unit,
          min_qty: minQty,
          loyalty_required: Boolean(loyaltyMatch),
          loyalty_program: loyaltyMatch ? (storeNameHint?.toLowerCase().includes("hy-vee") ? "Hy-Vee PERKS" : loyaltyMatch[0]) : null
        },
        deals.length,
        storeNameHint ?? null,
        dates.valid_from,
        dates.valid_through
      );
      if (deal) deals.push(deal);
      continue;
    }

    // Pattern B: Inline deal ("Kraft Shredded Cheddar Cheese 8 oz 2/$5 (Reg. $3.99)")
    if (/^expires?\b/i.test(line)) continue;
    let offer = parseOfferPrice(line);
    if (!offer && i + 1 < lines.length && lines[i + 1].length <= 40) {
      const nextLine = lines[i + 1];
      const nextIsVerticalCard =
        standalonePriceRe.test(nextLine) && i + 2 < lines.length && !standalonePriceRe.test(lines[i + 2]) &&
        i + 3 < lines.length && /^expires?\b/i.test(lines[i + 3]);
      if (!nextIsVerticalCard) {
        const nextOffer = parseOfferPrice(nextLine);
        if (nextOffer && !couponSkipRe.test(nextLine)) {
          line = `${line} ${nextLine}`;
          offer = nextOffer;
          i += 1;
        }
      }
    }

    if (!offer) continue;

    const regMatch = line.match(regPriceRe);
    const regularPrice = regMatch ? parseFloat(regMatch[1]) : null;
    const loyaltyMatch = line.match(loyaltyRe);
    const parsedSize = parsePackageSize(line) ?? { size: 1, unit: "ct" as NormalizedUnit };

    const cleanTitle = line
      .replace(regPriceRe, "")
      .replace(/\b\d+\s*(?:\/|for)\s*\$\s*\d+(?:\.\d{1,2})?/gi, "")
      .replace(/\$\s*\d+(?:\.\d{1,2})?(?:\s*(?:\/|per)\s*(?:lb\.?|ea|oz))?/gi, "")
      .replace(/\b\d{1,2}\s*¢/gi, "")
      .replace(/\bexpires?\s+\d{1,2}\/\d{1,2}\/\d{2,4}/gi, "")
      .replace(/\b(with\s+|w\/\s*)?(h\s+perks\s+card|hy-?vee\s+perks|digital\s+coupon|loyalty\s+card|club\s+price|perks\s+price|sale)\b/gi, "")
      .replace(/[|•–—-]+/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();

    if (cleanTitle.length < 3 || cleanTitle.length > 120) continue;

    const brand = detectBrand(cleanTitle);
    const matched = matchCanonicalItem(cleanTitle);
    const deal = coerceDeal(
      {
        raw_title: line,
        display_name: cleanTitle,
        canonical_item: matched?.canonical_item ?? null,
        category: matched?.category ?? "Other",
        brand,
        is_store_brand: isKnownStoreBrand(brand, storeNameHint),
        price: offer.effectiveUnitTotalPrice,
        regular_price: regularPrice,
        package_size: parsedSize.size,
        package_unit: parsedSize.unit,
        min_qty: offer.minQty,
        loyalty_required: Boolean(loyaltyMatch),
        loyalty_program: loyaltyMatch ? loyaltyMatch[0] : null
      },
      deals.length,
      storeNameHint ?? null,
      dates.valid_from,
      dates.valid_through
    );
    if (deal) deals.push(deal);
  }

  return {
    store_name: storeNameHint ?? null,
    valid_from: dates.valid_from,
    valid_through: dates.valid_through,
    deals,
    mode: "local-heuristic"
  };
}

function readAiTextResponse(result: unknown): string {
  if (typeof result === "string") return result;
  if (result && typeof result === "object") {
    const obj = result as Record<string, unknown>;
    if (typeof obj.response === "string") return obj.response;
    if (obj.response && typeof obj.response === "object") return JSON.stringify(obj.response);
    if (typeof obj.description === "string") return obj.description;
    if (Array.isArray(obj.choices) && obj.choices[0] && typeof obj.choices[0] === "object") {
      const msg = (obj.choices[0] as Record<string, unknown>).message as Record<string, unknown> | undefined;
      if (msg && typeof msg.content === "string") return msg.content;
    }
  }
  return "";
}

export async function extractDealsFromTextWithAI(
  env: Env,
  rawText: string,
  storeNameHint?: string | null
): Promise<AiExtractionOutput> {
  const detectedDates = extractDateRangeFromText(rawText);
  const compacted = compactAdTextForAi(rawText, 13500);
  let aiError: string | undefined;

  if (env.AI) {
    try {
      const model = (env.AI_TEXT_MODEL || DEFAULT_TEXT_MODEL) as keyof AiModels;
      const aiResp = await env.AI.run(model, {
        messages: [
          { role: "system", content: DEAL_EXTRACTION_SYSTEM_PROMPT },
          {
            role: "user",
            content: `Store hint: ${storeNameHint || "Unknown"}\n\nExtract all grocery deals from this weekly ad text:\n\n${compacted}`
          }
        ],
        max_tokens: 2400,
        temperature: 0.1
      } as Record<string, unknown>);

      const responseText = readAiTextResponse(aiResp);
      const parsed = extractJsonObject(responseText);
      if (parsed && Array.isArray(parsed.deals)) {
        const storeName = (typeof parsed.store_name === "string" && parsed.store_name.trim()) || storeNameHint || null;
        const validFrom = (typeof parsed.valid_from === "string" && parsed.valid_from.trim()) || detectedDates.valid_from;
        const validThrough =
          (typeof parsed.valid_through === "string" && parsed.valid_through.trim()) || detectedDates.valid_through;

        const deals = parsed.deals
          .map((item, idx) =>
            item && typeof item === "object"
              ? coerceDeal(item as Record<string, unknown>, idx, storeName, validFrom, validThrough)
              : null
          )
          .filter((d): d is ExtractedDeal => d !== null);

        if (deals.length > 0) {
          return {
            store_name: storeName,
            valid_from: validFrom,
            valid_through: validThrough,
            deals,
            mode: "workers-ai-text"
          };
        }
      }
    } catch (err) {
      aiError = err instanceof Error ? err.message : String(err);
      console.warn("Workers AI text extraction fell back to local heuristic:", aiError);
    }
  }

  const fallback = heuristicParseDealsFromText(compacted, storeNameHint);
  return {
    ...fallback,
    valid_from: fallback.valid_from ?? detectedDates.valid_from,
    valid_through: fallback.valid_through ?? detectedDates.valid_through,
    ...(aiError ? { ai_error: aiError } : {})
  };
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function extractDealsFromImageWithAI(
  env: Env,
  imageBytes: Uint8Array,
  mimeType: string,
  storeNameHint?: string | null
): Promise<AiExtractionOutput> {
  if (!env.AI) {
    return {
      store_name: storeNameHint ?? null,
      valid_from: null,
      valid_through: null,
      deals: [],
      mode: "local-heuristic",
      ai_error: "Workers AI binding is not available in offline local mode."
    };
  }

  const model = (env.AI_VISION_MODEL || DEFAULT_VISION_MODEL) as keyof AiModels;
  const normalizedMime = mimeType === "image/jpg" ? "image/jpeg" : mimeType;
  const dataUri = `data:${normalizedMime};base64,${uint8ToBase64(imageBytes)}`;

  try {
    const aiResp = await env.AI.run(model, {
      messages: [
        { role: "system", content: DEAL_EXTRACTION_SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `Store hint: ${storeNameHint || "Unknown"}. Read this grocery weekly ad flyer image carefully and extract every visible deal, its price, package size/unit, brand, loyalty requirement, and any ad valid dates into the required JSON.`
            },
            {
              type: "image_url",
              image_url: { url: dataUri }
            }
          ]
        }
      ],
      max_tokens: 2400,
      temperature: 0.1
    } as Record<string, unknown>);

    const responseText = readAiTextResponse(aiResp);
    const parsed = extractJsonObject(responseText);
    if (parsed && Array.isArray(parsed.deals)) {
      const storeName = (typeof parsed.store_name === "string" && parsed.store_name.trim()) || storeNameHint || null;
      const validFrom = typeof parsed.valid_from === "string" && parsed.valid_from.trim() ? parsed.valid_from.trim() : null;
      const validThrough =
        typeof parsed.valid_through === "string" && parsed.valid_through.trim() ? parsed.valid_through.trim() : null;

      const deals = parsed.deals
        .map((item, idx) =>
          item && typeof item === "object"
            ? coerceDeal(item as Record<string, unknown>, idx, storeName, validFrom, validThrough)
            : null
        )
        .filter((d): d is ExtractedDeal => d !== null);

      return {
        store_name: storeName,
        valid_from: validFrom,
        valid_through: validThrough,
        deals,
        mode: "workers-ai-vision"
      };
    }

    // If the vision model returned prose instead of strict JSON, pass its text through our text normalizer
    if (responseText.trim().length > 20) {
      const normalized = await extractDealsFromTextWithAI(env, responseText, storeNameHint);
      return { ...normalized, mode: "workers-ai-vision" };
    }

    return {
      store_name: storeNameHint ?? null,
      valid_from: null,
      valid_through: null,
      deals: [],
      mode: "workers-ai-vision",
      ai_error: `Vision model (${String(model)}) returned empty or unparseable output.`
    };
  } catch (err) {
    const aiError = err instanceof Error ? err.message : String(err);
    console.warn("Workers AI vision extraction error:", aiError);
    return {
      store_name: storeNameHint ?? null,
      valid_from: null,
      valid_through: null,
      deals: [],
      mode: "workers-ai-vision",
      ai_error: aiError
    };
  }
}

export async function extractReceiptFromImageWithAI(
  env: Env,
  imageBytes: Uint8Array,
  mimeType: string
): Promise<{
  store_name: string | null;
  purchase_date: string | null;
  items: ReceiptItem[];
  mode: ExtractionMode;
  ai_error?: string;
}> {
  if (!env.AI) {
    return { store_name: null, purchase_date: null, items: [], mode: "local-heuristic" };
  }

  const model = (env.AI_VISION_MODEL || DEFAULT_VISION_MODEL) as keyof AiModels;
  const normalizedMime = mimeType === "image/jpg" ? "image/jpeg" : mimeType;
  const dataUri = `data:${normalizedMime};base64,${uint8ToBase64(imageBytes)}`;

  try {
    const aiResp = await env.AI.run(model, {
      messages: [
        { role: "system", content: RECEIPT_SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Extract the grocery items, brands, sizes, and prices from this receipt photo into strict JSON."
            },
            {
              type: "image_url",
              image_url: { url: dataUri }
            }
          ]
        }
      ],
      max_tokens: 1800,
      temperature: 0.1
    } as Record<string, unknown>);

    const responseText = readAiTextResponse(aiResp);
    const parsed = extractJsonObject(responseText);
    if (parsed && Array.isArray(parsed.items)) {
      const storeName = typeof parsed.store_name === "string" ? parsed.store_name.trim() : null;
      const purchaseDate = typeof parsed.purchase_date === "string" ? parsed.purchase_date.trim() : null;
      const items: ReceiptItem[] = [];

      for (let i = 0; i < parsed.items.length; i++) {
        const raw = parsed.items[i];
        if (!raw || typeof raw !== "object") continue;
        const coerced = coerceDeal(raw as Record<string, unknown>, i, storeName, null, null);
        if (!coerced) continue;
        items.push({
          raw_title: coerced.raw_title,
          canonical_item: coerced.canonical_item,
          display_name: coerced.display_name,
          brand: coerced.brand,
          is_store_brand: coerced.is_store_brand,
          price: coerced.price,
          package_size: coerced.package_size,
          package_unit: coerced.package_unit,
          unit_price: coerced.unit_price,
          normalized_unit: coerced.normalized_unit
        });
      }

      return { store_name: storeName, purchase_date: purchaseDate, items, mode: "workers-ai-vision" };
    }
  } catch (err) {
    const aiError = err instanceof Error ? err.message : String(err);
    console.warn("Workers AI receipt extraction error:", aiError);
    return { store_name: null, purchase_date: null, items: [], mode: "workers-ai-vision", ai_error: aiError };
  }

  return { store_name: null, purchase_date: null, items: [], mode: "workers-ai-vision" };
}
