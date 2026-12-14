// Step 7 on the server: who reaches requests, the words for each status and
// update, the staff alert connector in test mode, and the log lines. The
// database checks every rule again (public.create_request, ...).
import { describe, expect, it } from "vitest";
import { type Access, canEnter, canWorkRequests, canWriteRequests } from "@/lib/auth/access";
import { deliverStaffAlert, LIVE_MODE_REFUSED } from "@/lib/connectors/staff-alerts";
import { describeLog } from "@/lib/log-text";
import { alertStatusLabel, nextStatuses, requestErrorMessage, requestStatusBadge, updateText } from "@/lib/requests";

const owner: Access = { kind: "member", userId: "u1", email: "o@acme.test", fullName: "O", companyId: "c1", companyName: "Acme", role: "owner" };
const admin: Access = { ...owner, role: "admin" };
const recruiter: Access = { ...owner, role: "recruiter" };
const hiringManager: Access = { ...owner, role: "hiring_manager" };
const staffAdmin: Access = { kind: "staff", userId: "s1", email: "a@harbor-staff.test", fullName: "A", role: "staff_admin" };
const operator: Access = { ...staffAdmin, role: "operator" };
const signedOut: Access = { kind: "signed_out" };

describe("who reaches requests", () => {
  it("every company role and staff can see requests; Hiring managers too", () => {
    for (const a of [owner, admin, recruiter, hiringManager, staffAdmin, operator]) expect(canEnter(a, "requests")).toBe(true);
    expect(canEnter(signedOut, "requests")).toBe(false);
  });
  it("Owner, Admin, Recruiter and staff send requests and messages; Hiring managers only view", () => {
    for (const a of [owner, admin, recruiter, staffAdmin, operator]) expect(canWriteRequests(a)).toBe(true);
    for (const a of [hiringManager, signedOut]) expect(canWriteRequests(a)).toBe(false);
  });
  it("only staff take requests, move them and write internal notes", () => {
    for (const a of [staffAdmin, operator]) expect(canWorkRequests(a)).toBe(true);
    for (const a of [owner, admin, recruiter, hiringManager, signedOut]) expect(canWorkRequests(a)).toBe(false);
  });
});

describe("request statuses", () => {
  it("each status has words, a tone and an icon", () => {
    expect(requestStatusBadge("new")).toMatchObject({ tone: "neutral", label: "New" });
    expect(requestStatusBadge("in_progress")).toMatchObject({ tone: "accent", label: "In progress" });
    expect(requestStatusBadge("waiting_on_customer")).toMatchObject({ tone: "warn", label: "Waiting on customer" });
    expect(requestStatusBadge("done")).toMatchObject({ tone: "success", label: "Done" });
    for (const s of ["new", "in_progress", "waiting_on_customer", "done"] as const) expect(requestStatusBadge(s).icon).toBeTruthy();
  });
  it("a request moves forward to the other statuses, never back to New, and Done is final", () => {
    expect(nextStatuses("new")).toEqual(["in_progress", "waiting_on_customer", "done"]);
    expect(nextStatuses("in_progress")).toEqual(["waiting_on_customer", "done"]);
    expect(nextStatuses("waiting_on_customer")).toEqual(["in_progress", "done"]);
    expect(nextStatuses("done")).toEqual([]);
  });
});

describe("what happened on a request", () => {
  it("says who did what, in words", () => {
    expect(updateText({ kind: "created", from_status: null, to_status: null })).toBe("Sent the request");
    expect(updateText({ kind: "assigned", from_status: null, to_status: null })).toBe("Took the request");
    expect(updateText({ kind: "status_changed", from_status: "new", to_status: "in_progress" })).toBe("Moved it from New to In progress");
    expect(updateText({ kind: "message", from_status: null, to_status: null })).toBe("Wrote");
  });
});

describe("the staff alert connector", () => {
  it("in test mode delivers nothing and says so", async () => {
    expect(await deliverStaffAlert({ alertId: 1, kind: "request_created", mode: "test" })).toEqual({ ok: true, delivered: false });
  });
  it("refuses live mode with the reason", async () => {
    await expect(deliverStaffAlert({ alertId: 1, kind: "request_created", mode: "live" })).rejects.toThrow(LIVE_MODE_REFUSED);
  });
  it("never says an alert was really delivered", () => {
    expect(alertStatusLabel("sent", "test")).toBe("Sent · test mode, not delivered");
    expect(alertStatusLabel("saved", "test")).toBe("Saved, not sent yet");
    expect(alertStatusLabel("sending", "test")).toBe("Sending");
    expect(alertStatusLabel("failed", "test")).toBe("Failed");
  });
});

describe("request errors", () => {
  it("passes the database's own words for refusals people can act on", () => {
    expect(requestErrorMessage("P0001", "Operator One already took this request.")).toBe("Operator One already took this request.");
    expect(requestErrorMessage("22023", "Write the location.")).toBe("Write the location.");
    expect(requestErrorMessage("P0002", "Request not found.")).toBe("Request not found.");
  });
  it("says plainly when the role is not allowed", () => {
    expect(requestErrorMessage("42501", "anything")).toBe("Your role cannot do this.");
    expect(requestErrorMessage(undefined, undefined)).toBe("That did not work. Try again.");
  });
});

describe("describeLog for requests and alerts", () => {
  it("says what happened, and never shows an internal note", () => {
    expect(describeLog("request.created", { role_title: "CFO", location: "Dallas, TX", headcount: 2 })).toBe(
      "Sent a request: 2 × CFO in Dallas, TX",
    );
    expect(describeLog("request.assigned", { role_title: "CFO", assigned_name: "Olly Operator" })).toBe("Took the request for CFO");
    expect(describeLog("request.status_changed", { role_title: "CFO", old: "new", new: "in_progress" })).toBe(
      "Moved the request for CFO from New to In progress",
    );
    expect(describeLog("request.message", { role_title: "CFO" })).toBe("Wrote a message on the request for CFO");
    expect(describeLog("request.internal_note", { role_title: "CFO" })).toBe("Wrote an internal note on the request for CFO (staff only)");
    expect(describeLog("staff_alert.sent", { kind: "request_created", mode: "test" })).toBe(
      "Staff alert for a new request: sent · test mode, not delivered",
    );
    expect(describeLog("staff_alert.failed", { kind: "daily_cap_reached", error: "x" })).toBe("Staff alert for the daily cap: failed (x)");
  });
});
