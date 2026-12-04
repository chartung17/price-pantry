/**
 * Thin API client for Price Pantry Worker routes (/api/*).
 */

async function requestJson(url, options = {}) {
  const resp = await fetch(url, options);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || `Request failed (${resp.status})`);
  }
  return data;
}

export function fetchHealth() {
  return requestJson("/api/health");
}

export function fetchNearbyStores(zip, radius = 8000, refresh = false) {
  const params = new URLSearchParams({ zip: String(zip), radius: String(radius) });
  if (refresh) params.set("refresh", "1");
  return requestJson(`/api/stores?${params.toString()}`);
}

export function fetchBaselines() {
  return requestJson("/api/baselines");
}

export function triggerBaselinesRefresh() {
  return requestJson("/api/baselines/refresh", { method: "POST" });
}

export function extractAdFromUrl(url, storeName = "", forceRefresh = false) {
  return requestJson("/api/ads/extract-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, storeName, forceRefresh })
  });
}

export function extractAdFromText(text, storeName = "") {
  return requestJson("/api/ads/extract-text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, storeName })
  });
}

export function extractAdFromImageFile(file, storeName = "") {
  const form = new FormData();
  form.append("file", file);
  if (storeName) form.append("storeName", storeName);
  return requestJson("/api/ads/extract-image", {
    method: "POST",
    body: form
  });
}

export function extractAdFromImageUrl(imageUrl, storeName = "") {
  return requestJson("/api/ads/extract-image", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ imageUrl, storeName })
  });
}

export function fetchSampleAd() {
  return requestJson("/api/ads/sample");
}

export function extractReceiptFile(file) {
  const form = new FormData();
  form.append("file", file);
  return requestJson("/api/receipts/extract", {
    method: "POST",
    body: form
  });
}
