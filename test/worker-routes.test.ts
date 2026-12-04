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
            places: [{ "place name": "Kansas City", "state abbreviation": "MO", latitude: "39.05", longitude: "-94.59" }]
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
                geometry: { coordinates: [-94.585, 39.052] },
                properties: {
                  osm_type: "N",
                  osm_id: 12345,
                  osm_key: "shop",
                  osm_value: "supermarket",
                  name: "Hy-Vee",
                  street: "State Line Rd",
                  city: "Kansas City",
                  state: "MO"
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
      new Request("https://pricepantry.test/api/stores?zip=64111&radius=8000"),
      createMockEnv(),
      dummyCtx
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { source: string; stores: Array<{ name: string; weekly_ad_url: string }> };
    expect(body.source).toBe("photon-osm");
    expect(body.stores.length).toBe(1);
    expect(body.stores[0].name).toBe("Hy-Vee");
    expect(body.stores[0].weekly_ad_url).toBe("https://www.hy-vee.com/deals/ads");
  });
});
