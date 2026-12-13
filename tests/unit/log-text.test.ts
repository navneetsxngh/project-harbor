// Log sentences for step 4. The log details never hold an email or a phone
// number (the database writes only the person's id, name, title and company),
// and the sentence is built only from those.
import { describe, expect, it } from "vitest";
import { describeLog } from "@/lib/log-text";

describe("describeLog for opens and plans", () => {
  it("names the person who was opened, with their title", () => {
    expect(describeLog("contact.opened", { person_id: "x", name: "Dee Direct", title: "CFO", company_name: "D8 Co" })).toBe(
      "Opened the contact for Dee Direct, CFO",
    );
    expect(describeLog("contact.opened", { person_id: "x", name: "Dee Direct", title: null })).toBe("Opened the contact for Dee Direct");
  });

  it("describes a plan change", () => {
    expect(describeLog("plan.status_changed", { old: { plan_status: "none" }, new: { plan_status: "active" } })).toBe(
      "Plan changed from no plan to active",
    );
  });

  it("describes the daily cap for staff", () => {
    expect(describeLog("daily_cap.reached", { day: "2026-12-13", cap: 200, opened_today: 200 })).toBe(
      "Daily cap reached: 200 new contacts opened today (cap 200)",
    );
  });
});
