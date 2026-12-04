import type { Env } from "./types";
import { refreshBaselinesJob } from "./lib/baselines-refresh";
import { errorResponse, jsonResponse, optionsResponse } from "./lib/http";
import { handleExtractImage, handleExtractText, handleExtractUrl, handleSampleAd } from "./routes/ads";
import { handleGetBaselines, handleRefreshBaselines } from "./routes/baselines";
import { handleExtractReceipt } from "./routes/receipts";
import { handleStoresRoute } from "./routes/stores";

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === "OPTIONS" && pathname.startsWith("/api/")) {
      return optionsResponse();
    }

    // API routes (lightweight dispatch — stays well under Cloudflare's 10ms free CPU cap)
    if (pathname.startsWith("/api/")) {
      if (pathname === "/api/health" && request.method === "GET") {
        return jsonResponse({
          ok: true,
          service: "price-pantry",
          ai_bound: Boolean(env.AI),
          browser_bound: Boolean(env.BROWSER),
          timestamp: new Date().toISOString()
        });
      }

      if (pathname === "/api/stores" && request.method === "GET") {
        return handleStoresRoute(request, env);
      }

      if (pathname === "/api/baselines" && request.method === "GET") {
        return handleGetBaselines(env);
      }

      if (pathname === "/api/baselines/refresh" && request.method === "POST") {
        return handleRefreshBaselines(env);
      }

      if (pathname === "/api/ads/extract-url" && request.method === "POST") {
        return handleExtractUrl(request, env);
      }

      if (pathname === "/api/ads/extract-text" && request.method === "POST") {
        return handleExtractText(request, env);
      }

      if (pathname === "/api/ads/extract-image" && request.method === "POST") {
        return handleExtractImage(request, env);
      }

      if (pathname === "/api/ads/sample" && request.method === "GET") {
        return handleSampleAd();
      }

      if (pathname === "/api/receipts/extract" && request.method === "POST") {
        return handleExtractReceipt(request, env);
      }

      return errorResponse(`Unknown API route: ${request.method} ${pathname}`, 404);
    }

    // Static assets fallback (Cloudflare Static Assets serves public/* directly before hitting Worker)
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return errorResponse("Not found", 404);
  },

  /**
   * Weekly Cron Trigger ("0 9 * * 3" — every Wednesday at 09:00 UTC)
   * Refreshes national/regional BLS CPI & USDA AMS retail baseline prices in D1.
   */
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      refreshBaselinesJob(env).then((summary) => {
        console.log("Scheduled baseline refresh completed:", JSON.stringify(summary));
      })
    );
  }
} satisfies ExportedHandler<Env>;
