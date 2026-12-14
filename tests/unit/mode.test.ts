import { describe, expect, it } from "vitest";
import { APP_MODE, modeBannerText } from "@/lib/mode";

describe("app mode", () => {
  it("runs in test mode only", () => {
    expect(APP_MODE).toBe("test");
  });

  it("banner text says nothing real is sent", () => {
    expect(modeBannerText()).toMatch(/nothing real is sent/i);
  });

  // The banner already shows a "TEST MODE" label in front of this text,
  // so the text must not say "test mode" again ("TEST MODE Test mode: ...").
  it("banner text does not repeat the TEST MODE label", () => {
    expect(modeBannerText()).not.toMatch(/test mode/i);
  });
});
