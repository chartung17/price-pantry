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

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter"
];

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
    headers: { "User-Agent": "PricePantry/0.1 (grocery deal finder)" }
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

function formatOsmAddress(tags: Record<string, string>): string | null {
  const num = tags["addr:housenumber"];
  const street = tags["addr:street"];
  if (num && street) return `${num} ${street}`;
  if (street) return street;
  return tags["addr:full"] ?? null;
}

export async function findNearbyStores(
  env: Env,
  coords: ZipCoords,
  radiusMeters = 8000,
  forceRefresh = false
): Promise<{ stores: NearbyStore[]; cached: boolean; source: string }> {
  const clampedRadius = Math.max(1600, Math.min(25000, Math.round(radiusMeters)));
  const cacheKey = `${coords.zip}:${clampedRadius}`;

  if (!forceRefresh) {
    try {
      const row = await env.DB.prepare(
        `SELECT stores_json, source FROM store_cache WHERE cache_key = ? AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
      )
        .bind(cacheKey)
        .first<{ stores_json: string; source: string }>();

      if (row) {
        return {
          stores: JSON.parse(row.stores_json) as NearbyStore[],
          cached: true,
          source: row.source
        };
      }
    } catch (err) {
      console.warn("store_cache lookup failed:", err);
    }
  }

  const query = `[out:json][timeout:15];
(
  node["shop"~"^(supermarket|grocery)$"](around:${clampedRadius},${coords.lat},${coords.lon});
  way["shop"~"^(supermarket|grocery)$"](around:${clampedRadius},${coords.lat},${coords.lon});
);
out center tags;`;

  let elements: OverpassElement[] = [];
  let succeeded = false;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "PricePantry/0.1 (https://github.com/chartung17/price-pantry)"
        },
        body: `data=${encodeURIComponent(query)}`
      });

      if (!resp.ok) continue;
      const json = (await resp.json()) as { elements?: OverpassElement[] };
      elements = json.elements ?? [];
      succeeded = true;
      break;
    } catch (err) {
      console.warn(`Overpass endpoint ${endpoint} failed:`, err);
    }
  }

  if (!succeeded) {
    throw new Error("OpenStreetMap Overpass API is temporarily busy. Please try again in a moment.");
  }

  // Deduplicate close-by duplicate OSM nodes/ways with same name + rounded coordinates
  const seen = new Set<string>();
  const stores: NearbyStore[] = [];

  for (const el of elements) {
    const tags = el.tags ?? {};
    const name = (tags.name || tags.brand || "").trim();
    if (!name) continue;

    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (typeof lat !== "number" || typeof lon !== "number") continue;

    const dedupeKey = `${name.toLowerCase()}:${lat.toFixed(3)}:${lon.toFixed(3)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const chain = matchGroceryChain(name, tags.brand ?? tags.operator ?? null);
    const city = tags["addr:city"] ?? coords.city;
    const state = tags["addr:state"] ?? coords.state;

    stores.push({
      id: `${el.type}_${el.id}`,
      name,
      brand: tags.brand ?? null,
      address: formatOsmAddress(tags),
      city,
      lat,
      lon,
      distance_miles: haversineMiles(coords.lat, coords.lon, lat, lon),
      chain_id: chain?.id ?? null,
      weekly_ad_url: chain?.adUrl ?? null,
      extraction_hint: chain?.extractionHint ?? "unknown",
      loyalty_program: chain?.loyaltyProgram ?? null,
      fallback_search_url: buildFallbackAdSearchUrl(name, city, state),
      osm_shop: tags.shop ?? "grocery"
    });
  }

  stores.sort((a, b) => a.distance_miles - b.distance_miles);
  const topStores = stores.slice(0, 40);

  // Cache Overpass result for 7 days in D1
  try {
    await env.DB.prepare(
      `INSERT OR REPLACE INTO store_cache (cache_key, zip, radius_m, stores_json, source, expires_at) VALUES (?, ?, ?, ?, 'overpass', ?)`
    )
      .bind(cacheKey, coords.zip, clampedRadius, JSON.stringify(topStores), isoDaysFromNow(7))
      .run();
  } catch (err) {
    console.warn("store_cache insert failed:", err);
  }

  return { stores: topStores, cached: false, source: "overpass" };
}
