// Step 5 words, money and permissions on the server. The database decides
// every rule again (public.start_plan, public.mark_charge_paid, ...); these
// decide what the server renders and which actions it will even try.
import { describe, expect, it } from "vitest";
import { type Access, canChangePlan, canEnter, canManageCharges } from "@/lib/auth/access";
import { chargeBadge, chargeErrorMessage, parseDollars, planBadge } from "@/lib/charges";
import { LIVE_MODE_REFUSED, paymentLink } from "@/lib/connectors/payments";
import { describeLog } from "@/lib/log-text";

const owner: Access = { kind: "member", userId: "u1", email: "o@acme.test", fullName: "O", companyId: "c1", companyName: "Acme", role: "owner" };
const admin: Access = { ...owner, userId: "u2", role: "admin" };
const recruiter: Access = { ...owner, userId: "u3", role: "recruiter" };
const hiringManager: Access = { ...owner, userId: "u4", role: "hiring_manager" };
const staffAdmin: Access = { kind: "staff", userId: "s1", email: "a@harbor-staff.test", fullName: "A", role: "staff_admin" };
const operator: Access = { ...staffAdmin, userId: "s2", role: "operator" };
const signedOut: Access = { kind: "signed_out" };

describe("who may do what with the plan and charges", () => {
  it("only the Owner starts or cancels the plan", () => {
    expect(canChangePlan(owner)).toBe(true);
    for (const a of [admin, recruiter, hiringManager, staffAdmin, operator, signedOut]) expect(canChangePlan(a)).toBe(false);
  });

  it("only a Staff admin creates, issues, voids or marks charges paid", () => {
    expect(canManageCharges(staffAdmin)).toBe(true);
    for (const a of [operator, owner, admin, recruiter, hiringManager, signedOut]) expect(canManageCharges(a)).toBe(false);
  });

  it("the staff charges page is for staff; Operators only read it", () => {
    expect(canEnter(staffAdmin, "staff_charges")).toBe(true);
    expect(canEnter(operator, "staff_charges")).toBe(true);
    for (const a of [owner, admin, recruiter, hiringManager, signedOut]) expect(canEnter(a, "staff_charges")).toBe(false);
  });

  it("a payment page is for the Owner, Admins and staff", () => {
    for (const a of [owner, admin, staffAdmin, operator]) expect(canEnter(a, "pay")).toBe(true);
    for (const a of [recruiter, hiringManager, signedOut]) expect(canEnter(a, "pay")).toBe(false);
  });
});

describe("badges", () => {
  it("words every charge status, so colour is never the only signal", () => {
    expect(chargeBadge("draft")).toMatchObject({ tone: "neutral", label: "Draft" });
    expect(chargeBadge("issued")).toMatchObject({ tone: "warn", label: "Issued · unpaid" });
    expect(chargeBadge("paid")).toMatchObject({ tone: "success", label: "Paid" });
    expect(chargeBadge("void")).toMatchObject({ tone: "neutral", label: "Void" });
  });

  it("words every plan status", () => {
    expect(planBadge("none")).toMatchObject({ tone: "neutral", label: "No plan" });
    expect(planBadge("pending")).toMatchObject({ tone: "warn", label: "Waiting for payment" });
    expect(planBadge("active")).toMatchObject({ tone: "success", label: "Plan active" });
  });
});

describe("parseDollars", () => {
  it("reads dollars and cents into whole cents", () => {
    expect(parseDollars("900")).toBe(90000);
    expect(parseDollars("4.5")).toBe(450);
    expect(parseDollars(" 2.00 ")).toBe(200);
    expect(parseDollars("$1,250.99")).toBe(125099);
  });

  it("refuses anything that is not a positive amount with at most two decimals", () => {
    for (const bad of ["", "0", "-5", "abc", "1.234", "1e3", "NaN"]) expect(parseDollars(bad)).toBeNull();
  });
});

describe("chargeErrorMessage", () => {
  it("explains refusals without leaking anything", () => {
    expect(chargeErrorMessage("42501")).toMatch(/not allowed/i);
    expect(chargeErrorMessage("P0002")).toBe("That charge was not found.");
    expect(chargeErrorMessage(undefined)).toMatch(/try again/i);
  });
});

describe("the payments connector", () => {
  it("in test mode gives a link to a test page on this machine", () => {
    expect(paymentLink("11111111-1111-4111-8111-111111111111")).toBe("/pay/11111111-1111-4111-8111-111111111111");
  });

  it("refuses live mode with the reason", () => {
    expect(() => paymentLink("11111111-1111-4111-8111-111111111111", "live")).toThrow(LIVE_MODE_REFUSED);
    expect(LIVE_MODE_REFUSED).toMatch(/live mode does not exist/i);
  });
});

describe("describeLog for charges", () => {
  const charge = { charge_id: "x", kind: "plan", description: "Harbor plan, one month", amount_cents: 90000 };
  it("says what happened to which charge and for how much", () => {
    expect(describeLog("charge.issued", charge)).toBe("Issued a charge: Harbor plan, one month, $900.00");
    expect(describeLog("charge.paid", charge)).toBe("Marked paid: Harbor plan, one month, $900.00");
    expect(describeLog("charge.voided", { ...charge, reason: "Plan cancelled before payment" })).toBe(
      "Voided: Harbor plan, one month, $900.00 (Plan cancelled before payment)",
    );
    expect(describeLog("charge.created", { ...charge, kind: "other" })).toBe("Created a draft charge: Harbor plan, one month, $900.00");
  });

  it("names the waiting plan status", () => {
    expect(describeLog("plan.status_changed", { old: { plan_status: "none" }, new: { plan_status: "pending" } })).toBe(
      "Plan changed from no plan to waiting for payment",
    );
  });
});
