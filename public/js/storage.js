/**
 * Local-first storage layer for Price Pantry.
 * - Uses localStorage for user preferences, ZIP/stores, personal baseline overrides, and ad metadata/deals.
 * - Uses IndexedDB for uploaded flyer images/screenshots with automatic expiration cleanup.
 */

const KEYS = {
  PREFS: "pp_prefs_v1",
  LOCATION: "pp_location_v1",
  BASELINES: "pp_user_baselines_v1",
  ADS: "pp_saved_ads_v1"
};

const IDB_NAME = "price-pantry-db";
const IDB_VERSION = 1;
const IDB_STORE_UPLOADS = "uploaded_ads";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export const DEFAULT_PREFS = {
  brandMatters: false,
  perItemBrandPreference: {},
  includeLoyalty: true,
  includeMultiBuy: true,
  selectedCategory: "All",
  sortBy: "savings_desc",
  showFilteredOut: false
};

function safeReadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function safeWriteJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn("localStorage write failed:", err);
  }
}

/**
 * Computes expiration timestamp for an ad:
 * - Uses validThrough ("YYYY-MM-DD") end-of-day if present and valid
 * - Otherwise assumes 7 days from uploadedAtMs
 */
export function computeAdExpiration(validThrough, uploadedAtMs = Date.now()) {
  if (validThrough && /^\d{4}-\d{2}-\d{2}$/.test(validThrough.trim())) {
    const parsed = new Date(`${validThrough.trim()}T23:59:59`);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return new Date(uploadedAtMs + SEVEN_DAYS_MS).toISOString();
}

export function isExpiredIso(expiresAtIso, nowMs = Date.now()) {
  if (!expiresAtIso) return false;
  const ts = Date.parse(expiresAtIso);
  return Number.isFinite(ts) && ts <= nowMs;
}

export function formatExpiryCountdown(expiresAtIso, nowMs = Date.now()) {
  const ts = Date.parse(expiresAtIso);
  if (!Number.isFinite(ts)) return "Expires in 7 days";
  const diffMs = ts - nowMs;
  if (diffMs <= 0) return "Expired";
  const days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  if (days <= 1) {
    const hours = Math.max(1, Math.ceil(diffMs / (60 * 60 * 1000)));
    return `Expires in ${hours}h`;
  }
  return `Expires in ${days}d`;
}

// --- Preferences ---

export function loadPrefs() {
  const saved = safeReadJson(KEYS.PREFS, null);
  return {
    ...DEFAULT_PREFS,
    ...(saved && typeof saved === "object" ? saved : {}),
    perItemBrandPreference: {
      ...(saved?.perItemBrandPreference ?? {})
    }
  };
}

export function savePrefs(prefs) {
  safeWriteJson(KEYS.PREFS, prefs);
}

export function clearPrefs() {
  localStorage.removeItem(KEYS.PREFS);
}

// --- ZIP & Stores ---

export function loadLocation() {
  return safeReadJson(KEYS.LOCATION, {
    zip: "",
    radius: 8000,
    city: "",
    state: "",
    stores: [],
    updatedAt: null
  });
}

export function saveLocation(locationData) {
  safeWriteJson(KEYS.LOCATION, {
    ...locationData,
    updatedAt: new Date().toISOString()
  });
}

export function clearLocation() {
  localStorage.removeItem(KEYS.LOCATION);
}

// --- Personal Baseline Overrides ---

export function loadUserBaselines() {
  const data = safeReadJson(KEYS.BASELINES, {});
  return data && typeof data === "object" && !Array.isArray(data) ? data : {};
}

export function saveUserBaselines(overrides) {
  safeWriteJson(KEYS.BASELINES, overrides);
}

export function clearUserBaselines() {
  localStorage.removeItem(KEYS.BASELINES);
}

// --- Saved Weekly Ads (localStorage metadata + deals) ---

export function loadSavedAds() {
  const ads = safeReadJson(KEYS.ADS, []);
  return Array.isArray(ads) ? ads : [];
}

export function saveAdsList(ads) {
  safeWriteJson(KEYS.ADS, ads);
}

export function clearSavedAdsLocal() {
  localStorage.removeItem(KEYS.ADS);
}

// --- IndexedDB for Uploaded Flyer Files ---

function openIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE_UPLOADS)) {
        const store = db.createObjectStore(IDB_STORE_UPLOADS, { keyPath: "id" });
        store.createIndex("adId", "adId", { unique: false });
        store.createIndex("expiresAt", "expiresAt", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveUploadedFlyerFile({ id, adId, file, storeName, uploadedAt, expiresAt }) {
  const db = await openIdb();
  if (!db) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_UPLOADS, "readwrite");
    tx.objectStore(IDB_STORE_UPLOADS).put({
      id,
      adId,
      fileName: file.name || "flyer.jpg",
      mimeType: file.type || "image/jpeg",
      size: file.size || 0,
      blob: file,
      storeName: storeName || "Uploaded Ad",
      uploadedAt,
      expiresAt
    });
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function listUploadedFlyerFiles() {
  const db = await openIdb();
  if (!db) return [];
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_UPLOADS, "readonly");
    const req = tx.objectStore(IDB_STORE_UPLOADS).getAll();
    req.onsuccess = () => {
      db.close();
      resolve(req.result || []);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function deleteUploadedFilesByAdId(adId) {
  const db = await openIdb();
  if (!db) return;
  const all = await listUploadedFlyerFiles();
  const toDelete = all.filter((entry) => entry.adId === adId).map((e) => e.id);
  if (toDelete.length === 0) return;

  const db2 = await openIdb();
  if (!db2) return;
  return new Promise((resolve, reject) => {
    const tx = db2.transaction(IDB_STORE_UPLOADS, "readwrite");
    const store = tx.objectStore(IDB_STORE_UPLOADS);
    for (const id of toDelete) {
      store.delete(id);
    }
    tx.oncomplete = () => {
      db2.close();
      resolve();
    };
    tx.onerror = () => {
      db2.close();
      reject(tx.error);
    };
  });
}

export async function clearUploadedFlyerFiles() {
  const db = await openIdb();
  if (!db) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_UPLOADS, "readwrite");
    tx.objectStore(IDB_STORE_UPLOADS).clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

/**
 * Automatically purges expired ads from both localStorage and IndexedDB.
 * Returns { removedAds, removedFiles }.
 */
export async function purgeExpiredAds(nowMs = Date.now()) {
  const ads = loadSavedAds();
  const activeAds = [];
  let removedAds = 0;

  for (const ad of ads) {
    const expiresAt = ad.expiresAt || computeAdExpiration(ad.valid_through, Date.parse(ad.uploadedAt) || nowMs);
    if (isExpiredIso(expiresAt, nowMs)) {
      removedAds += 1;
    } else {
      activeAds.push({ ...ad, expiresAt });
    }
  }

  if (removedAds > 0) {
    saveAdsList(activeAds);
  }

  let removedFiles = 0;
  try {
    const files = await listUploadedFlyerFiles();
    const expiredIds = files.filter((f) => isExpiredIso(f.expiresAt, nowMs)).map((f) => f.id);
    if (expiredIds.length > 0) {
      const db = await openIdb();
      if (db) {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(IDB_STORE_UPLOADS, "readwrite");
          const store = tx.objectStore(IDB_STORE_UPLOADS);
          for (const id of expiredIds) store.delete(id);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        });
      }
      removedFiles = expiredIds.length;
    }
  } catch (err) {
    console.warn("IndexedDB expiration purge warning:", err);
  }

  return { removedAds, removedFiles, activeAds };
}

export async function getStorageSummary() {
  const prefs = loadPrefs();
  const location = loadLocation();
  const baselines = loadUserBaselines();
  const ads = loadSavedAds();
  let files = [];
  try {
    files = await listUploadedFlyerFiles();
  } catch {
    files = [];
  }

  const totalUploadBytes = files.reduce((sum, f) => sum + (f.size || 0), 0);
  return {
    zip: location.zip || null,
    storesCount: location.stores?.length || 0,
    adsCount: ads.length,
    uploadedFilesCount: files.length,
    uploadedFilesBytes: totalUploadBytes,
    baselineOverridesCount: Object.keys(baselines).length,
    perItemBrandOverridesCount: Object.keys(prefs.perItemBrandPreference || {}).length
  };
}

export async function clearAllLocalData() {
  clearPrefs();
  clearLocation();
  clearUserBaselines();
  clearSavedAdsLocal();
  await clearUploadedFlyerFiles();
}
