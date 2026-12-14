// Step 8 on the server: who reaches the staff console and settings, the words
// for the cap and the connectors, and reading the cap from a form. The
// database checks every rule again (public.set_daily_cap, public.set_connector_mode).
import { describe, expect, it } from "vitest";
import { type Access, canChangeSettings, canEnter } from "@/lib/auth/access";
import { LIVE_MODE_REFUSED } from "@/lib/connectors/mode";
import { capSummary, CONNECTOR_LABELS, parseCap, settingsErrorMessage } from "@/lib/staff-console";
import { describeLog } from "@/lib/log-text";

const owner: Access = { kind: "member", userId: "u1", email: "o@acme.test", fullName: "O", companyId: "c1", companyName: "Acme", role: "owner" };
const admin: Access = { ...owner, role: "admin" };
const recruiter: Access = { ...owner, role: "recruiter" };
const hiringManager: Access = { ...owner, role: "hiring_manager" };
const staffAdmin: Access = { kind: "staff", userId: "s1", email: "a@harbor-staff.test", fullName: "A", role: "staff_admin" };
const operator: Access = { ...staffAdmin, role: "operator" };
const signedOut: Access = { kind: "signed_out" };

describe("who reaches the staff console", () => {
  it("every staff member sees the overview and the customers; no customer does", () => {
    for (const a of [staffAdmin, operator]) expect(canEnter(a, "staff_console")).toBe(true);
    for (const a of [owner, admin, recruiter, hiringManager, signedOut]) expect(canEnter(a, "staff_console")).toBe(false);
  });
  it("only a Staff admin reaches settings", () => {
    expect(canEnter(staffAdmin, "staff_settings")).toBe(true);
    expect(canChangeSettings(staffAdmin)).toBe(true);
    for (const a of [operator, owner, admin, recruiter, hiringManager, signedOut]) {
      expect(canEnter(a, "staff_settings")).toBe(false);
      expect(canChangeSettings(a)).toBe(false);
    }
  });
});

describe("records opened today against the cap", () => {
  it("says how many are left", () => {
    expect(capSummary(50, 200)).toEqual({ opened: 50, cap: 200, left: 150, pct: 25, reached: false, text: "50 of 200 opened today · 150 left" });
  });
  it("at or above the cap, says opening has stopped and never shows a negative number", () => {
    expect(capSummary(200, 200)).toMatchObject({ left: 0, pct: 100, reached: true, text: "200 of 200 opened today · cap reached, new opens stopped" });
    expect(capSummary(210, 150)).toMatchObject({ left: 0, pct: 100, reached: true, text: "210 of 150 opened today · cap reached, new opens stopped" });
  });
});

describe("reading the cap from the form", () => {
  it("takes whole numbers only", () => {
    expect(parseCap("150")).toBe(150);
    expect(parseCap(" 75 ")).toBe(75);
    for (const bad of ["", "abc", "1.5", "-3", "0", "1e3"]) expect(parseCap(bad)).toBeNull();
  });
});

describe("connectors", () => {
  it("has a plain name for each", () => {
    expect(CONNECTOR_LABELS).toEqual({ email: "Email sending", job_board: "Job boards", payments: "Payments", staff_alerts: "Staff alerts" });
  });
  it("shows the database's reason when live is refused", () => {
    expect(settingsErrorMessage("P0001", LIVE_MODE_REFUSED)).toBe(LIVE_MODE_REFUSED);
    expect(settingsErrorMessage("42501", "x")).toBe("Only a Staff admin can change settings.");
    expect(settingsErrorMessage("22023", "The daily cap must be a whole number of at least 1.")).toBe(
      "The daily cap must be a whole number of at least 1.",
    );
  });
});

describe("describeLog for settings", () => {
  it("says which setting changed, from what to what", () => {
    expect(describeLog("settings.updated", { old: { daily_open_cap: 200 }, new: { daily_open_cap: 150 } })).toBe("Changed the daily cap from 200 to 150");
  });
});
