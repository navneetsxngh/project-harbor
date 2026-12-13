// What the customer sees after "Show contact" (DECISIONS.md "Opening contacts
// and the daily cap"). The database decides; these only turn its answer into
// words. Mobile numbers never reach this code: the database returns only the
// direct number.
import { describe, expect, it } from "vitest";
import {
  DNC_NOTE,
  NO_DIRECT_NUMBER,
  formatCents,
  formatPhone,
  isUuid,
  openErrorMessage,
  openOutcome,
  phoneText,
} from "@/lib/contacts";

describe("phone numbers", () => {
  it("formats a 10-digit direct number", () => {
    expect(formatPhone("2145558971")).toBe("(214) 555-8971");
  });

  it("leaves other lengths as they are", () => {
    expect(formatPhone("12345")).toBe("12345");
  });

  it("has no number when there is none", () => {
    expect(formatPhone(null)).toBeNull();
    expect(formatPhone("")).toBeNull();
  });

  it('says "No direct number available" instead of a blank', () => {
    expect(NO_DIRECT_NUMBER).toBe("No direct number available");
    expect(phoneText(null)).toBe("No direct number available");
    expect(phoneText("")).toBe("No direct number available");
    expect(phoneText("2145558971")).toBe("(214) 555-8971");
  });
});

describe("money", () => {
  it("shows cents as dollars", () => {
    expect(formatCents(0)).toBe("$0.00");
    expect(formatCents(200)).toBe("$2.00");
    expect(formatCents(12300)).toBe("$123.00");
    expect(formatCents(90000)).toBe("$900.00");
  });
});

describe("openOutcome", () => {
  it("says a new open used one record", () => {
    expect(openOutcome("opened")).toEqual({ ok: true, badge: "Opened · used 1 record" });
  });

  it("says opening again was free", () => {
    expect(openOutcome("already_opened")).toEqual({ ok: true, badge: "Already opened · free" });
  });

  it("explains no active plan, and that opened people stay free", () => {
    const o = openOutcome("no_plan");
    expect(o.ok).toBe(false);
    if (o.ok) return;
    expect(o.title).toBe("No active plan");
    expect(o.text).toContain("active plan");
    expect(o.text).toContain("already opened stay free");
  });

  it("explains the daily cap clearly, without claiming anyone was told", () => {
    const o = openOutcome("cap_reached");
    expect(o.ok).toBe(false);
    if (o.ok) return;
    expect(o.title).toBe("Today's limit for new contacts is reached");
    expect(o.text).toContain("all customers");
    expect(o.text).toContain("already opened stay free");
    expect(o.text).toContain("midnight US Central time");
    expect(`${o.title} ${o.text}`).not.toMatch(/alert|notif|sent|told|emailed/i);
  });

  it("treats anything else as an error", () => {
    const o = openOutcome("something else");
    expect(o.ok).toBe(false);
  });
});

describe("openErrorMessage", () => {
  it("turns database refusals into plain words", () => {
    expect(openErrorMessage("P0002")).toBe("This person cannot be opened. They may have no email address.");
    expect(openErrorMessage("22023")).toBe("Pick a customer first. Records are charged to the customer you work for.");
    expect(openErrorMessage("42501")).toBe("Your role cannot open contacts for this company.");
    expect(openErrorMessage(undefined)).toBe("The contact could not be opened. Try again.");
  });
});

describe("do not contact", () => {
  it("says the person will never be emailed", () => {
    expect(DNC_NOTE).toBe("Do not contact: this person will never be emailed.");
  });
});

describe("isUuid", () => {
  it("accepts ids and refuses anything else", () => {
    expect(isUuid("d8000000-0000-0000-0000-000000000001")).toBe(true);
    expect(isUuid("D8000000-0000-0000-0000-00000000000A")).toBe(true);
    for (const v of ["", "abc", "d8000000-0000-0000-0000-00000000000", "'; drop table x; --", null, undefined, 42]) {
      expect(isUuid(v)).toBe(false);
    }
  });
});
