import { describe, expect, it } from "vitest";
import { buildFallbackAdSearchUrl, isKnownStoreBrand, matchChainByUrl, matchGroceryChain } from "../src/lib/chains";

describe("grocery chain matching", () => {
  it("matches curated chains and returns weekly ad URLs", () => {
    const hyvee = matchGroceryChain("Hy-Vee", "Hy-Vee");
    expect(hyvee?.adUrl).toBe("https://www.hy-vee.com/deals/ads");
    expect(hyvee?.loyaltyProgram).toBe("Hy-Vee PERKS");

    const aldi = matchGroceryChain("ALDI", null);
    expect(aldi?.extractionHint).toBe("bot_blocked");

    const wfm = matchChainByUrl("https://www.worldfreshmarketkc.com/weekly-ads");
    expect(wfm?.extractionHint).toBe("image");
  });

  it("identifies store brands accurately", () => {
    expect(isKnownStoreBrand("Friendly Farms", "ALDI")).toBe(true);
    expect(isKnownStoreBrand("Best Choice", "Price Chopper")).toBe(true);
    expect(isKnownStoreBrand("Hy-Vee", "Hy-Vee")).toBe(true);
    expect(isKnownStoreBrand("Kraft", "Hy-Vee")).toBe(false);
    expect(isKnownStoreBrand("Kerrygold", "ALDI")).toBe(false);
  });

  it("builds fallback search link for independent stores", () => {
    const url = buildFallbackAdSearchUrl("McKeever's Market", "Kansas City", "MO");
    expect(url).toContain("duckduckgo.com/?q=");
    expect(url).toContain("weekly%20ad");
  });
});
