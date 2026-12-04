# AGENTS.md

Guidelines for human and AI contributors working on **Price Pantry**.

## Git & Pull Request Policy

- **Always create pull requests for your changes.** Work on a descriptive feature or fix branch (for example, `feat/...` or `fix/...`) and open a PR targeting `main`.
- **Never merge anything to the `main` branch without explicit approval from the repository owner.** Do not push directly to `main`, and do not run `gh pr merge` without explicit permission.
- Keep commits focused and verify tests (`npm test`) and typechecking (`npm run typecheck`) pass before opening or updating a PR.

## Platform & Architecture Constraints

Price Pantry is built to run comfortably on the **Cloudflare Workers Free Tier** with zero external paid or BYOK API keys:

1. **10 ms CPU budget per Worker request**:
   - Never add heavy JS HTML/DOM parsers (such as `cheerio`, `jsdom`, or `linkedom`). Use Cloudflare's native streaming `HTMLRewriter` (`src/lib/html-extract.ts`) for HTML extraction.
   - Keep request handlers I/O-bound and process **one URL or one image per request** (client queues multi-page flyers sequentially).
   - Serve static frontend assets (`public/`) directly through Cloudflare Workers Static Assets so static requests do not consume Worker invocations or CPU.
2. **Free-tier Cloudflare bindings only**:
   - **Workers AI** (`env.AI`) for text normalization, flyer vision extraction, and receipt parsing (within the 10k neurons/day free tier).
   - **D1 SQLite** (`env.DB`) for caching Overpass store lookups, ZIP geocoding, extracted weekly ads, and baseline price tables.
   - **Browser Rendering** (`env.BROWSER`, optional) only as a fallback when bound, always backed by aggressive D1 caching.
3. **Graceful fallbacks & local-first user data**:
   - Bot-blocked or store-picker-gated ad URLs must gracefully return a structured `fallback_required` response so the frontend guides the user to upload flyer images or paste text into the exact same normalization pipeline.
   - All user-entered data (ZIP code, saved/uploaded ads, baseline overrides, brand preferences) lives locally in `localStorage` and `IndexedDB`, with automatic expiration of ads and one-click clear controls.
4. **License**: This repository is MIT licensed (`LICENSE`).

## Quick Verification Commands

```bash
npm run typecheck
npm test
npm run db:migrate:local
npm run dev
```
