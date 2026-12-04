import type { Env } from "../types";
import { errorResponse, jsonResponse } from "../lib/http";
import { findNearbyStores, resolveZipCode } from "../lib/overpass";

export async function handleStoresRoute(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const zip = (url.searchParams.get("zip") ?? "").trim();
  const radiusParam = url.searchParams.get("radius");
  const refresh = url.searchParams.get("refresh") === "1";

  if (!/^\d{5}$/.test(zip)) {
    return errorResponse("Please enter a valid 5-digit US ZIP code (e.g., 64111).", 400);
  }

  const radiusMeters = radiusParam ? Number(radiusParam) : 8000;
  if (!Number.isFinite(radiusMeters) || radiusMeters < 1000 || radiusMeters > 30000) {
    return errorResponse("Radius must be between 1000 and 30000 meters.", 400);
  }

  try {
    const coords = await resolveZipCode(env, zip);
    if (!coords) {
      return errorResponse(`Could not find US ZIP code ${zip}. Double-check the 5 digits and try again.`, 404);
    }

    const result = await findNearbyStores(env, coords, radiusMeters, refresh);
    return jsonResponse({
      zip: coords.zip,
      city: coords.city,
      state: coords.state,
      lat: coords.lat,
      lon: coords.lon,
      radius_m: radiusMeters,
      cached: result.cached,
      source: result.source,
      stores: result.stores
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to look up nearby grocery stores.";
    return errorResponse(message, 502);
  }
}
