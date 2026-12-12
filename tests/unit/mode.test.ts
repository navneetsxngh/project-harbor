import { describe, expect, it } from "vitest";
import { APP_MODE, modeBannerText } from "@/lib/mode";

describe("app mode", () => {
  it("runs in test mode only", () => {
    expect(APP_MODE).toBe("test");
  });

  it("banner says test mode and that nothing real is sent", () => {
    const text = modeBannerText();
    expect(text).toMatch(/test mode/i);
    expect(text).toMatch(/nothing real is sent/i);
  });
});
