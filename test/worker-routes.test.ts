import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import type { Env } from "../src/types";

afterEach(() => {
  vi.unstubAllGlobals();
});

function createMockEnv(): Env {
  const mockDb = {
    prepare: () => ({
      bind: () => ({
        first: async () => null,
        all: async () => ({ results: [] }),
        run: async () => ({ success: true })
      }),
      first: async () => null,
      all: async () => ({
        results: [
          {
            canonical_item: "cheddar_cheese_block",
            display_name: "Cheddar Cheese (Block/Shred)",
            category: "Dairy & Eggs",
            unit: "oz",
            store_brand_baseline: 0.25,
            name_brand_baseline: 0.4,
            typical_package_size: 8,
            typical_package_unit: "oz",
            source: "seed",
            bls_series_id: "APU0000710212",
            usda_commodity: "Cheese, Natural Cheddar",
            notes: null,
            updated_at: "2026-12-01T00:00:00Z"
          }
        ]
      }),
      run: async () => ({ success: true })
    }),
    batch: async () => []
  } as unknown as D1Database;

  return {
    DB: mockDb
  };
}

const dummyCtx = {
  waitUntil: () => {},
  passThroughOnException: () => {}
} as unknown as ExecutionContext;

describe("Worker API routes", () => {
  it("responds to GET /api/health", async () => {
    const res = await worker.fetch(new Request("https://pricepantry.test/api/health"), createMockEnv(), dummyCtx);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok: boolean; service: string };
    expect(data.ok).toBe(true);
    expect(data.service).toBe("price-pantry");
  });

  it("validates 5-digit ZIP codes on GET /api/stores", async () => {
    const res = await worker.fetch(new Request("https://pricepantry.test/api/stores?zip=abc"), createMockEnv(), dummyCtx);
    expect(res.status).toBe(400);
  });

  it("blocks private/loopback URLs on POST /api/ads/extract-url (SSRF protection)", async () => {
    const req = new Request("https://pricepantry.test/api/ads/extract-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "http://127.0.0.1:8787/secret" })
    });
    const res = await worker.fetch(req, createMockEnv(), dummyCtx);
    expect(res.status).toBe(400);
  });

  it("normalizes pasted weekly ad text via POST /api/ads/extract-text", async () => {
    const req = new Request("https://pricepantry.test/api/ads/extract-text", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        storeName: "Hy-Vee",
        text: "Valid Dec 4 - Dec 10, 2026\nKraft Shredded Cheddar Cheese 8 oz 2/$5 (Reg. $3.99)\nHy-Vee Boneless Chicken Breast $1.99/lb with Hy-Vee PERKS"
      })
    });
    const res = await worker.fetch(req, createMockEnv(), dummyCtx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; valid_through: string; deals: Array<{ canonical_item: string; unit_price: number; loyalty_required: boolean; min_qty: number }> };
    expect(body.status).toBe("ok");
    expect(body.valid_through).toBe("2026-12-10");
    expect(body.deals.length).toBe(2);
    expect(body.deals[0].canonical_item).toBe("cheddar_cheese_block");
    expect(body.deals[0].unit_price).toBe(0.3125);
    expect(body.deals[0].min_qty).toBe(2);
    expect(body.deals[1].loyalty_required).toBe(true);
  });

  it("returns sample weekly ad deals on GET /api/ads/sample", async () => {
    const res = await worker.fetch(new Request("https://pricepantry.test/api/ads/sample"), createMockEnv(), dummyCtx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { deals: unknown[] };
    expect(body.deals.length).toBeGreaterThanOrEqual(10);
  });

  it("returns starter baselines on GET /api/baselines", async () => {
    const res = await worker.fetch(new Request("https://pricepantry.test/api/baselines"), createMockEnv(), dummyCtx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { count: number; items: Array<{ canonical_item: string }> };
    expect(body.count).toBe(1);
    expect(body.items[0].canonical_item).toBe("cheddar_cheese_block");
  });

  it("falls back to Photon OSM when Overpass mirrors return 429/504", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes("zippopotam.us")) {
        return new Response(
          JSON.stringify({
            places: [{ "place name": "New York", "state abbreviation": "NY", latitude: "40.75", longitude: "-73.99" }]
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (urlStr.includes("interpreter")) {
        return new Response("Too Many Requests", { status: 429 });
      }
      if (urlStr.includes("photon.komoot.io")) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-73.988, 40.752] },
                properties: {
                  osm_type: "N",
                  osm_id: 12345,
                  osm_key: "shop",
                  osm_value: "supermarket",
                  name: "Kroger",
                  street: "Main St",
                  city: "New York",
                  state: "NY"
                }
              }
            ]
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    vi.stubGlobal("fetch", mockFetch);

    const res = await worker.fetch(
      new Request("https://pricepantry.test/api/stores?zip=10001&radius=8000"),
      createMockEnv(),
      dummyCtx
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { source: string; stores: Array<{ name: string; weekly_ad_url: string }> };
    expect(body.source).toBe("photon-osm");
    expect(body.stores.length).toBe(1);
    expect(body.stores[0].name).toBe("Kroger");
    expect(body.stores[0].weekly_ad_url).toBe("https://www.kroger.com/weeklyad");
  });

  it("escalates JS-rendered empty SPA pages to Cloudflare Browser Run snapshot markdown", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(`<!doctype html><html><body><div id="root"></div><script src="/app.js"></script></body></html>`, {
          status: 200,
          headers: { "Content-Type": "text/html" }
        });
      })
    );

    const mockBrowser = {
      quickAction: vi.fn(async () => {
        return new Response(
          JSON.stringify({
            success: true,
            result: {
              markdown:
                "---\ntitle: Weekly Deals\n---\nValid Dec 4 - Dec 10, 2026\nKraft Shredded Cheddar Cheese 8 oz — 2/$5 (Reg. $3.99)\nBoneless Skinless Chicken Breast $1.99/lb",
              content: "<html><body><main><div>Kraft Shredded Cheddar Cheese 8 oz 2/$5</div></main></body></html>",
              screenshot: ""
            },
            meta: { status: 200, title: "Weekly Deals", finalUrl: "https://example-grocer.com/deals" }
          }),
          { status: 200, headers: { "Content-Type": "application/json", "X-Browser-Ms-Used": "820" } }
        );
      })
    } as unknown as BrowserRun;

    const env: Env = { ...createMockEnv(), BROWSER: mockBrowser };
    const req = new Request("https://pricepantry.test/api/ads/extract-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://example-grocer.com/deals", storeName: "Example Grocer" })
    });

    const res = await worker.fetch(req, env, dummyCtx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      extraction_mode: string;
      deals: Array<{ canonical_item: string }>;
      debug: { browser_used: boolean; browser_ms_used: number };
    };
    expect(body.status).toBe("ok");
    expect(body.extraction_mode).toBe("browser-rendering");
    expect(body.deals.length).toBeGreaterThanOrEqual(2);
    expect(body.debug.browser_used).toBe(true);
    expect(body.debug.browser_ms_used).toBe(820);
  });

  it("falls back to Browser Run viewport screenshot + Workers AI vision when rendered page has no text prices", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(`<!doctype html><html><body><div id="app"></div></body></html>`, {
          status: 200,
          headers: { "Content-Type": "text/html" }
        });
      })
    );

    const mockBrowser = {
      quickAction: vi.fn(async () => {
        return new Response(
          JSON.stringify({
            success: true,
            result: {
              markdown: "Weekly Circular — View our specials below",
              content: "<html><body><canvas id='flyer'></canvas></body></html>",
              // 4-byte tiny valid base64 payload representing rendered JPEG screenshot
              screenshot: btoa("fake-jpeg-bytes")
            },
            meta: { status: 200, title: "Weekly Circular", finalUrl: "https://example-market.com/flyer" }
          }),
          { status: 200, headers: { "Content-Type": "application/json", "X-Browser-Ms-Used": "950" } }
        );
      })
    } as unknown as BrowserRun;

    const mockAi = {
      run: vi.fn(async () => ({
        response: JSON.stringify({
          store_name: "Example Market",
          valid_from: "2026-12-04",
          valid_through: "2026-12-10",
          deals: [
            {
              raw_title: "Bananas $0.49/lb",
              display_name: "Fresh Bananas",
              canonical_item: "bananas",
              category: "Produce",
              brand: null,
              is_store_brand: true,
              price: 0.49,
              regular_price: null,
              package_size: 1,
              package_unit: "lb",
              min_qty: 1,
              loyalty_required: false,
              loyalty_program: null
            }
          ]
        })
      }))
    } as unknown as Ai;

    const env: Env = { ...createMockEnv(), BROWSER: mockBrowser, AI: mockAi };
    const req = new Request("https://pricepantry.test/api/ads/extract-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://example-market.com/flyer", storeName: "Example Market" })
    });

    const res = await worker.fetch(req, env, dummyCtx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      extraction_mode: string;
      deals: Array<{ canonical_item: string; price: number }>;
    };
    expect(body.status).toBe("ok");
    expect(body.extraction_mode).toBe("browser-rendering-vision");
    expect(body.deals).toHaveLength(1);
    expect(body.deals[0].canonical_item).toBe("bananas");
    expect(body.deals[0].price).toBe(0.49);
  });
});
