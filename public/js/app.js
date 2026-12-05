import {
  extractAdFromImageFile,
  extractAdFromImageUrl,
  extractAdFromText,
  extractAdFromUrl,
  extractReceiptFile,
  fetchBaselines,
  fetchNearbyStores,
  fetchSampleAd,
  triggerBaselinesRefresh
} from "./api.js";
import {
  formatMoney,
  formatUnitLabel,
  formatUnitPrice,
  normalizeBrandKey,
  scoreDeal,
  slugifyItemName
} from "./scoring-client.js";
import {
  clearAllLocalData,
  clearLocation,
  clearPrefs,
  clearSavedAdsLocal,
  clearUploadedFlyerFiles,
  clearUserBaselines,
  computeAdExpiration,
  DEFAULT_PREFS,
  deleteUploadedFilesByAdId,
  formatExpiryCountdown,
  getStorageSummary,
  loadLocation,
  loadPrefs,
  loadSavedAds,
  loadUserBaselines,
  purgeExpiredAds,
  saveAdsList,
  saveLocation,
  savePrefs,
  saveUploadedFlyerFile,
  saveUserBaselines
} from "./storage.js";

const state = {
  activeView: "deals",
  activeIntake: "url",
  prefs: loadPrefs(),
  location: loadLocation(),
  baselines: [],
  baselinesBySlug: {},
  lastBaselineRefresh: null,
  userBaselines: loadUserBaselines(),
  savedAds: [],
  activeAdFilterId: "all", // 'all' or specific ad.id
  pendingAdditionalImages: [], // { url, storeName, adId }
  baselineSearch: "",
  baselineCategory: "All",
  lastReceiptResult: null
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(message) {
  const container = $("toast-container");
  if (!container) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4200);
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ==================== NAVIGATION ====================

function switchView(viewName) {
  state.activeView = viewName;
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === viewName);
  });
  document.querySelectorAll(".view-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `view-${viewName}`);
  });
  if (viewName === "baselines") {
    renderPriceBook();
  } else if (viewName === "stores") {
    renderStoresView();
  }
}

function switchIntakeTab(tabName) {
  state.activeIntake = tabName;
  document.querySelectorAll(".intake-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.intake === tabName);
  });
  $("form-extract-url").classList.toggle("active", tabName === "url");
  $("pane-extract-image").classList.toggle("active", tabName === "image");
  $("form-extract-text").classList.toggle("active", tabName === "text");
}

// ==================== ADS & EXTRACTION ====================

function upsertSavedAd({
  id,
  storeName,
  sourceType,
  sourceUrl = null,
  extractionMode = null,
  validFrom = null,
  validThrough = null,
  deals = [],
  uploadedAt = new Date().toISOString()
}) {
  const adId = id || `ad_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const expiresAt = computeAdExpiration(validThrough, Date.parse(uploadedAt));
  const record = {
    id: adId,
    storeName: storeName || "Weekly Ad",
    sourceType,
    sourceUrl,
    extractionMode,
    valid_from: validFrom,
    valid_through: validThrough,
    uploadedAt,
    expiresAt,
    deals: deals.map((d) => ({ ...d, store_name: storeName || d.store_name || "Weekly Ad", ad_id: adId }))
  };

  // Replace existing ad if same sourceUrl or id
  const existingIdx = state.savedAds.findIndex(
    (a) => a.id === adId || (sourceUrl && a.sourceUrl && a.sourceUrl === sourceUrl)
  );
  if (existingIdx >= 0) {
    state.savedAds[existingIdx] = record;
  } else {
    state.savedAds.unshift(record);
  }
  saveAdsList(state.savedAds);
  renderSavedAdsStrip();
  renderDeals();
  return record;
}

function appendDealsToAd(adId, newDeals, storeName) {
  const target = state.savedAds.find((a) => a.id === adId);
  if (!target) {
    return upsertSavedAd({ id: adId, storeName, sourceType: "image", deals: newDeals });
  }
  const seen = new Set(
    (target.deals || []).map((d) => `${(d.display_name || "").toLowerCase()}|${d.price}|${d.package_size}`)
  );
  const uniqueNew = newDeals
    .filter((d) => {
      const key = `${(d.display_name || "").toLowerCase()}|${d.price}|${d.package_size}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((d) => ({ ...d, store_name: target.storeName, ad_id: target.id }));

  if (uniqueNew.length > 0) {
    target.deals = [...target.deals, ...uniqueNew];
    saveAdsList(state.savedAds);
    renderSavedAdsStrip();
    renderDeals();
  }
  return { ad: target, addedCount: uniqueNew.length };
}

function renderExtractionFeedback(html) {
  $("extraction-feedback").innerHTML = html || "";
}

let activeAutoScanId = 0;

function showFallbackBanner({ reason, message, storeName, sourceUrl }) {
  const reasonLabel =
    reason === "bot_blocked"
      ? "Blocked by Store Website"
      : reason === "store_picker"
        ? "Store Selection Required"
        : reason === "js_required"
          ? "Could Not Read Page Automatically"
          : reason === "no_deals_found"
            ? "No Deals Found Automatically"
            : "Try Uploading Screenshots or Text";

  renderExtractionFeedback(`
    <div class="banner banner-amber" role="status">
      <div style="flex:1;min-width:240px;">
        <strong>${escapeHtml(reasonLabel)}:</strong> ${escapeHtml(message)}
      </div>
      <div class="banner-actions">
        ${
          sourceUrl
            ? `<a class="btn btn-sm" href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">Open Ad in Tab ↗</a>`
            : ""
        }
        <button type="button" class="btn btn-primary btn-sm" id="fallback-to-image-btn">
          Upload Screenshots
        </button>
        <button type="button" class="btn btn-sm" id="fallback-to-text-btn">
          Paste Ad Text
        </button>
      </div>
    </div>
  `);

  $("fallback-to-image-btn")?.addEventListener("click", () => {
    if (storeName) $("ad-img-store-input").value = storeName;
    switchIntakeTab("image");
    $("flyer-dropzone").focus();
  });

  $("fallback-to-text-btn")?.addEventListener("click", () => {
    if (storeName) $("ad-text-store-input").value = storeName;
    switchIntakeTab("text");
    $("ad-text-input").focus();
  });
}

async function autoExtractAdditionalFlyerPages(images, storeName, adId, validThrough) {
  const queue = images.slice(0, 5);
  if (queue.length === 0) return;

  const runId = ++activeAutoScanId;
  const totalPages = queue.length + 1;
  let totalAdded = 0;
  let pagesWithDeals = 1;

  for (let i = 0; i < queue.length; i++) {
    if (activeAutoScanId !== runId) return;
    const pageNum = i + 2;
    renderExtractionFeedback(`
      <div class="banner banner-green">
        <div>
          <span class="spinner"></span>
          <strong>${escapeHtml(storeName)}:</strong> Reading flyer page ${pageNum} of ${totalPages}...
        </div>
        <div class="banner-actions">
          <button type="button" class="btn btn-sm" id="btn-stop-autoscan">Stop</button>
        </div>
      </div>
    `);
    $("btn-stop-autoscan")?.addEventListener("click", () => {
      activeAutoScanId += 1;
      const adNow = state.savedAds.find((a) => a.id === adId);
      renderExtractionFeedback(`
        <div class="banner banner-green">
          <div>
            <strong>${escapeHtml(storeName)}:</strong> Stopped scanning. Loaded <strong>${adNow?.deals?.length || 0} deals</strong> so far.
          </div>
        </div>
      `);
    });

    try {
      const resp = await extractAdFromImageUrl(queue[i], storeName);
      if (activeAutoScanId !== runId) return;
      if (resp.deals?.length) {
        const res = appendDealsToAd(adId, resp.deals, storeName);
        totalAdded += res.addedCount;
        pagesWithDeals += 1;
      }
    } catch {
      // Skip unreadable decorative images silently and continue to next page
    }
  }

  if (activeAutoScanId !== runId) return;
  const finalAd = state.savedAds.find((a) => a.id === adId);
  const totalDeals = finalAd?.deals?.length || 0;
  if (totalAdded > 0) {
    showToast(`Finished scanning ${storeName}: ${totalDeals} total deals across ${pagesWithDeals} flyer page(s).`);
  }
  renderExtractionFeedback(`
    <div class="banner banner-green">
      <div>
        <strong>${escapeHtml(storeName)}:</strong> Extracted <strong>${totalDeals} deals</strong>${pagesWithDeals > 1 ? ` across ${pagesWithDeals} flyer pages` : ""}.
        ${validThrough ? `Valid through <strong>${escapeHtml(validThrough)}</strong>.` : "Auto-expires in 7 days."}
      </div>
    </div>
  `);
}

async function handleUrlSubmit(e) {
  e.preventDefault();
  const url = $("ad-url-input").value.trim();
  const storeName = $("ad-url-store-input").value.trim();
  if (!url) return;

  activeAutoScanId += 1; // Cancel any previous background page scan
  const btn = $("btn-extract-url");
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span> Reading ad...`;
  renderExtractionFeedback("");

  try {
    const resp = await extractAdFromUrl(url, storeName);

    // If the initial response returned fallback_required but detected additional flyer images,
    // automatically try the remaining detected images sequentially before giving up.
    if (resp.status === "fallback_required" && resp.additional_flyer_images?.length > 1) {
      const candidateImages = resp.additional_flyer_images.slice(1, 5);
      const resolvedStore = resp.store_name || storeName || "Weekly Ad";
      let savedAd = null;
      let pagesFound = 0;

      for (let i = 0; i < candidateImages.length; i++) {
        renderExtractionFeedback(`
          <div class="banner banner-green">
            <div>
              <span class="spinner"></span>
              <strong>${escapeHtml(resolvedStore)}:</strong> Scanning flyer image ${i + 2} of ${candidateImages.length + 1}...
            </div>
          </div>
        `);
        try {
          const imgResp = await extractAdFromImageUrl(candidateImages[i], resolvedStore);
          if (imgResp.deals?.length) {
            pagesFound += 1;
            if (!savedAd) {
              savedAd = upsertSavedAd({
                storeName: imgResp.store_name || resolvedStore,
                sourceType: "url",
                sourceUrl: resp.source_url || url,
                extractionMode: imgResp.extraction_mode,
                validFrom: imgResp.valid_from,
                validThrough: imgResp.valid_through,
                deals: imgResp.deals
              });
            } else {
              appendDealsToAd(savedAd.id, imgResp.deals, savedAd.storeName);
            }
          }
        } catch {
          // Continue scanning next candidate image
        }
      }

      if (savedAd) {
        const finalCount = state.savedAds.find((a) => a.id === savedAd.id)?.deals?.length || savedAd.deals.length;
        showToast(`Extracted ${finalCount} deals from ${savedAd.storeName}.`);
        renderExtractionFeedback(`
          <div class="banner banner-green">
            <div>
              <strong>${escapeHtml(savedAd.storeName)}:</strong> Extracted <strong>${finalCount} deals</strong>${pagesFound > 1 ? ` across ${pagesFound} flyer pages` : ""}.
              ${savedAd.valid_through ? `Valid through <strong>${escapeHtml(savedAd.valid_through)}</strong>.` : "Auto-expires in 7 days."}
            </div>
          </div>
        `);
        return;
      }
    }

    if (resp.status === "fallback_required") {
      showFallbackBanner({
        reason: resp.fallback_reason,
        message: resp.message,
        storeName: resp.store_name || storeName,
        sourceUrl: resp.source_url || url
      });
      return;
    }

    const saved = upsertSavedAd({
      storeName: resp.store_name || storeName || "Weekly Ad",
      sourceType: "url",
      sourceUrl: resp.source_url || url,
      extractionMode: resp.extraction_mode,
      validFrom: resp.valid_from,
      validThrough: resp.valid_through,
      deals: resp.deals || []
    });

    showToast(`Extracted ${saved.deals.length} deals from ${saved.storeName}.`);

    // Automatically scan additional flyer pages ONLY when the ad itself was image-based
    const isImageBased =
      Boolean(resp.extracted_image_url) ||
      resp.extraction_mode === "workers-ai-vision" ||
      resp.extraction_mode === "browser-rendering-vision";
    const extraPages = (resp.additional_flyer_images || []).filter((u) => u !== resp.extracted_image_url);

    if (isImageBased && extraPages.length > 0) {
      // Kick off automatic sequential scan of remaining flyer pages without blocking button re-enable
      autoExtractAdditionalFlyerPages(extraPages, saved.storeName, saved.id, saved.valid_through);
    } else {
      renderExtractionFeedback(`
        <div class="banner banner-green">
          <div>
            <strong>${escapeHtml(saved.storeName)}:</strong> Extracted <strong>${saved.deals.length} deals</strong>.
            ${saved.valid_through ? `Valid through <strong>${escapeHtml(saved.valid_through)}</strong>.` : "Auto-expires in 7 days."}
          </div>
        </div>
      `);
    }
  } catch (err) {
    renderExtractionFeedback(`<div class="banner banner-red"><div>${escapeHtml(err.message)}</div></div>`);
  } finally {
    btn.disabled = false;
    btn.textContent = "Extract Deals";
  }
}

async function handleTextSubmit(e) {
  e.preventDefault();
  const text = $("ad-text-input").value.trim();
  const storeName = $("ad-text-store-input").value.trim() || "Pasted Weekly Ad";
  const manualExpiry = $("ad-text-expiry-input").value.trim() || null;
  if (!text) return;

  const btn = $("btn-extract-text");
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span> Normalizing...`;
  renderExtractionFeedback("");

  try {
    const resp = await extractAdFromText(text, storeName);
    if (!resp.deals?.length) {
      renderExtractionFeedback(
        `<div class="banner banner-amber"><div>${escapeHtml(resp.message || "No priced items found.")}</div></div>`
      );
      return;
    }

    const saved = upsertSavedAd({
      storeName: resp.store_name || storeName,
      sourceType: "text",
      extractionMode: resp.extraction_mode,
      validFrom: resp.valid_from,
      validThrough: manualExpiry || resp.valid_through,
      deals: resp.deals
    });
    showToast(`Added ${saved.deals.length} deals from ${saved.storeName}.`);
    renderExtractionFeedback(`
      <div class="banner banner-green">
        <div>
          Added <strong>${saved.deals.length} deals</strong> from pasted text.
          ${saved.valid_through ? `Auto-expires after ${escapeHtml(saved.valid_through)}.` : "Auto-expires in 7 days."}
        </div>
      </div>
    `);
  } catch (err) {
    renderExtractionFeedback(`<div class="banner banner-red"><div>${escapeHtml(err.message)}</div></div>`);
  } finally {
    btn.disabled = false;
    btn.textContent = "Normalize & Score Deals";
  }
}

async function handleFlyerFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => f.type.startsWith("image/"));
  if (files.length === 0) {
    showToast("Please select one or more PNG, JPG, or WebP flyer images.");
    return;
  }

  const storeName = $("ad-img-store-input").value.trim() || "Uploaded Flyer";
  const manualExpiry = $("ad-img-expiry-input").value.trim() || null;
  const statusEl = $("image-queue-status");
  renderExtractionFeedback("");

  const adId = `ad_upload_${Date.now()}`;
  const uploadedAt = new Date().toISOString();
  let detectedFrom = null;
  let detectedThrough = manualExpiry;
  let allExtractedDeals = [];
  let lastMode = "workers-ai-vision";
  let lastWarning = null;

  // Process ONE image per Worker request to honor Cloudflare's 10ms CPU cap
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    statusEl.innerHTML = `<span class="spinner"></span> Processing image ${i + 1} of ${files.length}: <strong>${escapeHtml(file.name)}</strong>...`;

    try {
      const resp = await extractAdFromImageFile(file, storeName);
      lastMode = resp.extraction_mode || lastMode;
      if (resp.valid_from && !detectedFrom) detectedFrom = resp.valid_from;
      if (resp.valid_through && !detectedThrough) detectedThrough = resp.valid_through;
      if (resp.deals?.length) {
        allExtractedDeals = allExtractedDeals.concat(resp.deals);
      } else if (resp.message) {
        lastWarning = resp.message;
      }

      const expiresAt = computeAdExpiration(detectedThrough, Date.parse(uploadedAt));
      await saveUploadedFlyerFile({
        id: `${adId}_img_${i}`,
        adId,
        file,
        storeName,
        uploadedAt,
        expiresAt
      });
    } catch (err) {
      lastWarning = `${file.name}: ${err.message}`;
    }
  }

  statusEl.textContent = "";
  $("flyer-file-input").value = "";

  if (allExtractedDeals.length > 0) {
    const saved = upsertSavedAd({
      id: adId,
      storeName,
      sourceType: "image",
      extractionMode: lastMode,
      validFrom: detectedFrom,
      validThrough: detectedThrough,
      deals: allExtractedDeals,
      uploadedAt
    });
    showToast(`Extracted ${saved.deals.length} deals from ${files.length} flyer image(s).`);
    renderExtractionFeedback(`
      <div class="banner banner-green">
        <div>
          Saved ${files.length} flyer image(s) locally and extracted <strong>${saved.deals.length} deals</strong>.
          ${saved.valid_through ? `Auto-deletes after ${escapeHtml(saved.valid_through)}.` : "Auto-deletes in 7 days."}
        </div>
      </div>
    `);
  } else {
    renderExtractionFeedback(`
      <div class="banner banner-amber">
        <div>
          <strong>Saved flyer image(s) locally, but 0 deals were extracted:</strong>
          ${escapeHtml(lastWarning || "Try cropping closer to the deals or pasting the text into Tab 3.")}
        </div>
      </div>
    `);
  }
}

async function handleLoadSampleAd() {
  const btn = $("load-sample-ad-btn");
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span> Loading...`;
  try {
    const resp = await fetchSampleAd();
    const saved = upsertSavedAd({
      id: "ad_sample_weekly",
      storeName: resp.store_name,
      sourceType: "sample",
      extractionMode: "sample",
      validFrom: resp.valid_from,
      validThrough: resp.valid_through,
      deals: resp.deals || []
    });
    state.activeAdFilterId = "all";
    showToast(`Loaded ${saved.deals.length} realistic sample weekly ad deals — try toggling "Brand Matters"!`);
    renderDeals();
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Load Sample Weekly Ad";
  }
}

// ==================== DEALS RENDERING ====================

function renderSavedAdsStrip() {
  const strip = $("saved-ads-strip");
  if (!strip) return;

  if (state.savedAds.length === 0) {
    strip.innerHTML = "";
    return;
  }

  const totalDeals = state.savedAds.reduce((sum, a) => sum + (a.deals?.length || 0), 0);
  const allActive = state.activeAdFilterId === "all";

  strip.innerHTML = `
    <button type="button" class="ad-chip ${allActive ? "active" : ""}" data-ad-filter="all">
      All Saved Ads (${totalDeals})
    </button>
    ${state.savedAds
      .map(
        (ad) => `
      <span class="ad-chip ${state.activeAdFilterId === ad.id ? "active" : ""}" data-ad-filter="${escapeHtml(ad.id)}">
        <span>${escapeHtml(ad.storeName)} (${ad.deals?.length || 0})</span>
        <span class="expiry-tag">${escapeHtml(formatExpiryCountdown(ad.expiresAt))}</span>
        <button type="button" class="ad-chip-close" data-remove-ad="${escapeHtml(ad.id)}" title="Remove ad">&times;</button>
      </span>
    `
      )
      .join("")}
  `;

  strip.querySelectorAll("[data-ad-filter]").forEach((el) => {
    el.addEventListener("click", (ev) => {
      if (ev.target.closest("[data-remove-ad]")) return;
      state.activeAdFilterId = el.dataset.adFilter;
      renderSavedAdsStrip();
      renderDeals();
    });
  });

  strip.querySelectorAll("[data-remove-ad]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const id = btn.dataset.removeAd;
      state.savedAds = state.savedAds.filter((a) => a.id !== id);
      if (state.activeAdFilterId === id) state.activeAdFilterId = "all";
      saveAdsList(state.savedAds);
      await deleteUploadedFilesByAdId(id).catch(() => {});
      renderSavedAdsStrip();
      renderDeals();
      showToast("Removed weekly ad and any linked flyer files.");
    });
  });
}

function syncScoringControlsUI() {
  const bm = Boolean(state.prefs.brandMatters);
  $("toggle-brand-cheapest").classList.toggle("active", !bm);
  $("toggle-brand-matters").classList.toggle("active", bm);
  $("brand-mode-caption").textContent = bm
    ? "Comparing name-brand deals against everyday name-brand or brand-specific baselines (e.g., Kraft, Kerrygold)."
    : 'Comparing every deal against everyday store-brand prices to expose pricey name-brand "sales".';

  $("chk-include-loyalty").checked = Boolean(state.prefs.includeLoyalty);
  $("chk-include-multibuy").checked = Boolean(state.prefs.includeMultiBuy);
  $("select-sort-by").value = state.prefs.sortBy || "savings_desc";
}

function renderDeals() {
  const adsToShow =
    state.activeAdFilterId === "all"
      ? state.savedAds
      : state.savedAds.filter((a) => a.id === state.activeAdFilterId);

  const rawDeals = adsToShow.flatMap((ad) =>
    (ad.deals || []).map((d) => ({ ...d, store_name: d.store_name || ad.storeName }))
  );

  // Populate category filter options dynamically
  const catSelect = $("select-category-filter");
  const categories = Array.from(new Set(rawDeals.map((d) => d.category || "Other"))).sort();
  const prevCat = state.prefs.selectedCategory || "All";
  catSelect.innerHTML =
    `<option value="All">All Categories</option>` +
    categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
  catSelect.value = categories.includes(prevCat) ? prevCat : "All";

  const scored = rawDeals.map((deal) => scoreDeal(deal, state.baselinesBySlug, state.userBaselines, state.prefs));

  const visible = scored.filter((d) => {
    if (d.filtered_out_reason) return false;
    if (catSelect.value !== "All" && (d.category || "Other") !== catSelect.value) return false;
    return true;
  });

  const filteredOutCount = scored.filter((d) => d.filtered_out_reason).length;

  // Sort visible deals
  const sortBy = state.prefs.sortBy || "savings_desc";
  visible.sort((a, b) => {
    if (sortBy === "unit_asc") {
      return (a.comparable_unit_price ?? 999) - (b.comparable_unit_price ?? 999);
    }
    if (sortBy === "title_asc") {
      return a.display_name.localeCompare(b.display_name);
    }
    // savings_desc: put scored items before no_baseline
    const aVal = a.savings_pct === null ? -9999 : a.savings_pct;
    const bVal = b.savings_pct === null ? -9999 : b.savings_pct;
    return bVal - aVal;
  });

  // Update counts & metrics
  $("nav-deals-count").textContent = String(rawDeals.length);
  $("metric-total").textContent = String(visible.length);
  $("metric-stockup").textContent = String(visible.filter((d) => d.verdict === "stock_up").length);
  $("metric-good").textContent = String(visible.filter((d) => d.verdict === "good").length);
  $("metric-skip").textContent = String(visible.filter((d) => d.verdict === "skip").length);

  const container = $("deals-container");
  if (rawDeals.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <h2>No weekly ads loaded yet</h2>
        <p>
          Paste a weekly ad URL above, upload screenshots of a store flyer, or load our realistic sample circular to see how unit-price scoring and the <strong>Brand Matters</strong> toggle work.
        </p>
        <div style="display: flex; gap: 0.5rem; justify-content: center; flex-wrap: wrap;">
          <button type="button" class="btn btn-primary" id="empty-load-sample-btn">Load Sample Weekly Ad</button>
          <button type="button" class="btn" id="empty-find-stores-btn">Find Nearby Stores</button>
        </div>
      </div>
    `;
    $("empty-load-sample-btn")?.addEventListener("click", handleLoadSampleAd);
    $("empty-find-stores-btn")?.addEventListener("click", () => switchView("stores"));
    return;
  }

  if (visible.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <h2>All ${rawDeals.length} deals are hidden by your filters</h2>
        <p>${filteredOutCount} deal(s) require a loyalty card or multi-buy quantity, or belong to another category.</p>
      </div>
    `;
    return;
  }

  const filterNote =
    filteredOutCount > 0
      ? `<div style="font-size:0.8rem;color:var(--ink-muted);margin-bottom:0.2rem;">Hiding ${filteredOutCount} deal(s) excluded by your Loyalty / Multi-buy toggles.</div>`
      : "";

  container.innerHTML =
    filterNote +
    visible
      .map((d) => {
        const savingsText =
          d.savings_pct === null
            ? ""
            : d.savings_pct >= 0
              ? `-${d.savings_pct.toFixed(0)}%`
              : `+${Math.abs(d.savings_pct).toFixed(0)}%`;

        const comparedLabel =
          d.compared_against === "brand_override"
            ? `${d.brand} baseline`
            : d.compared_against === "name_brand"
              ? "name-brand baseline"
              : d.compared_against === "store_brand"
                ? "store-brand baseline"
                : d.compared_against === "ad_regular"
                  ? "ad regular price"
                  : "no baseline";

        const perItemToggleHtml =
          !d.is_store_brand && d.canonical_item && d.brand && state.baselinesBySlug[d.canonical_item]
            ? `<button type="button" class="btn btn-xs ${d.has_per_item_override ? "btn-primary" : "btn-subtle"}"
                 data-toggle-item-brand="${escapeHtml(d.canonical_item)}"
                 data-current-bm="${d.brand_matters_applied ? "1" : "0"}"
                 title="Override the global Brand Matters toggle just for this item">
                 ${d.brand_matters_applied ? `Brand: ${escapeHtml(d.brand)}` : "Compare to Store Brand"}
                 ${d.has_per_item_override ? " ★" : ""}
               </button>`
            : "";

        const hasCatalogBaseline = Boolean(d.canonical_item && state.baselinesBySlug[d.canonical_item]);
        const baselineActionHtml = hasCatalogBaseline
          ? `<button type="button" class="btn btn-xs" data-edit-baseline="${escapeHtml(d.canonical_item)}">
               Edit Baseline
             </button>`
          : `<button type="button" class="btn btn-xs"
               data-set-custom-baseline="${escapeHtml(d.canonical_item || slugifyItemName(d.display_name))}"
               data-item-name="${escapeHtml(d.display_name)}"
               data-item-unit="${escapeHtml(d.baseline_unit || d.normalized_unit || "ct")}"
               data-suggested-price="${escapeHtml(String(d.regular_price ? (d.regular_price / (d.package_size || 1)).toFixed(2) : d.comparable_unit_price.toFixed(2)))}">
               ${d.verdict === "no_baseline" ? "+ Set Baseline" : "Edit Custom Baseline"}
             </button>`;

        return `
        <article class="deal-card">
          <div>
            <div class="deal-top-badges">
              <span class="badge badge-${escapeHtml(d.verdict)}">
                ${escapeHtml(d.verdict_label)} ${savingsText ? `· ${escapeHtml(savingsText)}` : ""}
              </span>
              ${d.brand ? `<span class="tag">${escapeHtml(d.brand)}${d.is_store_brand ? " (Store)" : ""}</span>` : `<span class="tag">${d.is_store_brand ? "Store Brand" : "Generic"}</span>`}
              ${d.size_estimated && d.estimated_package_label ? `<span class="tag" title="Estimated from typical package size">${escapeHtml(d.estimated_package_label)}</span>` : ""}
              ${d.loyalty_required ? `<span class="tag tag-loyalty">${escapeHtml(d.loyalty_program || "Loyalty Card")}</span>` : ""}
              ${d.min_qty > 1 ? `<span class="tag tag-multibuy">Min Qty ${d.min_qty}</span>` : ""}
            </div>
            <h3 class="deal-title">${escapeHtml(d.display_name)}</h3>
            <div class="deal-meta">
              <span>${escapeHtml(d.store_name || "Weekly Ad")}</span>
              <span>•</span>
              <span>${escapeHtml(d.category || "Other")}</span>
              ${d.canonical_item ? `<span>•</span><span class="mono">${escapeHtml(d.canonical_item)}</span>` : ""}
            </div>
          </div>

          <div class="deal-pricing">
            <div class="unit-price-main">
              ${escapeHtml(formatUnitPrice(d.comparable_unit_price, d.baseline_unit))}
            </div>
            <div class="unit-price-baseline">
              ${
                d.effective_baseline !== null
                  ? `vs <strong class="mono">${escapeHtml(formatUnitPrice(d.effective_baseline, d.baseline_unit))}</strong> (${escapeHtml(comparedLabel)})`
                  : `No baseline set yet`
              }
            </div>
            <div class="pack-price-line">
              Sale <strong>${escapeHtml(formatMoney(d.price))}</strong> for ${d.package_size} ${escapeHtml(formatUnitLabel(d.package_unit))}
              ${d.regular_price ? `· <span class="strike">Reg. ${escapeHtml(formatMoney(d.regular_price))}</span>` : ""}
            </div>
          </div>

          <div class="deal-actions">
            ${perItemToggleHtml}
            ${baselineActionHtml}
          </div>
        </article>
      `;
      })
      .join("");

  // Wire per-item brand preference toggles
  container.querySelectorAll("[data-toggle-item-brand]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const slug = btn.dataset.toggleItemBrand;
      const currentlyApplied = btn.dataset.currentBm === "1";
      const nextVal = !currentlyApplied;
      const nextMap = { ...(state.prefs.perItemBrandPreference || {}) };
      if (nextVal === Boolean(state.prefs.brandMatters)) {
        delete nextMap[slug];
      } else {
        nextMap[slug] = nextVal;
      }
      state.prefs = { ...state.prefs, perItemBrandPreference: nextMap };
      savePrefs(state.prefs);
      renderDeals();
    });
  });

  // Wire quick jump to edit baseline in Price Book
  container.querySelectorAll("[data-edit-baseline]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const slug = btn.dataset.editBaseline;
      const base = state.baselinesBySlug[slug];
      state.baselineSearch = base?.display_name || slug;
      $("baseline-search-input").value = state.baselineSearch;
      switchView("baselines");
    });
  });

  // Wire inline "+ Set Baseline" for custom/uncatalogued items
  container.querySelectorAll("[data-set-custom-baseline]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const slug = btn.dataset.setCustomBaseline;
      const name = btn.dataset.itemName || slug;
      const unit = btn.dataset.itemUnit || "ct";
      const suggested = btn.dataset.suggestedPrice || "";
      if (!slug) return;
      const raw = window.prompt(
        `Enter your everyday price for "${name}" ($ per ${formatUnitLabel(unit)}):`,
        suggested
      );
      if (raw === null) return;
      const parsed = parseFloat(raw.replace(/[^0-9.]/g, ""));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        showToast("Please enter a valid positive number.");
        return;
      }
      state.userBaselines[slug] = {
        ...(state.userBaselines[slug] || {}),
        store_brand_baseline: parsed,
        name_brand_baseline: parsed,
        unit
      };
      saveUserBaselines(state.userBaselines);
      renderDeals();
      showToast(`Saved personal baseline for ${name} (${formatUnitPrice(parsed, unit)}).`);
    });
  });
}

// ==================== NEARBY STORES ====================

function updateHeaderZipLabel() {
  $("header-zip-label").textContent = state.location.zip
    ? `${state.location.zip}${state.location.city ? ` · ${state.location.city}` : ""}`
    : "Set ZIP";
}

function renderStoresView() {
  if (state.location.zip) $("zip-input").value = state.location.zip;
  if (state.location.radius) $("radius-select").value = String(state.location.radius);

  const statusBar = $("stores-status-bar");
  const grid = $("stores-results");

  if (!state.location.stores?.length) {
    statusBar.textContent = state.location.zip
      ? `No supermarkets found within ${Math.round((state.location.radius || 8000) / 1609)} miles of ${state.location.zip}. Try expanding the search radius.`
      : "Enter your 5-digit US ZIP code above to discover nearby supermarkets and weekly ad links.";
    grid.innerHTML = "";
    return;
  }

  statusBar.innerHTML = `Showing <strong>${state.location.stores.length}</strong> grocery stores near <strong>${escapeHtml(state.location.city)}, ${escapeHtml(state.location.state)} ${escapeHtml(state.location.zip)}</strong>.`;

  const hintMeta = {
    html: { label: "Direct HTML", cls: "badge-good" },
    image: { label: "Image Flyer (Vision AI)", cls: "badge-good" },
    store_picker: { label: "Store Picker Gate", cls: "badge-no_baseline" },
    bot_blocked: { label: "Usually Bot-Blocked", cls: "badge-skip" },
    unknown: { label: "Independent / Local", cls: "badge-fair" }
  };

  grid.innerHTML = state.location.stores
    .map((s) => {
      const hint = hintMeta[s.extraction_hint] || hintMeta.unknown;
      return `
      <article class="store-card">
        <div>
          <div class="store-card-head">
            <h3 class="store-name">${escapeHtml(s.name)}</h3>
            <span class="store-dist">${s.distance_miles.toFixed(1)} mi</span>
          </div>
          <p class="store-address">${escapeHtml(s.address || s.city || "Address not listed in OSM")}</p>
          <div style="margin-top: 0.5rem; display: flex; gap: 0.35rem; flex-wrap: wrap;">
            <span class="badge ${hint.cls}">${escapeHtml(hint.label)}</span>
            ${s.loyalty_program ? `<span class="tag tag-loyalty">${escapeHtml(s.loyalty_program)}</span>` : ""}
          </div>
        </div>
        <div class="store-card-actions">
          ${
            s.weekly_ad_url
              ? `<button type="button" class="btn btn-primary btn-sm" data-use-store-url="${escapeHtml(s.weekly_ad_url)}" data-use-store-name="${escapeHtml(s.name)}">
                   Extract Ad
                 </button>
                 <a class="btn btn-sm" href="${escapeHtml(s.weekly_ad_url)}" target="_blank" rel="noopener noreferrer">
                   Open Ad ↗
                 </a>`
              : `<a class="btn btn-primary btn-sm" href="${escapeHtml(s.fallback_search_url)}" target="_blank" rel="noopener noreferrer">
                   Search Weekly Ad ↗
                 </a>
                 <button type="button" class="btn btn-sm" data-upload-store-name="${escapeHtml(s.name)}">
                   Upload Flyer
                 </button>`
          }
        </div>
      </article>
    `;
    })
    .join("");

  grid.querySelectorAll("[data-use-store-url]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("ad-url-input").value = btn.dataset.useStoreUrl;
      $("ad-url-store-input").value = btn.dataset.useStoreName;
      switchView("deals");
      switchIntakeTab("url");
      $("ad-url-input").focus();
      showToast(`Loaded ${btn.dataset.useStoreName} weekly ad URL — click Extract Deals to scan.`);
    });
  });

  grid.querySelectorAll("[data-upload-store-name]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("ad-img-store-input").value = btn.dataset.uploadStoreName;
      switchView("deals");
      switchIntakeTab("image");
    });
  });
}

async function runStoreSearch(forceRefresh = false) {
  const zip = $("zip-input").value.trim();
  const radius = Number($("radius-select").value) || 8000;
  if (!/^\d{5}$/.test(zip)) {
    showToast("Please enter a valid 5-digit US ZIP code.");
    return;
  }

  const btn = $("btn-find-stores");
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span> Searching...`;
  $("stores-status-bar").textContent = "Resolving ZIP code and querying OpenStreetMap Overpass...";

  try {
    const resp = await fetchNearbyStores(zip, radius, forceRefresh);
    state.location = {
      zip: resp.zip,
      radius: resp.radius_m,
      city: resp.city,
      state: resp.state,
      stores: resp.stores || []
    };
    saveLocation(state.location);
    updateHeaderZipLabel();
    renderStoresView();
    showToast(
      `Found ${state.location.stores.length} nearby grocery stores in ${resp.city}, ${resp.state}.`
    );
  } catch (err) {
    $("stores-status-bar").innerHTML = `<span style="color: var(--brick);">${escapeHtml(err.message)}</span>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Find Stores";
  }
}

// ==================== PRICE BOOK (BASELINES + RECEIPTS) ====================

async function loadBaselinesFromApi() {
  try {
    const resp = await fetchBaselines();
    state.baselines = resp.items || [];
    state.lastBaselineRefresh = resp.last_refresh || null;
    state.baselinesBySlug = {};
    for (const item of state.baselines) {
      state.baselinesBySlug[item.canonical_item] = item;
    }

    const cats = Array.from(new Set(state.baselines.map((b) => b.category))).sort();
    $("baseline-category-select").innerHTML =
      `<option value="All">All Categories</option>` +
      cats.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");

    renderDeals();
    if (state.activeView === "baselines") renderPriceBook();
  } catch (err) {
    console.warn("Could not load baselines:", err);
    showToast("Could not load starter price book from API.");
  }
}

function renderPriceBook() {
  const tbody = $("baselines-tbody");
  if (!tbody) return;

  const q = state.baselineSearch.trim().toLowerCase();
  const cat = state.baselineCategory;

  const filtered = state.baselines.filter((item) => {
    if (cat !== "All" && item.category !== cat) return false;
    if (!q) return true;
    const brandStr = Object.values(item.brand_overrides || {})
      .map((b) => b.brand)
      .join(" ");
    const userBrands = Object.keys(state.userBaselines[item.canonical_item]?.brand_overrides || {}).join(" ");
    const haystack = `${item.display_name} ${item.canonical_item} ${item.category} ${brandStr} ${userBrands}`.toLowerCase();
    return haystack.includes(q);
  });

  const personalCount = Object.keys(state.userBaselines).length;
  $("baselines-meta-bar").textContent = `${filtered.length} of ${state.baselines.length} staples shown · ${personalCount} personal override(s)${
    state.lastBaselineRefresh ? ` · Last BLS/USDA sync: ${new Date(state.lastBaselineRefresh.ran_at).toLocaleDateString()}` : ""
  }`;

  tbody.innerHTML = filtered
    .map((item) => {
      const ov = state.userBaselines[item.canonical_item] || {};
      const storeVal = typeof ov.store_brand_baseline === "number" ? ov.store_brand_baseline : item.store_brand_baseline;
      const nameVal = typeof ov.name_brand_baseline === "number" ? ov.name_brand_baseline : item.name_brand_baseline;
      const storeMod = typeof ov.store_brand_baseline === "number";
      const nameMod = typeof ov.name_brand_baseline === "number";

      // Merge D1 brand overrides + user brand overrides
      const mergedBrands = {};
      for (const [k, v] of Object.entries(item.brand_overrides || {})) {
        mergedBrands[k] = { brand: v.brand, price: v.unit_price, personal: false };
      }
      for (const [k, v] of Object.entries(ov.brand_overrides || {})) {
        mergedBrands[k] = { brand: mergedBrands[k]?.brand || k, price: v, personal: true };
      }

      const brandPills = Object.entries(mergedBrands)
        .map(
          ([k, info]) => `
          <span class="tag" style="${info.personal ? "background:var(--forest-soft);border-color:var(--forest-border);color:var(--forest);" : ""}">
            ${escapeHtml(info.brand)}: ${escapeHtml(formatUnitPrice(info.price, item.unit))}
          </span>`
        )
        .join("");

      return `
      <tr>
        <td>
          <strong>${escapeHtml(item.display_name)}</strong>
          <div style="font-size:0.74rem;color:var(--ink-muted);">${escapeHtml(item.category)} · <span class="mono">${escapeHtml(item.canonical_item)}</span></div>
        </td>
        <td class="mono">/${escapeHtml(formatUnitLabel(item.unit))}</td>
        <td>
          <input
            type="number"
            step="0.01"
            min="0.01"
            class="price-input ${storeMod ? "modified" : ""}"
            value="${storeVal}"
            data-baseline-slug="${escapeHtml(item.canonical_item)}"
            data-baseline-field="store_brand_baseline"
            aria-label="${escapeHtml(item.display_name)} store brand baseline"
          />
        </td>
        <td>
          <input
            type="number"
            step="0.01"
            min="0.01"
            class="price-input ${nameMod ? "modified" : ""}"
            value="${nameVal}"
            data-baseline-slug="${escapeHtml(item.canonical_item)}"
            data-baseline-field="name_brand_baseline"
            aria-label="${escapeHtml(item.display_name)} name brand baseline"
          />
        </td>
        <td>
          <div class="brand-ov-list">
            ${brandPills}
            <button type="button" class="btn btn-xs btn-subtle" data-add-brand-ov="${escapeHtml(item.canonical_item)}" data-unit="${escapeHtml(item.unit)}">
              + Brand
            </button>
          </div>
        </td>
        <td>
          <span class="tag">${escapeHtml(storeMod || nameMod ? "Personal" : item.source)}</span>
        </td>
      </tr>
    `;
    })
    .join("");

  // Wire inline numeric edits
  tbody.querySelectorAll(".price-input").forEach((input) => {
    input.addEventListener("change", () => {
      const slug = input.dataset.baselineSlug;
      const field = input.dataset.baselineField;
      const val = parseFloat(input.value);
      if (!Number.isFinite(val) || val <= 0) return;
      const next = { ...state.userBaselines };
      next[slug] = { ...(next[slug] || {}), [field]: Math.round(val * 10000) / 10000 };
      state.userBaselines = next;
      saveUserBaselines(state.userBaselines);
      input.classList.add("modified");
      renderDeals();
      showToast(`Saved personal ${field === "store_brand_baseline" ? "store-brand" : "name-brand"} baseline.`);
    });
  });

  // Wire + Brand override prompt
  tbody.querySelectorAll("[data-add-brand-ov]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const slug = btn.dataset.addBrandOv;
      const unit = btn.dataset.unit;
      const brand = window.prompt(`Brand name for ${slug} (e.g. Kraft, Kerrygold):`);
      if (!brand || !brand.trim()) return;
      const priceStr = window.prompt(`Everyday unit price for ${brand.trim()} ($/${formatUnitLabel(unit)}):`);
      const price = parseFloat(priceStr || "");
      if (!Number.isFinite(price) || price <= 0) return;

      const key = normalizeBrandKey(brand);
      const next = { ...state.userBaselines };
      const cur = next[slug] || {};
      next[slug] = {
        ...cur,
        brand_overrides: {
          ...(cur.brand_overrides || {}),
          [key]: Math.round(price * 10000) / 10000
        }
      };
      state.userBaselines = next;
      saveUserBaselines(state.userBaselines);
      renderPriceBook();
      renderDeals();
      showToast(`Saved ${brand.trim()} baseline override ($${price}/${formatUnitLabel(unit)}).`);
    });
  });
}

function handleExportBaselines() {
  const payload = {
    exported_at: new Date().toISOString(),
    app: "price-pantry",
    version: 1,
    user_overrides: state.userBaselines
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `price-pantry-baselines-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("Exported personal baseline overrides as JSON.");
}

async function handleImportBaselines(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const overrides = parsed?.user_overrides && typeof parsed.user_overrides === "object" ? parsed.user_overrides : parsed;
    if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
      throw new Error("Expected a JSON object of baseline overrides.");
    }
    state.userBaselines = { ...state.userBaselines, ...overrides };
    saveUserBaselines(state.userBaselines);
    renderPriceBook();
    renderDeals();
    showToast(`Imported ${Object.keys(overrides).length} baseline override(s).`);
  } catch (err) {
    showToast(`Import failed: ${err.message}`);
  } finally {
    $("import-baselines-file").value = "";
  }
}

async function handleReceiptUpload(file) {
  if (!file) return;
  const resultsEl = $("receipt-results");
  resultsEl.style.display = "block";
  resultsEl.innerHTML = `<span class="spinner"></span> Scanning receipt photo...`;

  try {
    const resp = await extractReceiptFile(file);
    if (!resp.items?.length) {
      resultsEl.innerHTML = `<div class="banner banner-amber" style="margin-top:0;"><div>${escapeHtml(resp.message)}</div></div>`;
      return;
    }

    state.lastReceiptResult = resp;
    resultsEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.5rem;flex-wrap:wrap;gap:0.5rem;">
        <strong>Found ${resp.items.length} item(s)${resp.store_name ? ` from ${escapeHtml(resp.store_name)}` : ""}</strong>
        <button type="button" class="btn btn-primary btn-sm" id="btn-apply-receipt-items">
          Save Matched Items to Personal Baselines
        </button>
      </div>
      <div style="display:flex;flex-direction:column;gap:0.4rem;">
        ${resp.items
          .map(
            (it, idx) => `
          <label style="display:flex;align-items:center;justify-content:space-between;gap:0.6rem;font-size:0.84rem;padding:0.35rem 0.5rem;background:var(--surface-subtle);border-radius:6px;">
            <span>
              <input type="checkbox" class="receipt-item-chk" data-idx="${idx}" ${it.canonical_item ? "checked" : "disabled"} />
              <strong>${escapeHtml(it.display_name)}</strong>
              ${it.brand ? `<span class="tag">${escapeHtml(it.brand)}</span>` : ""}
              ${it.canonical_item ? `<span class="mono" style="color:var(--ink-muted);">→ ${escapeHtml(it.canonical_item)}</span>` : `<span style="color:var(--ink-muted);">(no matching staple)</span>`}
            </span>
            <span class="mono">${escapeHtml(formatUnitPrice(it.unit_price, it.normalized_unit))}</span>
          </label>
        `
          )
          .join("")}
      </div>
    `;

    $("btn-apply-receipt-items")?.addEventListener("click", () => {
      const checked = Array.from(resultsEl.querySelectorAll(".receipt-item-chk:checked"));
      let applied = 0;
      const next = { ...state.userBaselines };
      for (const chk of checked) {
        const it = resp.items[Number(chk.dataset.idx)];
        if (!it || !it.canonical_item) continue;
        const cur = next[it.canonical_item] || {};
        if (it.is_store_brand || !it.brand) {
          next[it.canonical_item] = { ...cur, store_brand_baseline: it.unit_price };
        } else {
          const bk = normalizeBrandKey(it.brand);
          next[it.canonical_item] = {
            ...cur,
            name_brand_baseline: it.unit_price,
            brand_overrides: { ...(cur.brand_overrides || {}), [bk]: it.unit_price }
          };
        }
        applied += 1;
      }
      state.userBaselines = next;
      saveUserBaselines(state.userBaselines);
      renderPriceBook();
      renderDeals();
      showToast(`Updated ${applied} personal baseline(s) from receipt.`);
    });
  } catch (err) {
    resultsEl.innerHTML = `<div class="banner banner-red" style="margin-top:0;"><div>${escapeHtml(err.message)}</div></div>`;
  } finally {
    $("receipt-file-input").value = "";
  }
}

// ==================== MY DATA DRAWER ====================

async function refreshDataDrawerSummary() {
  const summary = await getStorageSummary();
  $("storage-location-desc").textContent = summary.zip
    ? `ZIP ${summary.zip} · ${summary.storesCount} cached nearby store(s)`
    : "Not set";
  $("storage-ads-desc").textContent = `${summary.adsCount} saved ad(s) · ${summary.uploadedFilesCount} uploaded flyer image(s) (${formatBytes(summary.uploadedFilesBytes)})`;
  $("storage-baselines-desc").textContent = `${summary.baselineOverridesCount} customized staple(s)`;
  $("storage-prefs-desc").textContent = `${state.prefs.brandMatters ? "Brand Matters" : "Store-Brand Compare"} · ${summary.perItemBrandOverridesCount} per-item override(s)`;
}

function openDataDrawer() {
  const backdrop = $("data-drawer-backdrop");
  backdrop.classList.add("open");
  backdrop.setAttribute("aria-hidden", "false");
  refreshDataDrawerSummary();
}

function closeDataDrawer() {
  const backdrop = $("data-drawer-backdrop");
  backdrop.classList.remove("open");
  backdrop.setAttribute("aria-hidden", "true");
}

// ==================== BOOTSTRAP ====================

async function init() {
  // 1. Automatically purge expired ads from localStorage & IndexedDB
  const { removedAds, removedFiles, activeAds } = await purgeExpiredAds();
  state.savedAds = activeAds;
  if (removedAds > 0 || removedFiles > 0) {
    showToast(`Automatically removed ${removedAds} expired ad(s) and ${removedFiles} expired flyer file(s).`);
  }

  // 2. Navigation wiring
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });
  $("brand-home-link").addEventListener("click", (e) => {
    e.preventDefault();
    switchView("deals");
  });
  $("header-zip-btn").addEventListener("click", () => {
    switchView("stores");
    $("zip-input").focus();
  });

  // 3. Intake tabs & forms
  document.querySelectorAll(".intake-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchIntakeTab(btn.dataset.intake));
  });

  $("form-extract-url").addEventListener("submit", handleUrlSubmit);
  $("form-extract-text").addEventListener("submit", handleTextSubmit);
  $("load-sample-ad-btn").addEventListener("click", handleLoadSampleAd);

  // Dropzone events
  const dz = $("flyer-dropzone");
  const fileInput = $("flyer-file-input");
  dz.addEventListener("click", () => fileInput.click());
  dz.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.click();
    }
  });
  dz.addEventListener("dragover", (e) => {
    e.preventDefault();
    dz.classList.add("dragover");
  });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    handleFlyerFiles(e.dataTransfer?.files);
  });
  fileInput.addEventListener("change", () => handleFlyerFiles(fileInput.files));

  // 4. Scoring controls
  document.querySelectorAll("[data-brand-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.prefs = { ...state.prefs, brandMatters: btn.dataset.brandMode === "true" };
      savePrefs(state.prefs);
      syncScoringControlsUI();
      renderDeals();
    });
  });

  $("chk-include-loyalty").addEventListener("change", (e) => {
    state.prefs = { ...state.prefs, includeLoyalty: e.target.checked };
    savePrefs(state.prefs);
    renderDeals();
  });

  $("chk-include-multibuy").addEventListener("change", (e) => {
    state.prefs = { ...state.prefs, includeMultiBuy: e.target.checked };
    savePrefs(state.prefs);
    renderDeals();
  });

  $("select-category-filter").addEventListener("change", (e) => {
    state.prefs = { ...state.prefs, selectedCategory: e.target.value };
    savePrefs(state.prefs);
    renderDeals();
  });

  $("select-sort-by").addEventListener("change", (e) => {
    state.prefs = { ...state.prefs, sortBy: e.target.value };
    savePrefs(state.prefs);
    renderDeals();
  });

  // 5. Stores view wiring
  $("form-find-stores").addEventListener("submit", (e) => {
    e.preventDefault();
    runStoreSearch(false);
  });
  $("btn-refresh-stores").addEventListener("click", () => runStoreSearch(true));

  // 6. Price Book wiring
  $("baseline-search-input").addEventListener("input", (e) => {
    state.baselineSearch = e.target.value;
    renderPriceBook();
  });
  $("baseline-category-select").addEventListener("change", (e) => {
    state.baselineCategory = e.target.value;
    renderPriceBook();
  });
  $("btn-export-baselines").addEventListener("click", handleExportBaselines);
  $("import-baselines-file").addEventListener("change", (e) => handleImportBaselines(e.target.files?.[0]));
  $("receipt-file-input").addEventListener("change", (e) => handleReceiptUpload(e.target.files?.[0]));
  $("btn-reset-baselines").addEventListener("click", () => {
    if (!window.confirm("Clear all your personal baseline edits and return to starter/BLS baselines?")) return;
    clearUserBaselines();
    state.userBaselines = {};
    renderPriceBook();
    renderDeals();
    showToast("Cleared personal baseline overrides.");
  });
  $("btn-refresh-bls").addEventListener("click", async () => {
    const btn = $("btn-refresh-bls");
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> Syncing...`;
    try {
      const resp = await triggerBaselinesRefresh();
      await loadBaselinesFromApi();
      showToast(`BLS/USDA sync finished: ${resp.blsUpdated} BLS item(s) updated.`);
    } catch (err) {
      showToast(`Sync failed: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = "Sync BLS / USDA";
    }
  });

  // 7. Data Drawer wiring
  $("open-data-drawer-btn").addEventListener("click", openDataDrawer);
  $("close-data-drawer-btn").addEventListener("click", closeDataDrawer);
  $("data-drawer-backdrop").addEventListener("click", (e) => {
    if (e.target === $("data-drawer-backdrop")) closeDataDrawer();
  });

  $("btn-clear-location").addEventListener("click", async () => {
    clearLocation();
    state.location = loadLocation();
    updateHeaderZipLabel();
    renderStoresView();
    await refreshDataDrawerSummary();
    showToast("Cleared saved ZIP code and nearby stores.");
  });

  $("btn-clear-ads").addEventListener("click", async () => {
    clearSavedAdsLocal();
    await clearUploadedFlyerFiles();
    state.savedAds = [];
    state.activeAdFilterId = "all";
    renderSavedAdsStrip();
    renderDeals();
    await refreshDataDrawerSummary();
    showToast("Cleared all saved weekly ads and uploaded flyer images.");
  });

  $("btn-clear-baselines").addEventListener("click", async () => {
    clearUserBaselines();
    state.userBaselines = {};
    renderPriceBook();
    renderDeals();
    await refreshDataDrawerSummary();
    showToast("Cleared personal baseline overrides.");
  });

  $("btn-clear-prefs").addEventListener("click", async () => {
    clearPrefs();
    state.prefs = { ...DEFAULT_PREFS, perItemBrandPreference: {} };
    syncScoringControlsUI();
    renderDeals();
    await refreshDataDrawerSummary();
    showToast("Reset all brand and filter preferences.");
  });

  $("btn-clear-all-data").addEventListener("click", async () => {
    if (!window.confirm("Clear ALL local Price Pantry data (ZIP, saved ads, uploaded flyer images, baselines, and preferences)?")) {
      return;
    }
    await clearAllLocalData();
    state.prefs = loadPrefs();
    state.location = loadLocation();
    state.userBaselines = loadUserBaselines();
    state.savedAds = [];
    state.activeAdFilterId = "all";
    updateHeaderZipLabel();
    syncScoringControlsUI();
    renderSavedAdsStrip();
    renderDeals();
    renderStoresView();
    renderPriceBook();
    await refreshDataDrawerSummary();
    closeDataDrawer();
    showToast("All local Price Pantry data has been cleared.");
  });

  // 8. Initial render & fetch D1 starter baselines
  updateHeaderZipLabel();
  syncScoringControlsUI();
  renderSavedAdsStrip();
  renderDeals();
  await loadBaselinesFromApi();
}

init();
