// Reading the search form and page number from the URL (DECISIONS.md,
// "Seed loader and search"). The database applies the same rules again.
import { describe, expect, it } from "vitest";
import { pageHref, parsePage, readCustomer, readSearch } from "@/lib/search";

describe("parsePage", () => {
  it("reads a normal page number", () => {
    expect(parsePage("3")).toBe(3);
  });

  it("treats zero, negative, text, decimals and missing as page 1", () => {
    for (const v of ["0", "-4", "abc", "", undefined, "2.5", "1e3", " "]) {
      expect(parsePage(v)).toBe(1);
    }
  });

  it("takes the first value when the page is repeated in the URL", () => {
    expect(parsePage(["2", "5"])).toBe(2);
  });

  it("keeps a huge page number inside a safe integer range", () => {
    expect(parsePage("99999999999999999999")).toBe(1_000_000);
  });
});

describe("readSearch", () => {
  it("trims the fields and reports whether anything was asked", () => {
    expect(readSearch({ title: "  CFO ", city: " Dallas", state: "TX" })).toEqual({
      title: "CFO",
      city: "Dallas",
      state: "TX",
      page: 1,
      asked: true,
    });
    expect(readSearch({}).asked).toBe(false);
    expect(readSearch({ title: "   " }).asked).toBe(false);
  });

  it("keeps % and _ as typed, so the database can treat them literally", () => {
    expect(readSearch({ title: "%", city: "_" })).toMatchObject({ title: "%", city: "_", asked: true });
  });

  it("cuts very long input to 100 characters", () => {
    expect(readSearch({ title: "x".repeat(500) }).title).toHaveLength(100);
  });
});

describe("pageHref", () => {
  it("keeps the search and sets the page", () => {
    expect(pageHref({ title: "CFO", city: "", state: "TX" }, 2)).toBe("/search?title=CFO&state=TX&page=2");
  });

  it("encodes symbols safely", () => {
    expect(pageHref({ title: "a&b %", city: "", state: "" }, 1)).toBe("/search?title=a%26b+%25&page=1");
  });
});

describe("the customer staff work for (step 4)", () => {
  it("keeps a customer id and drops anything that is not an id", () => {
    expect(readCustomer({ customer: "00000000-0000-0000-0000-0000000000a8" })).toBe("00000000-0000-0000-0000-0000000000a8");
    for (const v of ["", "acme", "1 or 1=1", undefined]) expect(readCustomer({ customer: v })).toBe("");
    expect(readCustomer({ customer: ["00000000-0000-0000-0000-0000000000a8", "x"] })).toBe("00000000-0000-0000-0000-0000000000a8");
  });

  it("keeps the customer when moving between pages", () => {
    expect(pageHref({ title: "CFO", city: "", state: "" }, 2, "00000000-0000-0000-0000-0000000000a8")).toBe(
      "/search?title=CFO&customer=00000000-0000-0000-0000-0000000000a8&page=2",
    );
  });
});
