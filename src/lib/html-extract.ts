import type { FallbackReason } from "../types";

export interface HtmlExtractionSummary {
  title: string;
  textContent: string;
  flyerImageUrls: string[];
  jsonLdBlocks: string[];
  detectedDates: { valid_from: string | null; valid_through: string | null };
  botBlocked: boolean;
  storePickerGated: boolean;
  priceMentionsCount: number;
}

const BOT_PATTERNS = [
  /access\s+denied/i,
  /just\s+a\s+moment\.\.\./i,
  /checking\s+your\s+browser/i,
  /enable\s+javascript\s+and\s+cookies\s+to\s+continue/i,
  /cf-browser-verification/i,
  /attention\s+required!\s*\|\s*cloudflare/i,
  /perimeterx/i,
  /px-captcha/i,
  /datadome/i,
  /akamai\s+ghost/i,
  /verify\s+you\s+are\s+(a\s+)?human/i,
  /pardon\s+our\s+interruption/i,
  /incapsula\s+incident/i
];

const STORE_PICKER_PATTERNS = [
  /select\s+(a|your)\s+store/i,
  /choose\s+(a|your)\s+store/i,
  /set\s+my\s+store/i,
  /find\s+a\s+store\s+to\s+view/i,
  /enter\s+your\s+zip\s+code\s+to\s+(see|view)/i,
  /please\s+select\s+a\s+location/i,
  /pick\s+your\s+local\s+store/i
];

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
};

function toIsoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const fullYear = year < 100 ? 2000 + year : year;
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${fullYear}-${mm}-${dd}`;
}

/**
 * Extracts weekly ad date ranges or expiration dates like:
 * - "Valid Dec 4 - Dec 10, 2026"
 * - "December 02–December 08, 2026"
 * - "Prices effective 12/4/26 thru 12/10/26"
 * - "Expires 12/5/2026" (Hy-Vee style)
 */
export function extractDateRangeFromText(
  text: string,
  now = new Date()
): { valid_from: string | null; valid_through: string | null } {
  const defaultYear = now.getUTCFullYear();

  // Pattern 1: "Dec 4 - Dec 10, 2026" or "December 02–December 08, 2026"
  const monthNameRe =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s*(?:-|–|—|to|thru|through)\s*(?:(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+)?(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{2,4}))?/i;
  const m1 = text.match(monthNameRe);
  if (m1) {
    const startMonth = MONTH_MAP[m1[1].toLowerCase()];
    const startDay = parseInt(m1[2], 10);
    const endMonth = m1[3] ? MONTH_MAP[m1[3].toLowerCase()] : startMonth;
    const endDay = parseInt(m1[4], 10);
    const year = m1[5] ? parseInt(m1[5], 10) : defaultYear;
    const endYear = endMonth < startMonth ? year + 1 : year;
    return {
      valid_from: toIsoDate(year, startMonth, startDay),
      valid_through: toIsoDate(endYear, endMonth, endDay)
    };
  }

  // Pattern 2: "12/4/2026 - 12/10/2026" or "11/29/26 - 12/5/26"
  const slashRe =
    /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s*(?:-|–|—|to|thru|through)\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/i;
  const m2 = text.match(slashRe);
  if (m2) {
    const mStart = parseInt(m2[1], 10);
    const dStart = parseInt(m2[2], 10);
    const mEnd = parseInt(m2[4], 10);
    const dEnd = parseInt(m2[5], 10);
    const yEnd = m2[6] ? parseInt(m2[6], 10) : m2[3] ? parseInt(m2[3], 10) : defaultYear;
    const yStart = m2[3] ? parseInt(m2[3], 10) : mEnd < mStart ? yEnd - 1 : yEnd;
    return {
      valid_from: toIsoDate(yStart, mStart, dStart),
      valid_through: toIsoDate(yEnd, mEnd, dEnd)
    };
  }

  // Pattern 3: Single expiration date like "Expires 12/5/2026" or "Good through 12/10/26"
  const singleExpiryRe = /\b(?:expires?|valid\s+thru|valid\s+through|good\s+thru|good\s+through)\s*:?\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/i;
  const m3 = text.match(singleExpiryRe);
  if (m3) {
    const mEnd = parseInt(m3[1], 10);
    const dEnd = parseInt(m3[2], 10);
    const yEnd = m3[3] ? parseInt(m3[3], 10) : defaultYear;
    return {
      valid_from: null,
      valid_through: toIsoDate(yEnd, mEnd, dEnd)
    };
  }

  return { valid_from: null, valid_through: null };
}

/**
 * Rewrites Wix static media URLs that use tiny blurred LQIP transforms
 * (e.g. `.../media/abc~mv2.png/v1/fill/w_49,h_63,blur_2/01.png`) into crisp full-resolution JPEGs
 * suitable for Vision AI OCR while staying well under Cloudflare's 4.5 MB image cap.
 */
export function normalizeFlyerImageUrl(url: string): string {
  const wixMatch = url.match(/^(https?:\/\/static\.wixstatic\.com\/media\/[^/?#]+)(?:\/v1\/.*)?$/i);
  if (wixMatch) {
    const baseMedia = wixMatch[1];
    // Preserve readable resolution up to 1600x2200 as JPEG (fast to fetch & crisp for AI vision)
    return `${baseMedia}/v1/fit/w_1600,h_2200,q_85/flyer.jpg`;
  }
  return url;
}

function resolveImageUrl(src: string | null | undefined, baseUrl: string): string | null {
  if (!src) return null;
  const trimmed = src.trim();
  if (!trimmed || trimmed.startsWith("data:") || trimmed.startsWith("javascript:")) return null;
  try {
    const resolved = new URL(trimmed, baseUrl).toString();
    if (!/^https?:\/\//i.test(resolved)) return null;
    return resolved;
  } catch {
    return null;
  }
}

/**
 * Scores candidate flyer image URLs to prioritize real weekly ad circular scans
 * (e.g., Wix `01.png` / `02.png` flyers, tall poster scans) and reject logos, icons, and decorative stock photos.
 */
function scoreFlyerImageCandidate(
  rawUrl: string,
  alt: string,
  width: number,
  height: number
): number {
  const lower = rawUrl.toLowerCase();
  const altLower = alt.toLowerCase();
  const combined = `${lower} ${altLower}`;

  if (/\.(svg|ico|gif)(\?|$)/i.test(lower)) return -100;
  if (/(logo|icon|favicon|avatar|badge|social|facebook|instagram|twitter|tiktok|youtube|pixel|spacer|arrow|spinner)/i.test(combined)) {
    return -60;
  }
  if (/(white-background|healthy-eating|hero|banner|stock|placeholder|header-bg)/i.test(combined)) {
    return -15;
  }

  const isWix = /static\.wixstatic\.com\/media\//i.test(lower);
  const isWixBlurPlaceholder = isWix && /blur_\d/i.test(lower);

  // Only reject small dimensions if it's NOT a Wix blur placeholder (which we upgrade to full-res!)
  if (!isWixBlurPlaceholder && ((width > 0 && width < 220) || (height > 0 && height < 220))) {
    return -40;
  }

  let score = 5;
  if (isWix) score += 25;
  if (width >= 600 || height >= 600) score += 25;
  // Flyer pages are usually tall/portrait or square posters (not skinny 1600x200 banners)
  if (width > 0 && height > 0 && height >= width * 0.7) score += 20;

  // Common flyer filenames like "01.png", "page-1.jpg", "weekly_ad.png", "flyer"
  if (/(weekly|flyer|circular|special|ad[-_ ]?page|page[-_ ]?\d|sale|produce|meat)/i.test(combined)) {
    score += 35;
  }
  if (/(?:^|\/|\s)0?[1-9]\.(?:png|jpe?g|webp)(?:$|\?|\s)/i.test(combined)) {
    score += 35;
  }
  if (/\.(jpe?g|png|webp)(\?|$)/i.test(lower)) score += 8;

  return score;
}

function parseWixImageInfo(rawAttr: string): { uri: string; width: number; height: number; name: string } | null {
  try {
    const decoded = rawAttr.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    const parsed = JSON.parse(decoded) as {
      imageData?: { uri?: string; width?: number; height?: number; name?: string };
    };
    const img = parsed.imageData;
    if (!img?.uri) return null;
    return {
      uri: img.uri,
      width: Number(img.width) || 0,
      height: Number(img.height) || 0,
      name: String(img.name ?? "")
    };
  } catch {
    return null;
  }
}

/**
 * Extracts readable deal text from Next.js `__NEXT_DATA__` JSON if the page embeds SSR deal objects
 * (common on modern grocery sites like Hy-Vee). Keeps CPU usage minimal with a bounded walk.
 */
function extractDealsTextFromJsonPayload(rawJson: string): string {
  if (rawJson.length > 400_000) return "";
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    const lines: string[] = [];
    let visited = 0;

    const walk = (node: unknown) => {
      if (!node || visited > 2500 || lines.length >= 160) return;
      visited += 1;
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }
      if (typeof node === "object") {
        const obj = node as Record<string, unknown>;
        const title =
          (typeof obj.name === "string" && obj.name) ||
          (typeof obj.title === "string" && obj.title) ||
          (typeof obj.headline === "string" && obj.headline) ||
          (typeof obj.description === "string" && obj.description.length < 140 && obj.description) ||
          "";
        const priceRaw =
          obj.price ?? obj.salePrice ?? obj.currentPrice ?? obj.offerPrice ?? obj.priceText ?? obj.displayPrice;
        if (title && priceRaw !== undefined && priceRaw !== null) {
          const priceStr = typeof priceRaw === "number" ? `$${priceRaw.toFixed(2)}` : String(priceRaw);
          if (/\d/.test(priceStr)) {
            const extra = [
              typeof obj.size === "string" ? obj.size : "",
              typeof obj.unit === "string" ? obj.unit : "",
              typeof obj.disclaimer === "string" ? obj.disclaimer : "",
              typeof obj.loyaltyPrice === "string" || typeof obj.loyaltyPrice === "number"
                ? `Loyalty: ${obj.loyaltyPrice}`
                : ""
            ]
              .filter(Boolean)
              .join(" ");
            lines.push(`${title} — ${priceStr} ${extra}`.trim());
          }
        }
        for (const val of Object.values(obj)) {
          if (val && typeof val === "object") walk(val);
        }
      }
    };

    walk(parsed);
    return lines.join("\n");
  } catch {
    return "";
  }
}

/**
 * Streaming HTML extraction using Cloudflare's native HTMLRewriter (stays well within the 10ms CPU cap).
 *
 * Uses `onDocument({ text })` + a nesting-depth counter on skipped tags (`script`, `style`, `svg`, `nav`,
 * `header`, `footer`) so every visible text node is visited ONCE (no nested-div text duplication!).
 * Also parses `<wow-image data-image-info>`, `wix-warmup-data`, and `__NEXT_DATA__` payloads.
 */
export async function extractFromHtmlResponse(response: Response, pageUrl: string): Promise<HtmlExtractionSummary> {
  const MAX_TEXT_CHARS = 50000;
  const textParts: string[] = [];
  let textLen = 0;
  let title = "";
  const imageCandidates = new Map<string, number>();
  const jsonLdBlocks: string[] = [];
  let embeddedJsonDealsText = "";
  let skipDepth = 0;
  let inTitle = false;
  let captureScriptKind: "none" | "ld+json" | "next_data" | "wix_warmup" = "none";
  let scriptBuffer = "";

  const registerImage = (rawUrl: string, alt: string, width: number, height: number) => {
    const score = scoreFlyerImageCandidate(rawUrl, alt, width, height);
    if (score <= 0) return;
    const normalized = normalizeFlyerImageUrl(rawUrl);
    const prev = imageCandidates.get(normalized) ?? -999;
    if (score > prev) imageCandidates.set(normalized, score);
  };

  const pushText = (chunk: string) => {
    if (textLen >= MAX_TEXT_CHARS) return;
    const cleaned = chunk.replace(/[ \t\r]+/g, " ");
    if (!cleaned.trim()) return;
    textParts.push(cleaned);
    textLen += cleaned.length;
  };

  const pushNewline = () => {
    if (textLen >= MAX_TEXT_CHARS) return;
    if (textParts.length > 0 && textParts[textParts.length - 1] !== "\n") {
      textParts.push("\n");
      textLen += 1;
    }
  };

  const processCapturedScript = (kind: "ld+json" | "next_data" | "wix_warmup", buf: string) => {
    const trimmed = buf.trim();
    if (!trimmed) return;
    if (kind === "ld+json") {
      if (jsonLdBlocks.length < 5) jsonLdBlocks.push(trimmed.slice(0, 8000));
    } else if (kind === "next_data") {
      const extracted = extractDealsTextFromJsonPayload(trimmed);
      if (extracted) embeddedJsonDealsText += `\n${extracted}`;
    } else if (kind === "wix_warmup") {
      // Extract Wix static media URIs from wix-warmup-data JSON
      const matches = trimmed.matchAll(/"uri"\s*:\s*"([a-z0-9_~.-]+\.(?:png|jpe?g|webp))"/gi);
      let count = 0;
      for (const m of matches) {
        if (count++ > 20) break;
        const fullUrl = `https://static.wixstatic.com/media/${m[1]}`;
        registerImage(fullUrl, m[1], 1000, 1400);
      }
    }
  };

  if (typeof HTMLRewriter !== "undefined") {
    const rewriter = new HTMLRewriter()
      .on("head, script, style, noscript, svg, template, nav, header, footer", {
        element(el) {
          skipDepth += 1;
          const tag = el.tagName.toLowerCase();
          if (tag === "script") {
            const typeAttr = (el.getAttribute("type") ?? "").toLowerCase();
            const idAttr = (el.getAttribute("id") ?? "").toLowerCase();
            if (typeAttr.includes("ld+json")) {
              captureScriptKind = "ld+json";
              scriptBuffer = "";
            } else if (idAttr === "__next_data__") {
              captureScriptKind = "next_data";
              scriptBuffer = "";
            } else if (idAttr === "wix-warmup-data" || idAttr === "wix-essential-viewer-model") {
              captureScriptKind = "wix_warmup";
              scriptBuffer = "";
            }
          }
          el.onEndTag(() => {
            if (captureScriptKind !== "none" && tag === "script") {
              processCapturedScript(captureScriptKind, scriptBuffer);
              captureScriptKind = "none";
              scriptBuffer = "";
            }
            skipDepth = Math.max(0, skipDepth - 1);
          });
        },
        text(t) {
          if (captureScriptKind !== "none" && scriptBuffer.length < 350_000) {
            scriptBuffer += t.text;
          }
        }
      })
      .on("title", {
        element(el) {
          inTitle = true;
          skipDepth += 1;
          el.onEndTag(() => {
            inTitle = false;
            skipDepth = Math.max(0, skipDepth - 1);
          });
        },
        text(t) {
          if (inTitle && title.length < 200) {
            title += t.text;
          }
        }
      })
      .on("h1, h2, h3, h4, h5, p, li, div, article, section, tr, td, br", {
        element() {
          if (skipDepth === 0) pushNewline();
        }
      })
      .onDocument({
        text(t) {
          if (skipDepth === 0) {
            pushText(t.text);
          }
        }
      })
      .on("img", {
        element(el) {
          const src =
            el.getAttribute("src") ||
            el.getAttribute("data-src") ||
            el.getAttribute("data-pin-media") ||
            el.getAttribute("srcset")?.split(",")[0]?.trim().split(/\s+/)[0];
          const resolved = resolveImageUrl(src, pageUrl);
          if (!resolved) return;
          const alt = el.getAttribute("alt") ?? "";
          const w = parseInt(el.getAttribute("width") ?? "0", 10) || 0;
          const h = parseInt(el.getAttribute("height") ?? "0", 10) || 0;
          registerImage(resolved, alt, w, h);
        }
      })
      .on("wow-image", {
        element(el) {
          const infoRaw = el.getAttribute("data-image-info");
          if (!infoRaw) return;
          const info = parseWixImageInfo(infoRaw);
          if (!info) return;
          const fullUrl = info.uri.startsWith("http")
            ? info.uri
            : `https://static.wixstatic.com/media/${info.uri}`;
          registerImage(fullUrl, info.name, info.width, info.height);
        }
      })
      .on('meta[property="og:image"]', {
        element(el) {
          const resolved = resolveImageUrl(el.getAttribute("content"), pageUrl);
          if (resolved) registerImage(resolved, "og image", 0, 0);
        }
      });

    await rewriter.transform(response).text();
  } else {
    // Lightweight fallback for Node/Vitest unit tests where Cloudflare's native HTMLRewriter global is unavailable
    const html = (await response.text()).slice(0, 400_000);
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleMatch) title = titleMatch[1].replace(/\s+/g, " ").trim();

    for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
      processCapturedScript("ld+json", m[1]);
    }
    const nextMatch = html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
    if (nextMatch) processCapturedScript("next_data", nextMatch[1]);

    const wixMatch = html.match(/<script[^>]*id=["']wix-warmup-data["'][^>]*>([\s\S]*?)<\/script>/i);
    if (wixMatch) processCapturedScript("wix_warmup", wixMatch[1]);

    for (const m of html.matchAll(/<wow-image\b[^>]*data-image-info=["']([^"']+)["'][^>]*>/gi)) {
      const info = parseWixImageInfo(m[1]);
      if (info) {
        const fullUrl = info.uri.startsWith("http")
          ? info.uri
          : `https://static.wixstatic.com/media/${info.uri}`;
        registerImage(fullUrl, info.name, info.width, info.height);
      }
    }

    for (const m of html.matchAll(/<img\b([^>]+)>/gi)) {
      const attrs = m[1];
      const src =
        attrs.match(/\b(?:src|data-src)=["']([^"']+)["']/i)?.[1] ??
        attrs.match(/\bsrcset=["']([^"'\s,]+)/i)?.[1];
      const alt = attrs.match(/\balt=["']([^"']*)["']/i)?.[1] ?? "";
      const w = parseInt(attrs.match(/\bwidth=["']?(\d+)/i)?.[1] ?? "0", 10) || 0;
      const h = parseInt(attrs.match(/\bheight=["']?(\d+)/i)?.[1] ?? "0", 10) || 0;
      const resolved = resolveImageUrl(src, pageUrl);
      if (resolved) registerImage(resolved, alt, w, h);
    }

    const stripped = html
      .replace(/<(head|script|style|noscript|svg|template|nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/article|\/section)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&nbsp;/g, " ")
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"');
    pushText(stripped);
  }

  const rawBodyText = textParts
    .join(" ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  const textContent = [rawBodyText, embeddedJsonDealsText.trim()]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, MAX_TEXT_CHARS);

  const combinedForChecks = `${title}\n${textContent}`;
  const priceMatches = combinedForChecks.match(/\$\s*\d+(?:\.\d{2})?|\b\d+\s*(?:\/|for)\s*\$\d+/gi) ?? [];
  const priceMentionsCount = priceMatches.length;

  const botBlocked = BOT_PATTERNS.some((re) => re.test(combinedForChecks)) && priceMentionsCount < 3;
  const storePickerGated = STORE_PICKER_PATTERNS.some((re) => re.test(combinedForChecks)) && priceMentionsCount < 3;

  const flyerImageUrls = Array.from(imageCandidates.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([u]) => u);

  return {
    title: title.trim(),
    textContent,
    flyerImageUrls,
    jsonLdBlocks,
    detectedDates: extractDateRangeFromText(combinedForChecks),
    botBlocked,
    storePickerGated,
    priceMentionsCount
  };
}

export function detectHttpBotBlock(status: number, headers: Headers): FallbackReason | null {
  if (status === 403 || status === 429 || status === 503) {
    return "bot_blocked";
  }
  const cfMitigated = headers.get("cf-mitigated");
  if (cfMitigated && cfMitigated.toLowerCase().includes("challenge")) {
    return "bot_blocked";
  }
  return null;
}
