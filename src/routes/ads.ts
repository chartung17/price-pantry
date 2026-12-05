import type { AdExtractionResponse, Env, ExtractedDeal } from "../types";
import { extractDealsFromImageWithAI, extractDealsFromTextWithAI } from "../lib/ai";
import { renderDynamicPageSnapshot } from "../lib/browser-render";
import { matchChainByUrl } from "../lib/chains";
import { detectHttpBotBlock, extractDateRangeFromText, extractFromHtmlResponse } from "../lib/html-extract";
import {
  errorResponse,
  extractDomainLabel,
  isoHoursFromNow,
  jsonResponse,
  sha256Hex,
  validatePublicHttpUrl
} from "../lib/http";

const MAX_IMAGE_BYTES = 4_500_000; // 4.5 MB cap to keep Workers memory & CPU lean

function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, "").trim();
  const binary = atob(clean);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function cacheAdResult(
  env: Env,
  urlHash: string,
  url: string,
  payload: AdExtractionResponse,
  ttlHours: number
): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT OR REPLACE INTO ad_cache
       (url_hash, url, store_name, status, extraction_mode, fallback_reason, payload_json, valid_from, valid_through, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        urlHash,
        url,
        payload.store_name,
        payload.status,
        payload.extraction_mode ?? null,
        payload.fallback_reason ?? null,
        JSON.stringify(payload),
        payload.valid_from ?? null,
        payload.valid_through ?? null,
        isoHoursFromNow(ttlHours)
      )
      .run();
  } catch (err) {
    console.warn("ad_cache write failed:", err);
  }
}

async function fetchImageSafely(imageUrl: string): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  const valid = validatePublicHttpUrl(imageUrl);
  if (!valid.ok) return null;

  const resp = await fetch(valid.url.toString(), {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      // Prefer JPEG/PNG over AVIF so vision models can always decode the image
      Accept: "image/jpeg,image/png,image/webp,*/*"
    },
    redirect: "follow",
    signal: AbortSignal.timeout(10000)
  });

  if (!resp.ok) return null;
  const contentType = resp.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "image/jpeg";
  if (!contentType.startsWith("image/")) return null;

  const contentLength = Number(resp.headers.get("content-length") ?? "0");
  if (contentLength > MAX_IMAGE_BYTES) return null;

  const buf = await resp.arrayBuffer();
  if (buf.byteLength === 0 || buf.byteLength > MAX_IMAGE_BYTES) return null;

  return { bytes: new Uint8Array(buf), mimeType: contentType };
}

export async function handleExtractUrl(request: Request, env: Env): Promise<Response> {
  let body: { url?: string; storeName?: string; forceRefresh?: boolean };
  try {
    body = (await request.json()) as { url?: string; storeName?: string; forceRefresh?: boolean };
  } catch {
    return errorResponse("Invalid JSON request body.", 400);
  }

  const check = validatePublicHttpUrl(body.url ?? "");
  if (!check.ok) {
    return errorResponse(check.error, 400);
  }

  const normalizedUrl = check.url.toString();
  const chainMatch = matchChainByUrl(normalizedUrl);
  const storeNameHint = body.storeName?.trim() || chainMatch?.name || extractDomainLabel(normalizedUrl);
  const urlHash = await sha256Hex(`v3:${normalizedUrl}`);

  // 1. Check D1 ad_cache (only successful extractions are cached)
  if (!body.forceRefresh) {
    try {
      const cached = await env.DB.prepare(
        `SELECT payload_json FROM ad_cache WHERE url_hash = ? AND status = 'ok' AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
      )
        .bind(urlHash)
        .first<{ payload_json: string }>();

      if (cached) {
        const parsed = JSON.parse(cached.payload_json) as AdExtractionResponse;
        if (parsed.deals && parsed.deals.length > 0) {
          return jsonResponse({ ...parsed, cached: true });
        }
      }
    } catch (err) {
      console.warn("ad_cache lookup failed:", err);
    }
  }

  // 2. Tier 1: Fast static fetch (zero Browser Run usage when page is static HTML or a direct image)
  let staticHttpStatus: number | undefined;
  let staticBotBlocked = false;
  let staticStorePicker = false;
  let staticTextChars = 0;
  let staticPriceMentions = 0;
  let staticFlyerImages: string[] = [];
  let staticDates: { valid_from: string | null; valid_through: string | null } = {
    valid_from: null,
    valid_through: null
  };
  let staticFetchError: string | undefined;
  let lastAiError: string | undefined;
  const triedImageUrls = new Set<string>();

  try {
    const pageResp = await fetch(normalizedUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9"
      },
      redirect: "follow",
      signal: AbortSignal.timeout(10000)
    });

    staticHttpStatus = pageResp.status;
    const httpBlock = detectHttpBotBlock(pageResp.status, pageResp.headers);
    const contentType = pageResp.headers.get("content-type")?.toLowerCase() ?? "";

    if (httpBlock) {
      staticBotBlocked = true;
    } else if (contentType.startsWith("image/")) {
      // Direct image URL (user pasted a flyer image link directly)
      const buf = await pageResp.arrayBuffer();
      if (buf.byteLength > MAX_IMAGE_BYTES) {
        return errorResponse("Flyer image exceeds the 4.5 MB limit.", 413);
      }
      const aiOut = await extractDealsFromImageWithAI(
        env,
        new Uint8Array(buf),
        contentType.split(";")[0],
        storeNameHint
      );
      const result: AdExtractionResponse = {
        status: aiOut.deals.length > 0 ? "ok" : "fallback_required",
        source_url: normalizedUrl,
        store_name: aiOut.store_name || storeNameHint,
        extraction_mode: aiOut.mode,
        extracted_image_url: normalizedUrl,
        valid_from: aiOut.valid_from,
        valid_through: aiOut.valid_through,
        deals: aiOut.deals,
        debug: { http_status: pageResp.status, ...(aiOut.ai_error ? { ai_error: aiOut.ai_error } : {}) },
        ...(aiOut.deals.length === 0
          ? {
              fallback_reason: "no_deals_found",
              message: aiOut.ai_error
                ? `Vision AI could not read that image (${aiOut.ai_error}). Try uploading a cropped screenshot or pasting text.`
                : "No deals could be read from that image automatically. Try cropping closer to the price grid or pasting text.",
              suggested_fallback: "screenshot_or_text"
            }
          : {})
      };
      if (result.status === "ok" && result.deals.length > 0) {
        await cacheAdResult(env, urlHash, normalizedUrl, result, 12);
      }
      return jsonResponse(result);
    } else if (pageResp.ok) {
      const summary = await extractFromHtmlResponse(pageResp, normalizedUrl);
      staticTextChars = summary.textContent.length;
      staticPriceMentions = summary.priceMentionsCount;
      staticFlyerImages = summary.flyerImageUrls;
      staticDates = summary.detectedDates;
      staticBotBlocked = summary.botBlocked;
      staticStorePicker = summary.storePickerGated;

      // 2a. Static HTML text extraction
      if (!summary.botBlocked && !summary.storePickerGated && (summary.priceMentionsCount >= 2 || summary.jsonLdBlocks.length > 0)) {
        const combinedInput = [
          summary.title ? `Page Title: ${summary.title}` : "",
          summary.textContent,
          summary.jsonLdBlocks.length > 0 ? `\nStructured JSON-LD:\n${summary.jsonLdBlocks.join("\n")}` : ""
        ]
          .filter(Boolean)
          .join("\n");

        const aiOut = await extractDealsFromTextWithAI(env, combinedInput, storeNameHint);
        if (aiOut.ai_error) lastAiError = aiOut.ai_error;
        if (aiOut.deals.length > 0) {
          const result: AdExtractionResponse = {
            status: "ok",
            source_url: normalizedUrl,
            store_name: aiOut.store_name || storeNameHint,
            extraction_mode: aiOut.mode,
            valid_from: aiOut.valid_from || summary.detectedDates.valid_from,
            valid_through: aiOut.valid_through || summary.detectedDates.valid_through,
            deals: aiOut.deals,
            additional_flyer_images: summary.flyerImageUrls.length > 0 ? summary.flyerImageUrls : undefined,
            debug: {
              http_status: staticHttpStatus,
              text_chars: staticTextChars,
              price_mentions: staticPriceMentions,
              flyer_images_found: staticFlyerImages.length
            }
          };
          await cacheAdResult(env, urlHash, normalizedUrl, result, 12);
          return jsonResponse(result);
        }
      }

      // 2b. Static image-based flyer page (1 image per request)
      if (!summary.botBlocked && !summary.storePickerGated && summary.flyerImageUrls.length > 0) {
        const primaryImageUrl = summary.flyerImageUrls[0];
        triedImageUrls.add(primaryImageUrl);
        const remainingImages = summary.flyerImageUrls.slice(1, 6);
        const fetchedImage = await fetchImageSafely(primaryImageUrl);

        if (fetchedImage) {
          const visionOut = await extractDealsFromImageWithAI(
            env,
            fetchedImage.bytes,
            fetchedImage.mimeType,
            storeNameHint
          );
          if (visionOut.ai_error) lastAiError = visionOut.ai_error;

          if (visionOut.deals.length > 0) {
            const result: AdExtractionResponse = {
              status: "ok",
              source_url: normalizedUrl,
              store_name: visionOut.store_name || storeNameHint,
              extraction_mode: visionOut.mode,
              extracted_image_url: primaryImageUrl,
              valid_from: visionOut.valid_from || summary.detectedDates.valid_from,
              valid_through: visionOut.valid_through || summary.detectedDates.valid_through,
              deals: visionOut.deals,
              additional_flyer_images: remainingImages.length > 0 ? remainingImages : undefined,
              debug: {
                http_status: staticHttpStatus,
                text_chars: staticTextChars,
                price_mentions: staticPriceMentions,
                flyer_images_found: staticFlyerImages.length
              }
            };
            await cacheAdResult(env, urlHash, normalizedUrl, result, 12);
            return jsonResponse(result);
          }
        }
      }
    }
  } catch (err) {
    staticFetchError = err instanceof Error ? err.message : "network error";
  }

  // 3. Tier 2: Cloudflare Browser Run (real headless Chromium via quickAction("snapshot"))
  // Handles client-rendered JS SPAs (React/Next/Wix/Angular) in a single browser visit,
  // returning rendered Markdown, rendered HTML, AND a JPEG screenshot at once.
  let browserUsed = false;
  let browserMsUsed: number | undefined;
  let browserError: string | undefined;
  let finalBotBlocked = staticBotBlocked;
  let finalStorePicker = staticStorePicker;
  let finalPriceMentions = staticPriceMentions;
  let finalTextChars = staticTextChars;
  let allFlyerImages = [...staticFlyerImages];

  if (env.BROWSER) {
    browserUsed = true;
    const rendered = await renderDynamicPageSnapshot(env, normalizedUrl);
    if (typeof rendered.browserMsUsed === "number") browserMsUsed = rendered.browserMsUsed;
    if (!rendered.ok) {
      browserError = rendered.error;
    } else {
      const renderedHtmlSummary = rendered.html
        ? await extractFromHtmlResponse(
            new Response(rendered.html, { headers: { "content-type": "text/html" } }),
            rendered.finalUrl || normalizedUrl
          )
        : null;

      // Strip YAML frontmatter from Browser Run markdown if present
      const cleanMarkdown = rendered.markdown.replace(/^---[\s\S]*?---\s*/, "").trim();
      const combinedRenderedText = [
        rendered.title ? `Page Title: ${rendered.title}` : "",
        cleanMarkdown.length >= (renderedHtmlSummary?.textContent.length ?? 0)
          ? cleanMarkdown
          : renderedHtmlSummary?.textContent || cleanMarkdown
      ]
        .filter(Boolean)
        .join("\n\n");

      const renderedPriceMatches =
        combinedRenderedText.match(/\$\s*\d+(?:\.\d{2})?|\b\d+\s*(?:\/|for)\s*\$\d+/gi) ?? [];
      const renderedPriceCount = Math.max(
        renderedPriceMatches.length,
        renderedHtmlSummary?.priceMentionsCount ?? 0
      );
      const renderedDates = extractDateRangeFromText(combinedRenderedText);
      const mergedDates = {
        valid_from: renderedDates.valid_from || renderedHtmlSummary?.detectedDates.valid_from || staticDates.valid_from,
        valid_through:
          renderedDates.valid_through || renderedHtmlSummary?.detectedDates.valid_through || staticDates.valid_through
      };

      finalTextChars = Math.max(finalTextChars, combinedRenderedText.length);
      finalPriceMentions = Math.max(finalPriceMentions, renderedPriceCount);
      finalBotBlocked =
        (rendered.status === 403 || rendered.status === 429 || rendered.status === 503) ||
        Boolean(renderedHtmlSummary?.botBlocked);
      finalStorePicker = Boolean(renderedHtmlSummary?.storePickerGated) && renderedPriceCount < 3;

      // Merge post-JS flyer image candidates (prioritizing newly rendered images)
      if (renderedHtmlSummary?.flyerImageUrls.length) {
        const mergedSet = new Set<string>([...renderedHtmlSummary.flyerImageUrls, ...allFlyerImages]);
        allFlyerImages = Array.from(mergedSet).slice(0, 8);
      }

      const browserDebug = {
        http_status: rendered.status ?? staticHttpStatus,
        text_chars: finalTextChars,
        price_mentions: finalPriceMentions,
        flyer_images_found: allFlyerImages.length,
        browser_used: true,
        ...(browserMsUsed !== undefined ? { browser_ms_used: browserMsUsed } : {})
      };

      // 3a. Rendered text / Markdown deals
      if (!finalBotBlocked && !finalStorePicker && renderedPriceCount >= 2) {
        const aiOut = await extractDealsFromTextWithAI(env, combinedRenderedText, storeNameHint);
        if (aiOut.ai_error) lastAiError = aiOut.ai_error;
        if (aiOut.deals.length > 0) {
          const result: AdExtractionResponse = {
            status: "ok",
            source_url: normalizedUrl,
            store_name: aiOut.store_name || storeNameHint,
            extraction_mode: "browser-rendering",
            valid_from: aiOut.valid_from || mergedDates.valid_from,
            valid_through: aiOut.valid_through || mergedDates.valid_through,
            deals: aiOut.deals,
            additional_flyer_images: allFlyerImages.length > 0 ? allFlyerImages : undefined,
            debug: browserDebug
          };
          await cacheAdResult(env, urlHash, normalizedUrl, result, 24);
          return jsonResponse(result);
        }
      }

      // 3b. Newly discovered JS-rendered flyer image (e.g. Wix gallery hydrated after JS)
      if (!finalBotBlocked && !finalStorePicker) {
        const untriedImage = allFlyerImages.find((u) => !triedImageUrls.has(u));
        if (untriedImage) {
          triedImageUrls.add(untriedImage);
          const fetchedImage = await fetchImageSafely(untriedImage);
          if (fetchedImage) {
            const visionOut = await extractDealsFromImageWithAI(
              env,
              fetchedImage.bytes,
              fetchedImage.mimeType,
              storeNameHint
            );
            if (visionOut.ai_error) lastAiError = visionOut.ai_error;
            if (visionOut.deals.length > 0) {
              const remaining = allFlyerImages.filter((u) => u !== untriedImage).slice(0, 6);
              const result: AdExtractionResponse = {
                status: "ok",
                source_url: normalizedUrl,
                store_name: visionOut.store_name || storeNameHint,
                extraction_mode: "browser-rendering-vision",
                extracted_image_url: untriedImage,
                valid_from: visionOut.valid_from || mergedDates.valid_from,
                valid_through: visionOut.valid_through || mergedDates.valid_through,
                deals: visionOut.deals,
                additional_flyer_images: remaining.length > 0 ? remaining : undefined,
                debug: browserDebug
              };
              await cacheAdResult(env, urlHash, normalizedUrl, result, 24);
              return jsonResponse(result);
            }
          }
        }
      }

      // 3c. Rendered Chrome viewport screenshot → Workers AI Vision (zero extra browser time!)
      if (!finalBotBlocked && !finalStorePicker && rendered.screenshotBase64 && env.AI) {
        try {
          const screenshotBytes = base64ToUint8Array(rendered.screenshotBase64);
          if (screenshotBytes.byteLength > 0 && screenshotBytes.byteLength <= MAX_IMAGE_BYTES) {
            const visionOut = await extractDealsFromImageWithAI(
              env,
              screenshotBytes,
              "image/jpeg",
              storeNameHint
            );
            if (visionOut.ai_error) lastAiError = visionOut.ai_error;
            if (visionOut.deals.length > 0) {
              const result: AdExtractionResponse = {
                status: "ok",
                source_url: normalizedUrl,
                store_name: visionOut.store_name || storeNameHint,
                extraction_mode: "browser-rendering-vision",
                valid_from: visionOut.valid_from || mergedDates.valid_from,
                valid_through: visionOut.valid_through || mergedDates.valid_through,
                deals: visionOut.deals,
                additional_flyer_images: allFlyerImages.length > 0 ? allFlyerImages : undefined,
                debug: browserDebug
              };
              await cacheAdResult(env, urlHash, normalizedUrl, result, 24);
              return jsonResponse(result);
            }
          }
        } catch (err) {
          lastAiError = err instanceof Error ? err.message : String(err);
        }
      }
    }
  }

  // 4. Tier 3: Graceful fallback with honest diagnostics (never cached in D1)
  let reason: AdExtractionResponse["fallback_reason"] = "js_required";
  let message = `${storeNameHint} did not display readable weekly ad prices even after rendering. Upload flyer screenshots or paste deal text below — it uses the exact same AI normalization pipeline.`;

  if (finalBotBlocked) {
    reason = "bot_blocked";
    message = `${storeNameHint} blocked automated cloud browsers (anti-bot protection). Open the weekly ad in your own browser, take quick screenshots (or copy-paste the deal text), and drop them below.`;
  } else if (finalStorePicker) {
    reason = "store_picker";
    message = `${storeNameHint} requires selecting your local store in the browser before showing prices. Pick your store in a browser tab, then upload screenshots or paste the deal text below.`;
  } else if (browserError) {
    reason = "fetch_failed";
    message = `Headless browser rendering for ${storeNameHint} failed (${browserError}). You can retry in a moment, or upload flyer screenshots / paste deal text below.`;
  } else if (staticFetchError && !browserUsed) {
    reason = "fetch_failed";
    message = `Could not reach ${extractDomainLabel(normalizedUrl)} directly (${staticFetchError}). Upload flyer screenshots or paste ad text instead.`;
  } else if (allFlyerImages.length > 0) {
    reason = "no_deals_found";
    message = lastAiError
      ? `Found ${allFlyerImages.length} image(s) on ${storeNameHint}, but Workers AI vision failed (${lastAiError}). Try scanning another detected image below or uploading screenshots directly.`
      : `Found ${allFlyerImages.length} image(s) on ${storeNameHint}, but couldn't read deals automatically from the first image. Try scanning another detected image below or uploading screenshots directly.`;
  }

  const fallback: AdExtractionResponse = {
    status: "fallback_required",
    source_url: normalizedUrl,
    store_name: storeNameHint,
    fallback_reason: reason,
    message,
    suggested_fallback: "screenshot_or_text",
    additional_flyer_images: allFlyerImages.length > 0 ? allFlyerImages : undefined,
    deals: [],
    debug: {
      ...(staticHttpStatus !== undefined ? { http_status: staticHttpStatus } : {}),
      text_chars: finalTextChars,
      price_mentions: finalPriceMentions,
      flyer_images_found: allFlyerImages.length,
      browser_used: browserUsed,
      ...(browserMsUsed !== undefined ? { browser_ms_used: browserMsUsed } : {}),
      ...(browserError ? { browser_error: browserError } : {}),
      ...(lastAiError ? { ai_error: lastAiError } : {})
    }
  };
  return jsonResponse(fallback);
}

export async function handleExtractText(request: Request, env: Env): Promise<Response> {
  let body: { text?: string; storeName?: string };
  try {
    body = (await request.json()) as { text?: string; storeName?: string };
  } catch {
    return errorResponse("Invalid JSON request body.", 400);
  }

  const text = (body.text ?? "").trim();
  if (text.length < 6) {
    return errorResponse("Please paste at least one deal line (item name and price).", 400);
  }

  const storeName = body.storeName?.trim() || "Pasted Weekly Ad";
  const aiOut = await extractDealsFromTextWithAI(env, text, storeName);

  const response: AdExtractionResponse = {
    status: aiOut.deals.length > 0 ? "ok" : "fallback_required",
    store_name: aiOut.store_name || storeName,
    extraction_mode: aiOut.mode,
    valid_from: aiOut.valid_from,
    valid_through: aiOut.valid_through,
    deals: aiOut.deals,
    ...(aiOut.deals.length === 0
      ? {
          fallback_reason: "no_deals_found",
          message: "Could not find priced grocery deals in that text. Include item names and prices like 'Kraft Cheddar 8 oz $2.49'."
        }
      : {})
  };
  return jsonResponse(response);
}

export async function handleExtractImage(request: Request, env: Env): Promise<Response> {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  let imageBytes: Uint8Array | null = null;
  let mimeType = "image/jpeg";
  let storeName = "Uploaded Weekly Ad";
  let sourceImageUrl: string | undefined;

  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      const nameField = form.get("storeName");
      if (typeof nameField === "string" && nameField.trim()) {
        storeName = nameField.trim();
      }
      if (!file || typeof file === "string") {
        return errorResponse("Missing 'file' field in multipart upload.", 400);
      }
      if (file.size > MAX_IMAGE_BYTES) {
        return errorResponse("Image must be 4.5 MB or smaller. Try a JPEG/WebP screenshot.", 413);
      }
      mimeType = file.type || "image/jpeg";
      imageBytes = new Uint8Array(await file.arrayBuffer());
    } else {
      const body = (await request.json()) as {
        imageBase64?: string;
        mimeType?: string;
        storeName?: string;
        imageUrl?: string;
      };
      if (body.storeName?.trim()) storeName = body.storeName.trim();

      if (body.imageUrl) {
        sourceImageUrl = body.imageUrl;
        const fetched = await fetchImageSafely(body.imageUrl);
        if (!fetched) {
          return errorResponse("Could not download that flyer image URL (blocked or too large).", 422);
        }
        imageBytes = fetched.bytes;
        mimeType = fetched.mimeType;
      } else if (body.imageBase64) {
        imageBytes = base64ToUint8Array(body.imageBase64);
        if (imageBytes.byteLength > MAX_IMAGE_BYTES) {
          return errorResponse("Image exceeds the 4.5 MB limit.", 413);
        }
        mimeType = body.mimeType || "image/jpeg";
      } else {
        return errorResponse("Provide an uploaded image file, imageBase64, or imageUrl.", 400);
      }
    }
  } catch {
    return errorResponse("Could not read uploaded image payload.", 400);
  }

  if (!imageBytes || imageBytes.byteLength === 0) {
    return errorResponse("Uploaded image is empty.", 400);
  }

  const aiOut = await extractDealsFromImageWithAI(env, imageBytes, mimeType, storeName);
  const response: AdExtractionResponse = {
    status: aiOut.deals.length > 0 ? "ok" : "fallback_required",
    store_name: aiOut.store_name || storeName,
    extraction_mode: aiOut.mode,
    extracted_image_url: sourceImageUrl,
    valid_from: aiOut.valid_from,
    valid_through: aiOut.valid_through,
    deals: aiOut.deals,
    ...(aiOut.ai_error ? { debug: { ai_error: aiOut.ai_error } } : {}),
    ...(aiOut.deals.length === 0
      ? {
          fallback_reason: "no_deals_found",
          message: aiOut.ai_error
            ? `Vision AI error: ${aiOut.ai_error}`
            : env.AI
              ? "Workers AI could not detect readable deals in that image. Try cropping to a single section of the flyer or pasting the text."
              : "Vision extraction requires Cloudflare Workers AI (run `npm run dev:remote` or deploy to Cloudflare). You can paste ad text or load the sample ad in offline local mode."
        }
      : {})
  };
  return jsonResponse(response);
}

/**
 * Realistic sample weekly ad showcasing loyalty deals, Kraft vs. Store Brand,
 * multi-buy deals, stock-up produce, and "fake sales" that lose to everyday store brand.
 */
export function handleSampleAd(): Response {
  const today = new Date();
  const validFrom = today.toISOString().slice(0, 10);
  const validThrough = new Date(today.getTime() + 6 * 24 * 3600 * 1000).toISOString().slice(0, 10);

  const deals: ExtractedDeal[] = [
    {
      id: "sample_1",
      raw_title: "Kraft Natural Shredded Cheddar Cheese 8 oz — 2/$5 (Reg. $3.99)",
      canonical_item: "cheddar_cheese_block",
      display_name: "Kraft Shredded Cheddar Cheese",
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
      loyalty_required: false,
      loyalty_program: null,
      valid_from: validFrom,
      valid_through: validThrough
    },
    {
      id: "sample_2",
      raw_title: "Store Brand Boneless Skinless Chicken Breasts — $1.99/lb with Market Rewards",
      canonical_item: "chicken_breast_boneless",
      display_name: "Store Brand Boneless Skinless Chicken Breast",
      category: "Meat & Poultry",
      brand: "Store Brand",
      is_store_brand: true,
      price: 1.99,
      regular_price: 3.79,
      package_size: 1,
      package_unit: "lb",
      unit_price: 1.99,
      normalized_unit: "lb",
      min_qty: 1,
      loyalty_required: true,
      loyalty_program: "Market Rewards",
      valid_from: validFrom,
      valid_through: validThrough
    },
    {
      id: "sample_3",
      raw_title: "Kerrygold Pure Irish Salted Butter 8 oz — $2.99 (Reg. $4.49)",
      canonical_item: "butter_salted",
      display_name: "Kerrygold Pure Irish Salted Butter",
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
      valid_from: validFrom,
      valid_through: validThrough
    },
    {
      id: "sample_4",
      raw_title: "Fresh Strawberries 16 oz Clamshell — $1.88 with Market Rewards",
      canonical_item: "strawberries",
      display_name: "Fresh Strawberries (1 lb)",
      category: "Produce",
      brand: "Driscoll's",
      is_store_brand: false,
      price: 1.88,
      regular_price: 3.99,
      package_size: 16,
      package_unit: "oz",
      unit_price: 0.1175,
      normalized_unit: "oz",
      min_qty: 1,
      loyalty_required: true,
      loyalty_program: "Market Rewards",
      valid_from: validFrom,
      valid_through: validThrough
    },
    {
      id: "sample_5",
      raw_title: "Barilla Classic Pasta 16 oz — $1.25 (Reg. $1.99)",
      canonical_item: "pasta_dry",
      display_name: "Barilla Dry Pasta (Spaghetti / Penne)",
      category: "Bakery & Pantry",
      brand: "Barilla",
      is_store_brand: false,
      price: 1.25,
      regular_price: 1.99,
      package_size: 16,
      package_unit: "oz",
      unit_price: 0.0781,
      normalized_unit: "oz",
      min_qty: 1,
      loyalty_required: false,
      loyalty_program: null,
      valid_from: validFrom,
      valid_through: validThrough
    },
    {
      id: "sample_6",
      raw_title: "Lay's Potato Chips 8 oz — 2/$7 (Reg. $4.79)",
      canonical_item: "potato_chips",
      display_name: "Lay's Classic Potato Chips",
      category: "Beverages & Snacks",
      brand: "Lay's",
      is_store_brand: false,
      price: 3.5,
      regular_price: 4.79,
      package_size: 8,
      package_unit: "oz",
      unit_price: 0.4375,
      normalized_unit: "oz",
      min_qty: 2,
      loyalty_required: false,
      loyalty_program: null,
      valid_from: validFrom,
      valid_through: validThrough
    },
    {
      id: "sample_7",
      raw_title: "Chobani Greek Yogurt 32 oz Tub — $4.99 with Market Rewards (Reg. $6.49)",
      canonical_item: "greek_yogurt",
      display_name: "Chobani Greek Yogurt Tub",
      category: "Dairy & Eggs",
      brand: "Chobani",
      is_store_brand: false,
      price: 4.99,
      regular_price: 6.49,
      package_size: 32,
      package_unit: "oz",
      unit_price: 0.1559,
      normalized_unit: "oz",
      min_qty: 1,
      loyalty_required: true,
      loyalty_program: "Market Rewards",
      valid_from: validFrom,
      valid_through: validThrough
    },
    {
      id: "sample_8",
      raw_title: "Hass Avocados — 5/$4 (80¢ each)",
      canonical_item: "avocados",
      display_name: "Hass Avocados",
      category: "Produce",
      brand: null,
      is_store_brand: true,
      price: 0.8,
      regular_price: 1.29,
      package_size: 1,
      package_unit: "ct",
      unit_price: 0.8,
      normalized_unit: "ct",
      min_qty: 5,
      loyalty_required: false,
      loyalty_program: null,
      valid_from: validFrom,
      valid_through: validThrough
    },
    {
      id: "sample_9",
      raw_title: "Store Brand Grade A Large Eggs 12 ct — $2.49",
      canonical_item: "eggs_large",
      display_name: "Store Brand Large Eggs (Dozen)",
      category: "Dairy & Eggs",
      brand: "Store Brand",
      is_store_brand: true,
      price: 2.49,
      regular_price: 3.49,
      package_size: 12,
      package_unit: "ct",
      unit_price: 0.2075,
      normalized_unit: "ct",
      min_qty: 1,
      loyalty_required: false,
      loyalty_program: null,
      valid_from: validFrom,
      valid_through: validThrough
    },
    {
      id: "sample_10",
      raw_title: "Rao's Homemade Marinara Sauce 24 oz — $6.99 (Reg. $8.99)",
      canonical_item: "pasta_sauce",
      display_name: "Rao's Homemade Marinara Sauce",
      category: "Bakery & Pantry",
      brand: "Rao's",
      is_store_brand: false,
      price: 6.99,
      regular_price: 8.99,
      package_size: 24,
      package_unit: "oz",
      unit_price: 0.2913,
      normalized_unit: "oz",
      min_qty: 1,
      loyalty_required: false,
      loyalty_program: null,
      valid_from: validFrom,
      valid_through: validThrough
    },
    {
      id: "sample_11",
      raw_title: "Coca-Cola 12-Pack 12 fl oz Cans — 3/$15 with Market Rewards",
      canonical_item: "soda_12pk",
      display_name: "Coca-Cola 12-Pack Cans",
      category: "Beverages & Snacks",
      brand: "Coca-Cola",
      is_store_brand: false,
      price: 5.0,
      regular_price: 8.99,
      package_size: 12,
      package_unit: "ct",
      unit_price: 0.4167,
      normalized_unit: "ct",
      min_qty: 3,
      loyalty_required: true,
      loyalty_program: "Market Rewards",
      valid_from: validFrom,
      valid_through: validThrough
    },
    {
      id: "sample_12",
      raw_title: "Kraft Original Mac & Cheese 7.25 oz — 99¢",
      canonical_item: "mac_and_cheese",
      display_name: "Kraft Original Mac & Cheese",
      category: "Bakery & Pantry",
      brand: "Kraft",
      is_store_brand: false,
      price: 0.99,
      regular_price: 1.49,
      package_size: 7.25,
      package_unit: "oz",
      unit_price: 0.1366,
      normalized_unit: "oz",
      min_qty: 1,
      loyalty_required: false,
      loyalty_program: null,
      valid_from: validFrom,
      valid_through: validThrough
    }
  ];

  const payload: AdExtractionResponse = {
    status: "ok",
    store_name: "Sample Neighborhood Market",
    extraction_mode: "sample",
    valid_from: validFrom,
    valid_through: validThrough,
    deals
  };
  return jsonResponse(payload);
}
