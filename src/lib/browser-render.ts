import type { Env } from "../types";

export interface BrowserSnapshotResult {
  ok: boolean;
  markdown: string;
  html: string;
  screenshotBase64: string | null;
  status: number | null;
  title: string;
  finalUrl: string | null;
  browserMsUsed: number | null;
  error?: string;
}

interface SnapshotApiPayload {
  success?: boolean;
  result?: {
    markdown?: string;
    content?: string;
    screenshot?: string;
  };
  meta?: {
    status?: number;
    title?: string;
    finalUrl?: string;
  };
  errors?: Array<{ message?: string; code?: number }>;
}

/**
 * Renders a client-side JavaScript weekly ad page using Cloudflare Browser Run's
 * stateless `quickAction("snapshot", ...)` API (free tier: 10 min/day, 1 req / 10s).
 *
 * Captures rendered Markdown, rendered HTML, AND a JPEG viewport screenshot in a
 * SINGLE headless Chrome page visit so we never pay for multiple browser loads.
 */
export async function renderDynamicPageSnapshot(env: Env, targetUrl: string): Promise<BrowserSnapshotResult> {
  if (!env.BROWSER || typeof env.BROWSER.quickAction !== "function") {
    return {
      ok: false,
      markdown: "",
      html: "",
      screenshotBase64: null,
      status: null,
      title: "",
      finalUrl: null,
      browserMsUsed: null,
      error: "Cloudflare Browser Run binding is not configured."
    };
  }

  try {
    const resp = await env.BROWSER.quickAction("snapshot", {
      url: targetUrl,
      formats: ["markdown", "content", "screenshot"],
      gotoOptions: {
        waitUntil: "networkidle2",
        timeout: 22000
      },
      waitForTimeout: 1500,
      bestAttempt: true,
      viewport: {
        width: 1280,
        height: 1800
      },
      screenshotOptions: {
        type: "jpeg",
        quality: 80,
        fullPage: false
      },
      rejectResourceTypes: ["font", "media"],
      cacheTTL: 3600
    });

    const msHeader = resp.headers.get("x-browser-ms-used");
    const browserMsUsed = msHeader ? Math.round(parseFloat(msHeader)) : null;

    const payload = (await resp.json().catch(() => null)) as SnapshotApiPayload | null;

    if (!resp.ok || !payload?.success) {
      const apiErr = payload?.errors?.map((e) => e.message).filter(Boolean).join("; ");
      let friendly = apiErr || `Browser rendering failed (HTTP ${resp.status})`;
      if (resp.status === 429) {
        const retryAfter = resp.headers.get("retry-after");
        friendly = retryAfter
          ? `Cloudflare Browser Run rate limit hit — please retry in ${retryAfter}s (Free tier allows 1 render every 10s, 10 min/day).`
          : "Cloudflare Browser Run free-tier limit reached (1 render every 10s or 10 min/day). Please wait a few seconds and retry.";
      }
      return {
        ok: false,
        markdown: "",
        html: "",
        screenshotBase64: null,
        status: resp.status,
        title: "",
        finalUrl: null,
        browserMsUsed,
        error: friendly
      };
    }

    return {
      ok: true,
      markdown: payload.result?.markdown ?? "",
      html: payload.result?.content ?? "",
      screenshotBase64: payload.result?.screenshot ?? null,
      status: payload.meta?.status ?? 200,
      title: payload.meta?.title ?? "",
      finalUrl: payload.meta?.finalUrl ?? targetUrl,
      browserMsUsed
    };
  } catch (err) {
    return {
      ok: false,
      markdown: "",
      html: "",
      screenshotBase64: null,
      status: null,
      title: "",
      finalUrl: null,
      browserMsUsed: null,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
