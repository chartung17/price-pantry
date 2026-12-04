import { describe, expect, it } from "vitest";
import { detectHttpBotBlock, extractDateRangeFromText, extractFromHtmlResponse } from "../src/lib/html-extract";

describe("extractDateRangeFromText", () => {
  it("extracts month-name date ranges", () => {
    expect(extractDateRangeFromText("Weekly Ad Valid Dec 4 - Dec 10, 2026")).toEqual({
      valid_from: "2026-12-04",
      valid_through: "2026-12-10"
    });
  });

  it("extracts slash date ranges", () => {
    expect(extractDateRangeFromText("Prices good 12/4/26 thru 12/10/26")).toEqual({
      valid_from: "2026-12-04",
      valid_through: "2026-12-10"
    });
  });
});

describe("detectHttpBotBlock", () => {
  it("detects 403/429/503 and cf-mitigated challenge headers", () => {
    expect(detectHttpBotBlock(403, new Headers())).toBe("bot_blocked");
    expect(detectHttpBotBlock(503, new Headers())).toBe("bot_blocked");
    expect(detectHttpBotBlock(200, new Headers({ "cf-mitigated": "challenge" }))).toBe("bot_blocked");
    expect(detectHttpBotBlock(200, new Headers())).toBeNull();
  });
});

describe("extractFromHtmlResponse", () => {
  it("detects store-picker gated pages like Price Chopper", async () => {
    const html = `<!doctype html><html><head><title>Price Chopper Weekly Ad</title></head>
      <body><h1>Please select a store to view your local weekly ad</h1><button>Choose your store</button></body></html>`;
    const summary = await extractFromHtmlResponse(new Response(html, { headers: { "content-type": "text/html" } }), "https://www.mypricechopper.com/savings/weekly-ad");
    expect(summary.storePickerGated).toBe(true);
    expect(summary.botBlocked).toBe(false);
  });

  it("detects bot-verification pages", async () => {
    const html = `<!doctype html><html><head><title>Just a moment...</title></head>
      <body><p>Checking your browser before accessing aldi.us. Verify you are human.</p></body></html>`;
    const summary = await extractFromHtmlResponse(new Response(html), "https://www.aldi.us/store/aldi/flyers/view/weekly/print");
    expect(summary.botBlocked).toBe(true);
  });

  it("prioritizes Wix flyer images and ignores small logos", async () => {
    const html = `<!doctype html><html><head><title>World Fresh Market Weekly Ads</title></head>
      <body>
        <img src="/assets/logo.png" alt="store logo" width="120" height="40" />
        <img src="https://static.wixstatic.com/media/abc123_weekly_flyer_page1.jpg" alt="Weekly Ad Page 1" width="1080" height="1400" />
        <img src="https://static.wixstatic.com/media/abc123_weekly_flyer_page2.jpg" alt="Weekly Ad Page 2" width="1080" height="1400" />
      </body></html>`;
    const summary = await extractFromHtmlResponse(new Response(html), "https://www.worldfreshmarketkc.com/weekly-ads");
    expect(summary.flyerImageUrls[0]).toContain("weekly_flyer_page1.jpg");
    expect(summary.flyerImageUrls).toHaveLength(2);
  });

  it("extracts structured Hy-Vee deal cards and price mentions", async () => {
    const html = `<!doctype html><html><head><title>Hy-Vee Weekly Ad</title></head>
      <body>
        <p>Valid Dec 4 - Dec 10, 2026</p>
        <article><h3>Hy-Vee Boneless Chicken Breast</h3><p>$1.99/lb with Hy-Vee PERKS Reg. $3.79</p></article>
        <article><h3>Kraft Shredded Cheddar 8 oz</h3><p>2/$5</p></article>
      </body></html>`;
    const summary = await extractFromHtmlResponse(new Response(html), "https://www.hy-vee.com/deals/ads");
    expect(summary.priceMentionsCount).toBeGreaterThanOrEqual(2);
    expect(summary.detectedDates.valid_through).toBe("2026-12-10");
    expect(summary.textContent).toContain("Hy-Vee Boneless Chicken Breast");
  });
});
