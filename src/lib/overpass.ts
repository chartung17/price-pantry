import type { Env, NearbyStore } from "../types";
import { buildFallbackAdSearchUrl, matchGroceryChain } from "./chains";
import { isoDaysFromNow } from "./http";

export interface ZipCoords {
  zip: string;
  city: string;
  state: string;
  lat: number;
  lon: number;
}

/**
 * Active free public Overpass API instances (OSM Wiki, no API key required).
 * Ordered from highest reliability / Cloudflare-friendly to most rate-limited.
 * Note: overpass.kumi.systems migrated to overpass.private.coffee.
 */
const OVERPASS_ENDPOINTS = [
  "https://overpass.private.coffee/api/interpreter",
  "https://ovp.dresel.systems/api-na/interpreter",
  "https://maps.vk.com/osm/tools/overpass/api/interpreter",
  "https://overpass-api.de/api/interpreter"
];

const USER_AGENT = "PricePantry/0.2 (+https://github.com/chartung17/price-pantry)";

export function haversineMiles(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 3958.8;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export async function resolveZipCode(env: Env, zip: string): Promise<ZipCoords | null> {
  const cleanZip = zip.trim();
  if (!/^\d{5}$/.test(cleanZip)) return null;

  // 1. Check D1 zip_cache
  try {
    const cached = await env.DB.prepare(
      `SELECT zip, city, state, lat, lon FROM zip_cache WHERE zip = ? AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
    )
      .bind(cleanZip)
      .first<ZipCoords>();
    if (cached) return cached;
  } catch (err) {
    console.warn("zip_cache lookup failed:", err);
  }

  // 2. Query Zippopotam.us (free, no key)
  const resp = await fetch(`https://api.zippopotam.us/us/${cleanZip}`, {
    headers: { "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(6000)
  });
  if (!resp.ok) return null;

  const data = (await resp.json()) as {
    places?: Array<{
      "place name": string;
      "state abbreviation": string;
      latitude: string;
      longitude: string;
    }>;
  };
  const place = data.places?.[0];
  if (!place) return null;

  const coords: ZipCoords = {
    zip: cleanZip,
    city: place["place name"],
    state: place["state abbreviation"],
    lat: parseFloat(place.latitude),
    lon: parseFloat(place.longitude)
  };

  if (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lon)) return null;

  // Cache for 90 days (ZIP centroids rarely move)
  try {
    await env.DB.prepare(
      `INSERT OR REPLACE INTO zip_cache (zip, city, state, lat, lon, expires_at) VALUES (?, ?, ?, ?, ?, ?)`
    )
      .bind(coords.zip, coords.city, coords.state, coords.lat, coords.lon, isoDaysFromNow(90))
      .run();
  } catch (err) {
    console.warn("zip_cache insert failed:", err);
  }

  return coords;
}

interface OverpassElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_type?: string;
    osm_id?: number;
    osm_key?: string;
    osm_value?: string;
    name?: string;
    housenumber?: string;
    street?: string;
    city?: string;
    state?: string;
  };
}

function formatOsmAddress(tags: Record<string, string>): string | null {
  const num = tags["addr:housenumber"];
  const street = tags["addr:street"];
  if (num && street) return `${num} ${street}`;
  if (street) return street;
  return tags["addr:full"] ?? null;
}

function buildStoreFromRecord(
  id: string,
  name: string,
  brand: string | null,
  address: string | null,
  city: string | null,
  state: string | null,
  lat: number,
  lon: number,
  origin: ZipCoords,
  osmShop: string
): NearbyStore {
  const chain = matchGroceryChain(name, brand);
  return {
    id,
    name,
    brand,
    address,
    city: city || origin.city,
    lat,
    lon,
    distance_miles: haversineMiles(origin.lat, origin.lon, lat, lon),
    chain_id: chain?.id ?? null,
    weekly_ad_url: chain?.adUrl ?? null,
    extraction_hint: chain?.extractionHint ?? "unknown",
    loyalty_program: chain?.loyaltyProgram ?? null,
    fallback_search_url: buildFallbackAdSearchUrl(name, city || origin.city, state || origin.state),
    osm_shop: osmShop
  };
}

function dedupeAndSortStores(stores: NearbyStore[], maxMiles: number): NearbyStore[] {
  const seen = new Set<string>();
  const out: NearbyStore[] = [];
  for (const s of stores) {
    if (s.distance_miles > maxMiles) continue;
    const dedupeKey = `${s.name.toLowerCase()}:${s.lat.toFixed(3)}:${s.lon.toFixed(3)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push(s);
  }
  out.sort((a, b) => a.distance_miles - b.distance_miles);
  return out.slice(0, 40);
}

async function queryOverpassMirrors(
  coords: ZipCoords,
  radiusMeters: number
): Promise<{ elements: OverpassElement[]; endpoint: string } | null> {
  const query = `[out:json][timeout:12];
(
  node["shop"~"^(supermarket|grocery)$"](around:${radiusMeters},${coords.lat},${coords.lon});
  way["shop"~"^(supermarket|grocery)$"](around:${radiusMeters},${coords.lat},${coords.lon});
);
out center tags;`;

  const failures: string[] = [];

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
          "User-Agent": USER_AGENT
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(8000)
      });

      if (!resp.ok) {
        failures.push(`${new URL(endpoint).hostname}:${resp.status}`);
        continue;
      }

      const contentType = resp.headers.get("content-type")?.toLowerCase() ?? "";
      const rawText = await resp.text();
      if (!contentType.includes("json") && !rawText.trim().startsWith("{")) {
        failures.push(`${new URL(endpoint).hostname}:non-json`);
        continue;
      }

      const json = JSON.parse(rawText) as { elements?: OverpassElement[] };
      if (!Array.isArray(json.elements)) {
        failures.push(`${new URL(endpoint).hostname}:invalid-payload`);
        continue;
      }

      return { elements: json.elements, endpoint: new URL(endpoint).hostname };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "error";
      failures.push(`${new URL(endpoint).hostname}:${msg}`);
    }
  }

  console.warn("All Overpass mirrors failed:", failures.join(", "));
  return null;
}

/**
 * Non-Overpass free OpenStreetMap POI fallback using Komoot Photon (no API key).
 * Runs only if all Overpass mirrors are unreachable or rate-limited.
 */
async function queryPhotonFallback(coords: ZipCoords, radiusMeters: number): Promise<NearbyStore[]> {
  const maxMiles = Math.max(2, (radiusMeters / 1609.34) * 1.15);
  const queries = ["supermarket", "grocery"];
  const collected: NearbyStore[] = [];

  for (const q of queries) {
    try {
      const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lat=${coords.lat}&lon=${coords.lon}&limit=25&osm_tag=shop:supermarket&osm_tag=shop:grocery`;
      const resp = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(7000)
      });
      if (!resp.ok) continue;
      const json = (await resp.json()) as { features?: PhotonFeature[] };
      for (const f of json.features ?? []) {
        const coordsPair = f.geometry?.coordinates;
        const props = f.properties;
        if (!coordsPair || coordsPair.length < 2 || !props?.name) continue;
        const [lon, lat] = coordsPair;
        const addr =
          props.housenumber && props.street
            ? `${props.housenumber} ${props.street}`
            : props.street ?? null;
        collected.push(
          buildStoreFromRecord(
            `photon_${props.osm_type ?? "n"}_${props.osm_id ?? Math.random().toString(36).slice(2, 8)}`,
            props.name.trim(),
            null,
            addr,
            props.city ?? coords.city,
            props.state ?? coords.state,
            lat,
            lon,
            coords,
            props.osm_value ?? "supermarket"
          )
        );
      }
    } catch (err) {
      console.warn(`Photon fallback (${q}) failed:`, err);
    }
  }

  return dedupeAndSortStores(collected, maxMiles);
}

export async function findNearbyStores(
  env: Env,
  coords: ZipCoords,
  radiusMeters = 8000,
  forceRefresh = false
): Promise<{ stores: NearbyStore[]; cached: boolean; source: string }> {
  const clampedRadius = Math.max(1600, Math.min(25000, Math.round(radiusMeters)));
  const maxMiles = (clampedRadius / 1609.34) * 1.1;
  const cacheKey = `v2:${coords.zip}:${clampedRadius}`;

  if (!forceRefresh) {
    try {
      const row = await env.DB.prepare(
        `SELECT stores_json, source FROM store_cache WHERE cache_key = ? AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
      )
        .bind(cacheKey)
        .first<{ stores_json: string; source: string }>();

      if (row) {
        const parsed = JSON.parse(row.stores_json) as NearbyStore[];
        if (parsed.length > 0) {
          return {
            stores: parsed,
            cached: true,
            source: row.source
          };
        }
      }
    } catch (err) {
      console.warn("store_cache lookup failed:", err);
    }
  }

  let topStores: NearbyStore[] = [];
  let source = "overpass";

  const overpassRes = await queryOverpassMirrors(coords, clampedRadius);
  if (overpassRes) {
    source = `overpass:${overpassRes.endpoint}`;
    const rawStores: NearbyStore[] = [];
    for (const el of overpassRes.elements) {
      const tags = el.tags ?? {};
      const name = (tags.name || tags.brand || "").trim();
      if (!name) continue;
      const lat = el.lat ?? el.center?.lat;
      const lon = el.lon ?? el.center?.lon;
      if (typeof lat !== "number" || typeof lon !== "number") continue;

      rawStores.push(
        buildStoreFromRecord(
          `${el.type}_${el.id}`,
          name,
          tags.brand ?? tags.operator ?? null,
          formatOsmAddress(tags),
          tags["addr:city"] ?? coords.city,
          tags["addr:state"] ?? coords.state,
          lat,
          lon,
          coords,
          tags.shop ?? "grocery"
        )
      );
    }
    topStores = dedupeAndSortStores(rawStores, maxMiles);
  } else {
    // Fallback to Komoot Photon OSM POI search
    const photonStores = await queryPhotonFallback(coords, clampedRadius);
    if (photonStores.length > 0) {
      topStores = photonStores;
      source = "photon-osm";
    } else {
      throw new Error(
        "Could not reach OpenStreetMap store lookup mirrors right now. Please try again in a moment."
      );
    }
  }

  // Only cache non-empty results in D1 (7 days)
  if (topStores.length > 0) {
    try {
      await env.DB.prepare(
        `INSERT OR REPLACE INTO store_cache (cache_key, zip, radius_m, stores_json, source, expires_at) VALUES (?, ?, ?, ?, ?, ?)`
      )
        .bind(cacheKey, coords.zip, clampedRadius, JSON.stringify(topStores), source, isoDaysFromNow(7))
        .run();
    } catch (err) {
      console.warn("store_cache insert failed:", err);
    }
  }

  return { stores: topStores, cached: false, source };
}
