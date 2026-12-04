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
 * Extracts weekly ad date ranges like:
 * - "Valid Dec 4 - Dec 10, 2026"
 * - "Prices effective 12/4/26 thru 12/10/26"
 * - "Good 12/04 - 12/10"
 */
export function extractDateRangeFromText(text: string, now = new Date()): { valid_from: string | null; valid_through: string | null } {
  const defaultYear = now.getUTCFullYear();

  // Pattern 1: "Dec 4 - Dec 10, 2026" or "December 4 thru 10, 2026"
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

  // Pattern 2: "12/4/2026 - 12/10/2026" or "12/4 thru 12/10"
  const slashRe = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s*(?:-|–|—|to|thru|through)\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/i;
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

  return { valid_from: null, valid_through: null };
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
 * Scores candidate <img> URLs to prioritize actual weekly ad flyer images (e.g., Wix static images,
 * large circular scans) and reject tiny icons, logos, tracking pixels, and SVGs.
 */
function scoreFlyerImageCandidate(url: string, alt: string, widthAttr: string | null, heightAttr: string | null): number {
  const lower = url.toLowerCase();
  const altLower = alt.toLowerCase();

  if (/\.(svg|ico)(\?|$)/i.test(lower)) return -100;
  if (/(logo|icon|favicon|avatar|badge|social|facebook|instagram|twitter|pixel|spacer|arrow|spinner)/i.test(lower)) {
    return -50;
  }
  if (/(logo|icon)/i.test(altLower) && !/(flyer|ad|special|deal|weekly)/i.test(altLower)) {
    return -30;
  }

  let score = 0;
  const w = widthAttr ? parseInt(widthAttr, 10) : 0;
  const h = heightAttr ? parseInt(heightAttr, 10) : 0;
  if ((w > 0 && w < 180) || (h > 0 && h < 180)) return -40;
  if (w >= 500 || h >= 500) score += 35;

  if (/static\.wixstatic\.com\/media\//i.test(lower)) score += 30;
  if (/(weekly|flyer|circular|special|ad[-_ ]?page|page[-_ ]?\d|sale|produce|meat)/i.test(lower)) score += 35;
  if (/(weekly|flyer|circular|special|ad|sale|page)/i.test(altLower)) score += 25;
  if (/\.(jpe?g|png|webp)(\?|$)/i.test(lower)) score += 10;
  return score;
}

/**
 * Streaming HTML extraction using Cloudflare's native HTMLRewriter (stays well within the 10ms CPU limit).
 * Includes a tiny zero-dependency fallback path when executed inside Node/Vitest where HTMLRewriter isn't global.
 */
export async function extractFromHtmlResponse(response: Response, pageUrl: string): Promise<HtmlExtractionSummary> {
  const MAX_TEXT_CHARS = 18000;
  const textParts: string[] = [];
  let textLen = 0;
  let title = "";
  const imageCandidates = new Map<string, number>();
  const jsonLdBlocks: string[] = [];
  let currentJsonLd = "";
  let inSkippedTag = false;
  let inTitle = false;
  let inJsonLd = false;

  const pushText = (chunk: string) => {
    if (textLen >= MAX_TEXT_CHARS) return;
    const cleaned = chunk.replace(/\s+/g, " ");
    if (!cleaned.trim()) return;
    textParts.push(cleaned);
    textLen += cleaned.length;
  };

  if (typeof HTMLRewriter !== "undefined") {
    const rewriter = new HTMLRewriter()
      .on("script, style, noscript, svg, template", {
        element(el) {
          const typeAttr = el.getAttribute("type")?.toLowerCase() ?? "";
          if (el.tagName === "script" && typeAttr.includes("ld+json")) {
            inJsonLd = true;
            currentJsonLd = "";
            el.onEndTag(() => {
              if (currentJsonLd.trim() && jsonLdBlocks.length < 5) {
                jsonLdBlocks.push(currentJsonLd.trim().slice(0, 6000));
              }
              inJsonLd = false;
            });
          } else {
            inSkippedTag = true;
            el.onEndTag(() => {
              inSkippedTag = false;
            });
          }
        },
        text(t) {
          if (inJsonLd && currentJsonLd.length < 6000) {
            currentJsonLd += t.text;
          }
        }
      })
      .on("title", {
        element(el) {
          inTitle = true;
          el.onEndTag(() => {
            inTitle = false;
          });
        },
        text(t) {
          if (inTitle && title.length < 200) {
            title += t.text;
          }
        }
      })
      .on("h1, h2, h3, h4, p, li, span, div, td, th, strong, b, a, article, section", {
        element() {
          if (!inSkippedTag && textLen < MAX_TEXT_CHARS) {
            textParts.push("\n");
            textLen += 1;
          }
        },
        text(t) {
          if (!inSkippedTag && !inJsonLd && !inTitle) {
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
          const score = scoreFlyerImageCandidate(resolved, alt, el.getAttribute("width"), el.getAttribute("height"));
          if (score > 0) {
            const prev = imageCandidates.get(resolved) ?? -999;
            if (score > prev) imageCandidates.set(resolved, score);
          }
        }
      })
      .on('meta[property="og:image"]', {
        element(el) {
          const resolved = resolveImageUrl(el.getAttribute("content"), pageUrl);
          if (resolved) {
            const score = scoreFlyerImageCandidate(resolved, "og image", null, null);
            if (score > 0 && !imageCandidates.has(resolved)) {
              imageCandidates.set(resolved, score);
            }
          }
        }
      });

    // Consume transformed stream to execute HTMLRewriter handlers
    await rewriter.transform(response).text();
  } else {
    // Lightweight fallback only for Node/Vitest unit testing where Cloudflare's native HTMLRewriter global is unavailable
    const html = (await response.text()).slice(0, 250000);
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleMatch) title = titleMatch[1].replace(/\s+/g, " ").trim();

    const ldMatches = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
    for (const m of ldMatches) {
      if (jsonLdBlocks.length < 5) jsonLdBlocks.push(m[1].trim().slice(0, 6000));
    }

    const imgMatches = html.matchAll(/<img\b([^>]+)>/gi);
    for (const m of imgMatches) {
      const attrs = m[1];
      const src =
        attrs.match(/\b(?:src|data-src)=["']([^"']+)["']/i)?.[1] ??
        attrs.match(/\bsrcset=["']([^"'\s,]+)/i)?.[1];
      const alt = attrs.match(/\balt=["']([^"']*)["']/i)?.[1] ?? "";
      const w = attrs.match(/\bwidth=["']?(\d+)/i)?.[1] ?? null;
      const h = attrs.match(/\bheight=["']?(\d+)/i)?.[1] ?? null;
      const resolved = resolveImageUrl(src, pageUrl);
      if (!resolved) continue;
      const score = scoreFlyerImageCandidate(resolved, alt, w, h);
      if (score > 0) {
        const prev = imageCandidates.get(resolved) ?? -999;
        if (score > prev) imageCandidates.set(resolved, score);
      }
    }

    const stripped = html
      .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/article|\/section)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&nbsp;/g, " ")
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"');
    pushText(stripped);
  }

  const textContent = textParts
    .join(" ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim()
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
