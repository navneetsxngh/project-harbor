// Reading the search form and page number from the URL (DECISIONS.md,
// "Seed loader and search"). The database applies the same rules again.
import { describe, expect, it } from "vitest";
import { canonicalCity, cityAfterStateChange, cityChoices, matchTitles, pageHref, parsePage, readCustomer, readSearch } from "@/lib/search";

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

// The search form lists (DECISIONS.md, "Search form lists"). The lists come
// from the database; these helpers only filter what is shown.
describe("city choices", () => {
  const cities = [
    { state: "TX", city: "Dallas" },
    { state: "TX", city: "Houston" },
    { state: "IL", city: "Chicago" },
    { state: "MO", city: "Springfield" },
    { state: "IL", city: "Springfield" },
  ];

  it("shows only the picked state's cities, by name", () => {
    expect(cityChoices(cities, "TX")).toEqual([
      { value: "Dallas", label: "Dallas" },
      { value: "Houston", label: "Houston" },
    ]);
  });

  it("shows every city with its state when no state is picked, once per name", () => {
    expect(cityChoices(cities, "")).toEqual([
      { value: "Chicago", label: "Chicago, IL" },
      { value: "Dallas", label: "Dallas, TX" },
      { value: "Houston", label: "Houston, TX" },
      { value: "Springfield", label: "Springfield, IL or MO" },
    ]);
  });

  it("shows nothing for a state with no cities", () => {
    expect(cityChoices(cities, "ZZ")).toEqual([]);
  });

  it("clears the city when the new state does not have it", () => {
    expect(cityAfterStateChange(cities, "IL", "Dallas")).toBe("");
    expect(cityAfterStateChange(cities, "TX", "Dallas")).toBe("Dallas");
    expect(cityAfterStateChange(cities, "MO", "Springfield")).toBe("Springfield");
  });

  it("keeps the city when the state goes back to any state", () => {
    expect(cityAfterStateChange(cities, "", "Dallas")).toBe("Dallas");
  });

  it("matches an old link's city to the list, ignoring case and spaces", () => {
    expect(canonicalCity(cities, "TX", " dallas ")).toBe("Dallas");
    expect(canonicalCity(cities, "", "HOUSTON")).toBe("Houston");
  });

  it("keeps an old link's city as typed when it is not in the list, so the form shows what was searched", () => {
    expect(canonicalCity(cities, "TX", "Dalas")).toBe("Dalas");
    expect(canonicalCity(cities, "IL", "Dallas")).toBe("Dallas");
    expect(canonicalCity(cities, "", "")).toBe("");
  });
});

describe("title suggestions", () => {
  const titles = ["CFO", "Chief Financial Officer", "Chief Financial Officer (CFO)", "COO", "HR Manager", "Interim CFO", "Office Manager"];

  it("shows the whole list for an empty box", () => {
    expect(matchTitles(titles, "")).toEqual(titles);
    expect(matchTitles(titles, "   ")).toEqual(titles);
  });

  it("shows titles that contain what was typed, ignoring case and extra spaces", () => {
    expect(matchTitles(titles, "cfo")).toEqual(["CFO", "Chief Financial Officer (CFO)", "Interim CFO"]);
    expect(matchTitles(titles, "chief   fin")).toEqual(["Chief Financial Officer", "Chief Financial Officer (CFO)"]);
    expect(matchTitles(titles, "manag")).toEqual(["HR Manager", "Office Manager"]);
  });

  it("treats symbols as plain text", () => {
    expect(matchTitles(titles, "(cfo")).toEqual(["Chief Financial Officer (CFO)"]);
    expect(matchTitles(titles, ".*")).toEqual([]);
  });

  it("shows nothing when nothing matches", () => {
    expect(matchTitles(titles, "astronaut")).toEqual([]);
  });
});
