import type { StoreChainInfo } from "../types";

interface ChainMatcher extends StoreChainInfo {
  patterns: RegExp[];
  storeBrands: string[];
}

export const CURATED_CHAINS: ChainMatcher[] = [
  {
    id: "hy-vee",
    name: "Hy-Vee",
    adUrl: "https://www.hy-vee.com/deals/ads",
    extractionHint: "html",
    loyaltyProgram: "Hy-Vee PERKS",
    notes: "Structured HTML cards with regular and PERKS loyalty pricing.",
    patterns: [/\bhy-?vee\b/i],
    storeBrands: ["hy-vee", "hyvee", "that's smart", "good grist", "gustare vita", "healthmarket"]
  },
  {
    id: "world-fresh-market",
    name: "World Fresh Market",
    adUrl: "https://www.worldfreshmarketkc.com/weekly-ads",
    extractionHint: "image",
    notes: "Image-based flyer hosted on Wix — extracted via Workers AI vision.",
    patterns: [/\bworld\s+fresh\s+market\b/i],
    storeBrands: ["world fresh"]
  },
  {
    id: "price-chopper-kc",
    name: "Price Chopper",
    adUrl: "https://www.mypricechopper.com/savings/weekly-ad",
    extractionHint: "store_picker",
    loyaltyProgram: "Chopper Shopper",
    notes: "Requires selecting a store first — upload screenshots or paste deals if gated.",
    patterns: [/\bprice\s+chopper\b/i],
    storeBrands: ["best choice", "clearly by best choice", "always save"]
  },
  {
    id: "aldi",
    name: "ALDI",
    adUrl: "https://www.aldi.us/weekly-specials/our-weekly-ads/",
    extractionHint: "bot_blocked",
    notes: "Often bot-protected from datacenter IPs — screenshot upload works best.",
    patterns: [/\baldi\b/i],
    storeBrands: [
      "aldi",
      "friendly farms",
      "simply nature",
      "millville",
      "happy farms",
      "clancy's",
      "clancys",
      "burman's",
      "baker's corner",
      "specially selected",
      "dakota's pride",
      "priano",
      "l'oven fresh",
      "kirkwood",
      "appleton farms",
      "barissimo",
      "mama cozzi",
      "boulder"
    ]
  },
  {
    id: "kroger",
    name: "Kroger",
    adUrl: "https://www.kroger.com/weeklyad",
    extractionHint: "store_picker",
    loyaltyProgram: "Kroger Plus Card",
    patterns: [/\bkroger\b/i, /\bdillons\b/i, /\bking\s+soopers\b/i, /\bralphs\b/i, /\bfred\s+meyer\b/i, /\bfry'?s\b/i, /\bsmith'?s\b/i],
    storeBrands: ["kroger", "simple truth", "private selection", "smart way"]
  },
  {
    id: "walmart",
    name: "Walmart",
    adUrl: "https://www.walmart.com/shop/weekly-ads",
    extractionHint: "bot_blocked",
    patterns: [/\bwalmart\b/i],
    storeBrands: ["great value", "marketside", "bettergoods", "equate", "sam's choice"]
  },
  {
    id: "target",
    name: "Target",
    adUrl: "https://www.target.com/c/target-weekly-ad/-/N-4x524",
    extractionHint: "store_picker",
    loyaltyProgram: "Target Circle",
    patterns: [/\btarget\b/i],
    storeBrands: ["good & gather", "market pantry", "favorite day", "up & up", "dealworthy"]
  },
  {
    id: "sprouts",
    name: "Sprouts Farmers Market",
    adUrl: "https://www.sprouts.com/weekly-ad/",
    extractionHint: "store_picker",
    patterns: [/\bsprouts\b/i],
    storeBrands: ["sprouts", "sprouts organic"]
  },
  {
    id: "whole-foods",
    name: "Whole Foods Market",
    adUrl: "https://www.wholefoodsmarket.com/sales-flyer",
    extractionHint: "store_picker",
    loyaltyProgram: "Amazon Prime",
    patterns: [/\bwhole\s+foods\b/i],
    storeBrands: ["365", "365 by whole foods", "365 everyday value"]
  },
  {
    id: "trader-joes",
    name: "Trader Joe's",
    adUrl: "https://www.traderjoes.com/home/discover/stories/fearless-flyer",
    extractionHint: "html",
    patterns: [/\btrader\s+joe'?s?\b/i],
    storeBrands: ["trader joe's", "trader joes", "trader giotto's", "trader ming's"]
  },
  {
    id: "publix",
    name: "Publix",
    adUrl: "https://www.publix.com/savings/weekly-ad",
    extractionHint: "store_picker",
    loyaltyProgram: "Club Publix",
    patterns: [/\bpublix\b/i],
    storeBrands: ["publix", "greenwise"]
  },
  {
    id: "safeway",
    name: "Safeway / Albertsons",
    adUrl: "https://www.safeway.com/weeklyad",
    extractionHint: "store_picker",
    loyaltyProgram: "for U",
    patterns: [/\bsafeway\b/i, /\balbertsons\b/i, /\bjewel-?osco\b/i, /\bvons\b/i, /\bacme\b/i, /\btom\s+thumb\b/i],
    storeBrands: ["signature select", "signature farms", "o organics", "open nature", "lucerne", "value corner"]
  },
  {
    id: "heb",
    name: "H-E-B",
    adUrl: "https://www.heb.com/weekly-ad",
    extractionHint: "store_picker",
    patterns: [/\bh-?e-?b\b/i],
    storeBrands: ["h-e-b", "hill country fare", "central market", "h-e-b organics"]
  },
  {
    id: "meijer",
    name: "Meijer",
    adUrl: "https://www.meijer.com/shopping/weekly-ad.html",
    extractionHint: "store_picker",
    loyaltyProgram: "mPerks",
    patterns: [/\bmeijer\b/i],
    storeBrands: ["meijer", "frederik's", "true goodness"]
  },
  {
    id: "wegmans",
    name: "Wegmans",
    adUrl: "https://www.wegmans.com/shop/digital-coupons",
    extractionHint: "store_picker",
    loyaltyProgram: "Shoppers Club",
    patterns: [/\bwegmans\b/i],
    storeBrands: ["wegmans", "food you feel good about"]
  },
  {
    id: "costco",
    name: "Costco",
    adUrl: "https://www.costco.com/warehouse-savings.html",
    extractionHint: "bot_blocked",
    loyaltyProgram: "Costco Membership",
    patterns: [/\bcostco\b/i],
    storeBrands: ["kirkland", "kirkland signature"]
  },
  {
    id: "lidl",
    name: "Lidl",
    adUrl: "https://www.lidl.com/flyer",
    extractionHint: "store_picker",
    loyaltyProgram: "myLidl",
    patterns: [/\blidl\b/i],
    storeBrands: ["lidl", "lidl preferred selection", "solevita", "peak harvest"]
  },
  {
    id: "food-lion",
    name: "Food Lion",
    adUrl: "https://www.foodlion.com/weekly-specials/",
    extractionHint: "store_picker",
    loyaltyProgram: "MVP Card",
    patterns: [/\bfood\s+lion\b/i],
    storeBrands: ["food lion", "nature's promise", "taste of inspirations"]
  },
  {
    id: "hen-house",
    name: "Hen House Market",
    adUrl: "https://www.henhouse.com/weekly-ad",
    extractionHint: "store_picker",
    patterns: [/\bhen\s+house\b/i],
    storeBrands: ["best choice", "clearly by best choice"]
  },
  {
    id: "sun-fresh",
    name: "Sun Fresh Market",
    adUrl: "https://www.mysunfresh.com/weekly-ad",
    extractionHint: "store_picker",
    patterns: [/\bsun\s+fresh\b/i],
    storeBrands: ["best choice", "always save"]
  }
];

const ALL_STORE_BRANDS = new Set<string>([
  "store brand",
  "generic",
  "private label",
  "best choice",
  "always save",
  "essential everyday",
  "bowl & basket",
  "member's mark",
  "members mark",
  ...CURATED_CHAINS.flatMap((c) => c.storeBrands)
]);

export function matchGroceryChain(name?: string | null, brand?: string | null): StoreChainInfo | null {
  const combined = `${name ?? ""} ${brand ?? ""}`.trim();
  if (!combined) return null;
  for (const chain of CURATED_CHAINS) {
    if (chain.patterns.some((re) => re.test(combined))) {
      return {
        id: chain.id,
        name: chain.name,
        adUrl: chain.adUrl,
        extractionHint: chain.extractionHint,
        loyaltyProgram: chain.loyaltyProgram,
        notes: chain.notes
      };
    }
  }
  return null;
}

export function matchChainByUrl(urlStr: string): StoreChainInfo | null {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    for (const chain of CURATED_CHAINS) {
      const adHost = new URL(chain.adUrl).hostname.toLowerCase().replace(/^www\./, "");
      if (host === adHost || host.endsWith(`.${adHost}`) || host.replace(/^www\./, "") === adHost) {
        return {
          id: chain.id,
          name: chain.name,
          adUrl: chain.adUrl,
          extractionHint: chain.extractionHint,
          loyaltyProgram: chain.loyaltyProgram,
          notes: chain.notes
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function isKnownStoreBrand(brand?: string | null, storeName?: string | null): boolean {
  if (!brand) return false;
  const normalized = brand.trim().toLowerCase();
  if (!normalized) return false;
  if (ALL_STORE_BRANDS.has(normalized)) return true;
  if (storeName) {
    const storeNorm = storeName.trim().toLowerCase().replace(/\b(market|grocery|supermarket|foods|stores?)\b/g, "").trim();
    if (storeNorm.length >= 3 && (normalized.includes(storeNorm) || storeNorm.includes(normalized))) {
      return true;
    }
  }
  return false;
}

export function buildFallbackAdSearchUrl(storeName: string, city?: string | null, state?: string | null): string {
  const parts = [storeName, city ?? "", state ?? "", "weekly ad"].filter((p) => p.trim().length > 0);
  return `https://duckduckgo.com/?q=${encodeURIComponent(parts.join(" "))}`;
}
