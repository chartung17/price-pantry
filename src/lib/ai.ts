import type { Env, ExtractedDeal, ExtractionMode, NormalizedUnit, ReceiptItem } from "../types";
import { isKnownStoreBrand } from "./chains";
import { extractDateRangeFromText } from "./html-extract";
import { matchCanonicalItem } from "./scoring";
import { computeUnitPrice, normalizeRawUnit, parseOfferPrice, parsePackageSize, roundUnitPrice } from "./units";

const DEFAULT_TEXT_MODEL = "@cf/meta/llama-3.1-8b-instruct-fast";
const DEFAULT_VISION_MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";

const CANONICAL_SLUGS_HINT = [
  "milk_whole", "eggs_large", "butter_salted", "cheddar_cheese_block", "mozzarella_shredded",
  "cream_cheese", "greek_yogurt", "sour_cream", "ice_cream", "almond_milk",
  "chicken_breast_boneless", "chicken_thighs", "ground_beef_80_20", "ground_turkey", "bacon",
  "pork_chops", "salmon_fillet", "deli_turkey",
  "bananas", "apples", "oranges", "strawberries", "blueberries", "grapes", "avocados",
  "potatoes_russet", "onions_yellow", "tomatoes_roma", "broccoli_crowns", "baby_spinach",
  "carrots_baby", "bell_peppers",
  "bread_sandwich", "tortillas_flour", "pasta_dry", "mac_and_cheese", "rice_white",
  "oats_rolled", "cereal_breakfast", "flour_all_purpose", "peanut_butter",
  "olive_oil_extra_virgin", "canned_tomatoes", "pasta_sauce", "black_beans_canned",
  "canned_tuna", "ketchup", "mayonnaise", "sugar_granulated",
  "coffee_ground", "orange_juice", "soda_12pk", "sparkling_water", "potato_chips",
  "tortilla_chips", "frozen_pizza", "frozen_vegetables", "paper_towels", "laundry_detergent"
].join(", ");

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
      "canonical_item": "one of [${CANONICAL_SLUGS_HINT}] or null",
      "category": "Dairy & Eggs | Meat & Poultry | Produce | Bakery & Pantry | Beverages & Snacks | Frozen & Household | Other",
      "brand": "Brand name or null",
      "is_store_brand": false,
      "price": 2.99,
      "regular_price": null,
      "package_size": 16,
      "package_unit": "oz | lb | fl_oz | gal | ct | roll",
      "min_qty": 1,
      "loyalty_required": false,
      "loyalty_program": "e.g. Hy-Vee PERKS, Digital Coupon, or null"
    }
  ]
}
Rules:
- For multi-buy offers like "2/$5", set price to per-item price (2.50) and min_qty to 2.
- If a deal mentions PERKS, loyalty card, digital coupon, Club price, or Plus Card, set loyalty_required=true and fill loyalty_program.
- Only include real grocery deals with a numeric price. Skip store hours, disclaimers, and navigation text.`;

const RECEIPT_SYSTEM_PROMPT = `You extract purchased grocery items from a receipt image into strict JSON.
Return ONLY a valid JSON object (no markdown fences):
{
  "store_name": "string or null",
  "purchase_date": "YYYY-MM-DD or null",
  "items": [
    {
      "raw_title": "Receipt line text",
      "display_name": "Clean product name",
      "canonical_item": "one of [${CANONICAL_SLUGS_HINT}] or null",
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

function coerceDeal(raw: Record<string, unknown>, idx: number, storeName: string | null, validFrom: string | null, validThrough: string | null): ExtractedDeal | null {
  const rawTitle = String(raw.raw_title ?? raw.display_name ?? "").trim();
  const displayName = String(raw.display_name ?? rawTitle).trim();
  const price = Number(raw.price);
  if (!displayName || !Number.isFinite(price) || price <= 0 || price > 500) {
    return null;
  }

  const brand = typeof raw.brand === "string" && raw.brand.trim() ? raw.brand.trim() : null;
  const isStoreBrand = Boolean(raw.is_store_brand) || isKnownStoreBrand(brand, storeName);

  // Determine package size & unit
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

  const canonicalFromAi = typeof raw.canonical_item === "string" && raw.canonical_item.trim() ? raw.canonical_item.trim() : null;
  const matched = matchCanonicalItem(`${displayName} ${rawTitle}`);
  const canonicalItem = canonicalFromAi ?? matched?.canonical_item ?? null;
  const category =
    typeof raw.category === "string" && raw.category.trim() && raw.category !== "Other"
      ? raw.category.trim()
      : matched?.category ?? "Other";

  const minQtyRaw = Number(raw.min_qty);
  const minQty = Number.isFinite(minQtyRaw) && minQtyRaw >= 1 ? Math.round(minQtyRaw) : 1;
  const regularPriceRaw = Number(raw.regular_price);
  const regularPrice = Number.isFinite(regularPriceRaw) && regularPriceRaw > price ? roundUnitPrice(regularPriceRaw) : null;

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
 * Fast, zero-dependency local heuristic parser used when Workers AI is unavailable
 * (e.g., offline `wrangler dev` local mode without `--remote`) or returns empty output.
 */
export function heuristicParseDealsFromText(text: string, storeNameHint?: string | null): AiExtractionOutput {
  const dates = extractDateRangeFromText(text);
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 4);

  const deals: ExtractedDeal[] = [];
  const loyaltyRe = /\b(perks|loyalty|digital\s+coupon|club\s+price|plus\s+card|mvp|for\s+u|mperks|with\s+card|member\s+price)\b/i;
  const regPriceRe = /\b(?:reg(?:ular)?\.?|was|orig\.?)\s*\$?\s*(\d+(?:\.\d{2})?)/i;

  for (let i = 0; i < lines.length && deals.length < 60; i++) {
    let line = lines[i];
    let offer = parseOfferPrice(line);

    // If this line has no price, check if the next line is a standalone price (common in HTML card extractions)
    if (!offer && i + 1 < lines.length && lines[i + 1].length <= 36) {
      const nextOffer = parseOfferPrice(lines[i + 1]);
      if (nextOffer) {
        line = `${line} ${lines[i + 1]}`;
        offer = nextOffer;
        i += 1;
      }
    }

    if (!offer) continue;

    // Skip lines that look purely like store promos/disclaimers
    if (/\b(save\s+up\s+to|minimum\s+purchase|gift\s+card|delivery\s+fee|spend\s+\$\d+)\b/i.test(line)) {
      continue;
    }

    const regMatch = line.match(regPriceRe);
    const regularPrice = regMatch ? parseFloat(regMatch[1]) : null;
    const loyaltyMatch = line.match(loyaltyRe);
    const parsedSize = parsePackageSize(line) ?? { size: 1, unit: "ct" as NormalizedUnit };

    // Clean title by stripping price & promo suffixes
    const cleanTitle = line
      .replace(regPriceRe, "")
      .replace(/\b\d+\s*(?:\/|for)\s*\$\s*\d+(?:\.\d{1,2})?/gi, "")
      .replace(/\$\s*\d+(?:\.\d{1,2})?(?:\s*\/\s*(?:lb|ea|oz))?/gi, "")
      .replace(/\b\d{1,2}\s*¢/gi, "")
      .replace(/\b(with\s+)?(hy-?vee\s+perks|digital\s+coupon|loyalty\s+card|club\s+price|perks\s+price|sale)\b/gi, "")
      .replace(/[|•–—-]+/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();

    if (cleanTitle.length < 3) continue;

    // Try extracting a leading brand if present (e.g., "Kraft Mac & Cheese", "Hy-Vee Butter")
    const knownBrands = [
      "Kraft", "Kerrygold", "Chobani", "Fage", "Barilla", "Rao's", "Jif", "Heinz",
      "Philadelphia", "Coca-Cola", "Pepsi", "Lay's", "Tide", "Bounty", "Tillamook",
      "Land O Lakes", "Tropicana", "Simply", "Folgers", "Starbucks", "General Mills",
      "Kellogg's", "Quaker", "Tyson", "Perdue", "Hormel", "Oscar Mayer", "Dole",
      "Driscoll's", "Hy-Vee", "Best Choice", "Great Value", "Friendly Farms",
      "Simply Nature", "Kirkland", "Good & Gather", "Kroger", "Simple Truth", "Signature Select"
    ];
    let brand: string | null = null;
    for (const candidate of knownBrands) {
      const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`\\b${escaped}\\b`, "i").test(cleanTitle)) {
        brand = candidate;
        break;
      }
    }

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
  const trimmed = rawText.trim().slice(0, 14000);
  const detectedDates = extractDateRangeFromText(trimmed);

  if (env.AI) {
    try {
      const model = (env.AI_TEXT_MODEL || DEFAULT_TEXT_MODEL) as keyof AiModels;
      const aiResp = await env.AI.run(model, {
        messages: [
          { role: "system", content: DEAL_EXTRACTION_SYSTEM_PROMPT },
          {
            role: "user",
            content: `Store hint: ${storeNameHint || "Unknown"}\n\nExtract all grocery deals from this weekly ad text:\n\n${trimmed}`
          }
        ],
        max_tokens: 2048,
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
      console.warn("Workers AI text extraction fell back to local heuristic:", err);
    }
  }

  return heuristicParseDealsFromText(trimmed, storeNameHint);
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
      mode: "local-heuristic"
    };
  }

  const model = (env.AI_VISION_MODEL || DEFAULT_VISION_MODEL) as keyof AiModels;
  const dataUri = `data:${mimeType};base64,${uint8ToBase64(imageBytes)}`;

  try {
    const aiResp = await env.AI.run(model, {
      messages: [
        { role: "system", content: DEAL_EXTRACTION_SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `Store hint: ${storeNameHint || "Unknown"}. Read this grocery weekly ad flyer image carefully and extract every visible deal, its price, package size, brand, loyalty requirement, and any ad valid dates into the required JSON.`
            },
            {
              type: "image_url",
              image_url: { url: dataUri }
            }
          ]
        }
      ],
      max_tokens: 2048,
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
  } catch (err) {
    console.warn("Workers AI vision extraction error:", err);
  }

  return {
    store_name: storeNameHint ?? null,
    valid_from: null,
    valid_through: null,
    deals: [],
    mode: "workers-ai-vision"
  };
}

export async function extractReceiptFromImageWithAI(
  env: Env,
  imageBytes: Uint8Array,
  mimeType: string
): Promise<{ store_name: string | null; purchase_date: string | null; items: ReceiptItem[]; mode: ExtractionMode }> {
  if (!env.AI) {
    return { store_name: null, purchase_date: null, items: [], mode: "local-heuristic" };
  }

  const model = (env.AI_VISION_MODEL || DEFAULT_VISION_MODEL) as keyof AiModels;
  const dataUri = `data:${mimeType};base64,${uint8ToBase64(imageBytes)}`;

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
    console.warn("Workers AI receipt extraction error:", err);
  }

  return { store_name: null, purchase_date: null, items: [], mode: "workers-ai-vision" };
}
