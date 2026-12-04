import { describe, expect, it } from "vitest";
import {
  detectHttpBotBlock,
  extractDateRangeFromText,
  extractFromHtmlResponse,
  normalizeFlyerImageUrl
} from "../src/lib/html-extract";
import { heuristicParseDealsFromText } from "../src/lib/ai";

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

  it("extracts Hy-Vee style single expiration dates", () => {
    expect(extractDateRangeFromText("Expires 12/5/2026 $4.98 w/ H PERKS card, 40 oz.")).toEqual({
      valid_from: null,
      valid_through: "2026-12-05"
    });
  });
});

describe("normalizeFlyerImageUrl", () => {
  it("upgrades Wix blurred LQIP thumbnails to crisp full-res JPEG", () => {
    const lqip =
      "https://static.wixstatic.com/media/1a2b3c_9f8e~mv2.png/v1/fill/w_49,h_63,al_c,q_80,blur_2/01.png";
    expect(normalizeFlyerImageUrl(lqip)).toBe(
      "https://static.wixstatic.com/media/1a2b3c_9f8e~mv2.png/v1/fit/w_1600,h_2200,q_85/flyer.jpg"
    );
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
    const summary = await extractFromHtmlResponse(
      new Response(html, { headers: { "content-type": "text/html" } }),
      "https://www.mypricechopper.com/savings/weekly-ad"
    );
    expect(summary.storePickerGated).toBe(true);
    expect(summary.botBlocked).toBe(false);
  });

  it("detects bot-verification pages", async () => {
    const html = `<!doctype html><html><head><title>Just a moment...</title></head>
      <body><p>Checking your browser before accessing aldi.us. Verify you are human.</p></body></html>`;
    const summary = await extractFromHtmlResponse(
      new Response(html),
      "https://www.aldi.us/store/aldi/flyers/view/weekly/print"
    );
    expect(summary.botBlocked).toBe(true);
  });

  it("extracts Wix wow-image flyer images, ignores logos, and upgrades blur_2 placeholders", async () => {
    const html = `<!doctype html><html><head><title>World Fresh Market Weekly Ads</title></head>
      <body>
        <img src="https://static.wixstatic.com/media/logo123~mv2.png" alt="World Fresh - Logo.png" width="120" height="40" />
        <img src="https://static.wixstatic.com/media/bg123~mv2.jpg" alt="fresh-vegetables-white-background-healthy-eating_edited.jpg" width="1600" height="400" />
        <wow-image data-image-info='{"imageData":{"uri":"abc123_flyer~mv2.png","width":1200,"height":1600,"name":"01.png"}}'>
          <img src="https://static.wixstatic.com/media/abc123_flyer~mv2.png/v1/fill/w_49,h_63,blur_2/01.png" alt="01.png" width="49" height="63" />
        </wow-image>
      </body></html>`;
    const summary = await extractFromHtmlResponse(
      new Response(html),
      "https://www.worldfreshmarketkc.com/weekly-ads"
    );
    expect(summary.flyerImageUrls[0]).toBe(
      "https://static.wixstatic.com/media/abc123_flyer~mv2.png/v1/fit/w_1600,h_2200,q_85/flyer.jpg"
    );
    expect(summary.flyerImageUrls.some((u) => u.includes("logo123"))).toBe(false);
  });

  it("extracts structured Hy-Vee deal cards and parses vertical PERKS cards", async () => {
    const html = `<!doctype html><html><head><title>Hy-Vee Deals</title></head>
      <body>
        <header><nav>Log In PERKS Coupons Lists</nav></header>
        <main>
          <div>
            <div>$5.48</div>
            <h3>Hy-Vee Peanut Butter</h3>
            <p>Expires 12/5/2026 $4.98 w/ H PERKS card, 40 oz.</p>
          </div>
          <div>
            <div>$1.68 per lb.</div>
            <h3>Navel Oranges</h3>
            <p>Expires 12/5/2026</p>
          </div>
          <div>
            <div>$0.99</div>
            <h3>Hy-Vee Pasta</h3>
            <p>Expires 12/5/2026 limit 6, 12 or 16 oz.</p>
          </div>
        </main>
      </body></html>`;
    const summary = await extractFromHtmlResponse(new Response(html), "https://www.hy-vee.com/deals/ads");
    expect(summary.priceMentionsCount).toBeGreaterThanOrEqual(3);
    expect(summary.detectedDates.valid_through).toBe("2026-12-05");

    const parsed = heuristicParseDealsFromText(summary.textContent, "Hy-Vee");
    expect(parsed.deals.length).toBe(3);

    const pb = parsed.deals.find((d) => d.canonical_item === "peanut_butter");
    expect(pb).toBeDefined();
    expect(pb?.price).toBe(4.98);
    expect(pb?.regular_price).toBe(5.48);
    expect(pb?.package_size).toBe(40);
    expect(pb?.package_unit).toBe("oz");
    expect(pb?.loyalty_required).toBe(true);

    const oranges = parsed.deals.find((d) => d.canonical_item === "oranges");
    expect(oranges?.price).toBe(1.68);
    expect(oranges?.package_unit).toBe("lb");
  });

  it("extracts embedded deals from Next.js __NEXT_DATA__ JSON scripts", async () => {
    const html = `<!doctype html><html><head><title>Grocery Deals</title></head>
      <body>
        <div id="__next"></div>
        <script id="__NEXT_DATA__" type="application/json">
          {"props":{"pageProps":{"deals":[{"title":"Kraft Shredded Cheddar","price":2.49,"size":"8 oz"},{"title":"Large Eggs","price":2.99,"size":"12 ct"}]}}}
        </script>
      </body></html>`;
    const summary = await extractFromHtmlResponse(new Response(html), "https://example.com/deals");
    expect(summary.priceMentionsCount).toBeGreaterThanOrEqual(2);
    expect(summary.textContent).toContain("Kraft Shredded Cheddar");
    expect(summary.textContent).toContain("$2.49");
  });
});
