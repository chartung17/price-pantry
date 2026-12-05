# Price Pantry

**Price Pantry** helps you spot genuinely good deals in grocery weekly ads by normalizing promotional prices into unit prices (`$/oz`, `$/lb`, `$/fl oz`, `$/ct`) and comparing them against everyday store-brand and name-brand baselines.

Designed from the ground up to run on the **Cloudflare Workers Free Tier** with **zero paid or BYOK external API keys**.

---

## Core Features (v1)

1. **Nearby Grocery Stores by ZIP Code**
   - Resolves 5-digit US ZIP codes via Zippopotam.us and queries OpenStreetMap's **Overpass API** (`shop=supermarket`, `shop=grocery`), aggressively cached in **Cloudflare D1**.
   - Includes a curated mapping of major US chains to their weekly ad URLs (`src/lib/chains.ts`) plus fallback DuckDuckGo weekly ad search links for independent grocers.
2. **Weekly Ad Extraction (URL + Seamless Fallback)**
   - Streams HTML using Cloudflare's native **`HTMLRewriter`** (zero heavy JS DOM parser, staying comfortably under the 10 ms Free CPU cap).
   - Uses **Workers AI** (free 10k neurons/day) for text deal extraction, image-based flyer vision extraction (including Wix flyers), and receipt scanning.
   - Gracefully detects bot-blocked pages and store-picker gates and hands off directly to **Upload Flyer Screenshots** or **Paste Ad Text** through the exact same normalization pipeline.
   - Processes **one URL or one flyer image per request** to stay fast within Workers Free limits.
3. **Layered Price Baselines**
   - Ships with a pre-seeded starter price book of ~59 common grocery staples plus brand-specific overrides (`Kraft`, `Kerrygold`, `Chobani`, `Rao's`, `Tide`, etc.) in D1.
   - Includes a weekly **Cron Trigger** (`0 9 * * 3`) and `POST /api/baselines/refresh` endpoint (`src/lib/baselines-refresh.ts`) to pull free **BLS CPI Average Retail Food Prices** and **USDA AMS** retail feature feeds directly into D1.
   - Supports personal `localStorage` overrides with **JSON Import / Export** and **Receipt Photo Scanning** via Workers AI vision.
4. **Unit-Price Deal Scoring & "Brand Matters" Toggle**
   - Global toggle between **Compare to Cheapest / Store Brand** (exposes pricey name-brand "sales" that still cost more than everyday store brand) and **Brand Matters** (compares against name-brand or brand-specific baselines).
   - Per-item brand override toggle on any name-brand deal, plus toggles for **Loyalty Card** (`PERKS / Plus Card`) and **Multi-Buy** (`2/$5, 3/$10`) deals.
5. **Local-First User Storage & Auto-Expiration**
   - User-entered ZIP codes, preferences, baseline overrides, and extracted ads live in `localStorage`; uploaded flyer images live in `IndexedDB`.
   - Ads automatically expire and delete after their detected end date (`valid_through`), or 7 days after upload if no end date was found.
   - Includes a **My Data** drawer with granular and one-click **Clear All Local Data** controls.

---

## Architecture & File Layout

```text
price-pantry/
├── AGENTS.md                        # Contributor & PR-only policy + Workers Free constraints
├── LICENSE                          # MIT License
├── wrangler.jsonc                   # Cloudflare Worker config (Assets, D1, AI, Cron Trigger)
├── migrations/
│   ├── 0001_initial_schema.sql      # D1 tables (caches, baselines, brand overrides, refresh log)
│   └── 0002_seed_baselines.sql      # Starter price book (~59 staples + BLS/USDA series + brands)
├── src/
│   ├── index.ts                     # Lightweight /api/* router, Static Assets fallback, Cron handler
│   ├── types.ts                     # Shared TypeScript interfaces & Worker Env bindings
│   ├── lib/
│   │   ├── ai.ts                    # Workers AI text/vision/receipt prompts + local heuristic fallback
│   │   ├── baselines-refresh.ts     # BLS CPI v1 & USDA AMS refresh logic (Cron & API)
│   │   ├── chains.ts                # Curated grocery chain ad URLs & store-brand detector
│   │   ├── html-extract.ts          # Streaming HTMLRewriter extractor + bot/store-picker detector
│   │   ├── http.ts                  # JSON responses, CORS, SHA-256, SSRF-safe URL validation
│   │   ├── overpass.ts              # ZIP geocoding + Overpass store lookup + D1 cache
│   │   ├── scoring.ts               # Layered baseline resolution, Brand Matters & verdict tiers
│   │   └── units.ts                 # Package size parser, multi-buy math, unit conversion
│   └── routes/
│       ├── ads.ts                   # /api/ads/extract-url, /extract-image, /extract-text, /sample
│       ├── baselines.ts             # /api/baselines, /api/baselines/refresh
│       ├── receipts.ts              # /api/receipts/extract
│       └── stores.ts                # /api/stores?zip=...
├── public/                          # Static frontend served directly by Cloudflare Assets
│   ├── index.html                   # Semantic HTML5 app shell
│   ├── favicon.svg                  # Price Pantry mark
│   ├── styles/main.css              # Vanilla CSS editorial market design system
│   └── js/
│       ├── api.js                   # /api/* fetch wrappers
│       ├── app.js                   # UI views, ad queue, Price Book, receipt modal, My Data drawer
│       ├── scoring-client.js        # Instant client-side unit-price scoring
│       └── storage.js               # localStorage + IndexedDB manager with auto-expiration
└── test/                            # Vitest unit & Worker route tests
```

---

## Local Development

### Prerequisites
- Node.js 20+ (tested on Node 22)
- npm

### 1. Install dependencies & apply local D1 migrations

```bash
npm install
npm run db:migrate:local
```

### 2. Run the local Worker + static frontend

```bash
npm run dev
```

Open the local URL printed by Wrangler (typically `http://localhost:8787`).

> **Note on Workers AI in local dev:**
> - Plain `npm run dev` runs completely offline with a local D1 SQLite database and a fast **local heuristic parser** for pasted text/HTML + the built-in **Load Sample Weekly Ad** button.
> - To test real **Workers AI** (including flyer screenshot & receipt vision models) during local development, sign in with `npx wrangler login` and run:
>   ```bash
>   npm run dev:remote
>   ```

### 3. Run typecheck & tests

```bash
npm run typecheck
npm test
```

### 4. Optional: Test the weekly BLS / USDA baseline refresh locally

Click **Sync BLS / USDA** in the **Price Book** tab (which calls `POST /api/baselines/refresh`), or test the Cron Trigger directly with Wrangler:

```bash
npx wrangler dev --test-scheduled
curl "http://localhost:8787/__scheduled?cron=0+9+*+*+3"
```

---

## Free-Tier Cloudflare Deployment

Price Pantry runs cleanly on a free Cloudflare account (`workers.dev` subdomain, D1 Free, Workers AI 10k neurons/day, and Workers Static Assets).

### 1. Log in to Cloudflare

```bash
npx wrangler login
```

### 2. Create the D1 database

```bash
npx wrangler d1 create price-pantry-db
```

Copy the returned `database_id` into `wrangler.jsonc` under `d1_databases[0].database_id`.

### 3. Apply D1 schema & starter price book migrations remotely

```bash
npm run db:migrate:remote
```

### 4. Deploy the Worker & Static Assets

```bash
npm run deploy
```

Wrangler will upload `public/` to Cloudflare Workers Static Assets (so static HTML/CSS/JS requests don't consume Worker CPU or invocations), deploy `src/index.ts`, attach D1 + Workers AI, and register the weekly Wednesday Cron Trigger (`0 9 * * 3`) to refresh BLS CPI / USDA AMS retail baselines.

### Automatic Deployments via GitHub Actions

`.github/workflows/ci.yml` runs the full CI verification suite first (`verify`), and once it passes on `main`, runs the `deploy` job to apply any pending remote D1 migrations and deploy the Worker (also supports manual runs via **Actions → CI → Run workflow**).

To enable it in your GitHub repository:

1. Create your D1 database (`npx wrangler d1 create price-pantry-db`) and replace the placeholder `database_id` in `wrangler.jsonc`.
2. In the Cloudflare dashboard (**My Profile → API Tokens → Create Token**), create an API token with:
   - **Account → Cloudflare Workers Scripts → Edit**
   - **Account → D1 → Edit**
   - **Account → Account Settings → Read**
3. In GitHub (**Settings → Secrets and variables → Actions**), add two repository secrets:
   - `CLOUDFLARE_API_TOKEN` — the API token from step 2
   - `CLOUDFLARE_ACCOUNT_ID` — your Cloudflare Account ID (visible in the Workers & Pages dashboard sidebar)

### Cloudflare Browser Run (Dynamic JS Weekly Ads)

The `BROWSER` binding in `wrangler.jsonc` is enabled by default using Cloudflare **Browser Run** (`env.BROWSER.quickAction("snapshot")`), which includes **10 minutes/day of headless Chromium on the Workers Free plan** with zero overage charges. Whenever a store's weekly ad URL returns an empty client-rendered JS shell, the Worker automatically renders it in headless Chrome (extracting rendered Markdown, post-JS flyer images, or a viewport screenshot for Workers AI Vision) and caches the parsed deals in D1 for 24 hours.

---

## License

MIT — see [LICENSE](./LICENSE).