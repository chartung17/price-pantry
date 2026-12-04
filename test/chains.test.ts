import { describe, expect, it } from "vitest";
import { buildFallbackAdSearchUrl, isKnownStoreBrand, matchChainByUrl, matchGroceryChain } from "../src/lib/chains";

describe("grocery chain matching", () => {
  it("matches curated chains and returns weekly ad URLs", () => {
    const kroger = matchGroceryChain("Kroger", "Kroger");
    expect(kroger?.adUrl).toBe("https://www.kroger.com/weeklyad");
    expect(kroger?.loyaltyProgram).toBe("Kroger Plus Card");

    const aldi = matchGroceryChain("ALDI", null);
    expect(aldi?.extractionHint).toBe("bot_blocked");

    const tj = matchChainByUrl("https://www.traderjoes.com/home/discover/stories/fearless-flyer");
    expect(tj?.extractionHint).toBe("html");
  });

  it("identifies store brands accurately", () => {
    expect(isKnownStoreBrand("Friendly Farms", "ALDI")).toBe(true);
    expect(isKnownStoreBrand("Great Value", "Walmart")).toBe(true);
    expect(isKnownStoreBrand("Simple Truth", "Kroger")).toBe(true);
    expect(isKnownStoreBrand("Kraft", "Kroger")).toBe(false);
    expect(isKnownStoreBrand("Kerrygold", "ALDI")).toBe(false);
  });

  it("builds fallback search link for independent stores", () => {
    const url = buildFallbackAdSearchUrl("Corner Green Grocer", "Springfield", "IL");
    expect(url).toContain("duckduckgo.com/?q=");
    expect(url).toContain("weekly%20ad");
  });
});
