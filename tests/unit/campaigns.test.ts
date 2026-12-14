// Step 6 on the server: the email connector in test mode, the words for each
// recipient status, the answers to adding people, and who reaches campaigns.
// The database checks every rule again (public.add_to_campaign, ...).
import { describe, expect, it } from "vitest";
import { type Access, canEnter } from "@/lib/auth/access";
import { addOutcome, passesDailyLimit, previewText, recipientBadge } from "@/lib/campaigns";
import { deliverEmail, LIVE_MODE_REFUSED, TEST_FAIL_ERROR } from "@/lib/connectors/email";
import { describeLog } from "@/lib/log-text";

const owner: Access = { kind: "member", userId: "u1", email: "o@acme.test", fullName: "O", companyId: "c1", companyName: "Acme", role: "owner" };
const admin: Access = { ...owner, role: "admin" };
const recruiter: Access = { ...owner, role: "recruiter" };
const hiringManager: Access = { ...owner, role: "hiring_manager" };
const staffAdmin: Access = { kind: "staff", userId: "s1", email: "a@harbor-staff.test", fullName: "A", role: "staff_admin" };
const operator: Access = { ...staffAdmin, role: "operator" };
const signedOut: Access = { kind: "signed_out" };

describe("the email connector", () => {
  it("in test mode sends nothing and says so", async () => {
    const r = await deliverEmail({ outboxId: 1, mode: "test", testFail: false });
    expect(r).toEqual({ ok: true, delivered: false });
  });

  it("fails one email on purpose, safely, only when the row asks for it", async () => {
    const r = await deliverEmail({ outboxId: 2, mode: "test", testFail: true });
    expect(r).toEqual({ ok: false, error: TEST_FAIL_ERROR });
    expect(TEST_FAIL_ERROR).toBe("Failed on purpose (test mode). Nothing was sent.");
  });

  it("refuses live mode with the reason", async () => {
    await expect(deliverEmail({ outboxId: 3, mode: "live", testFail: false })).rejects.toThrow(LIVE_MODE_REFUSED);
  });
});

describe("recipient badges", () => {
  it("never claims a test email was delivered", () => {
    expect(recipientBadge("sent", "test")).toMatchObject({ tone: "success", label: "Sent · test mode, not delivered" });
  });
  it("words every status, with Blocked saying why", () => {
    expect(recipientBadge("queued", null)).toMatchObject({ tone: "neutral", label: "Queued" });
    expect(recipientBadge("failed", "test")).toMatchObject({ tone: "danger", label: "Failed" });
    expect(recipientBadge("blocked", null, "Do not contact")).toMatchObject({ tone: "danger", label: "Blocked · Do not contact" });
  });
});

describe("adding people", () => {
  it("says how many records the add uses before confirming", () => {
    expect(previewText({ selected: 4, already_in: 0, blocked: 1, already_opened: 1, new_opens: 2, opens_left_today: 150, plan_active: true })).toEqual([
      "This uses 2 records: 2 people your company has not opened yet are opened now.",
      "1 already opened: free.",
      "1 Do not contact: added as Blocked, never opened, charged for or emailed.",
    ]);
    expect(previewText({ selected: 1, already_in: 1, blocked: 0, already_opened: 0, new_opens: 0, opens_left_today: 5, plan_active: false })).toEqual([
      "This uses no records.",
      "1 already in this campaign: not added twice.",
    ]);
  });

  it("explains a refusal: nobody was added or opened, and how many are left", () => {
    expect(addOutcome({ status: "cap_reached", added: 0, blocked: 0, new_opens: 3, opens_left_today: 1 })).toEqual({
      ok: false,
      title: "That would pass today's limit for new contacts",
      text: "Nobody was added or opened. 1 new contact can still be opened today, for all customers together. Pick fewer new people, or try again after midnight US Central time.",
    });
    expect(addOutcome({ status: "no_plan", added: 0, blocked: 0, new_opens: 1, opens_left_today: null })).toMatchObject({
      ok: false,
      title: "No active plan",
    });
    expect(addOutcome({ status: "confirm_again", added: 0, blocked: 0, new_opens: 2, opens_left_today: null })).toMatchObject({
      ok: false,
      title: "Please confirm again",
    });
    expect(addOutcome({ status: "added", added: 4, blocked: 1, new_opens: 2, opens_left_today: null })).toEqual({
      ok: true,
      text: "Added 4 people (1 Blocked · Do not contact). Used 2 records.",
    });
  });
});

describe("the Confirm button when an add would pass today's limit", () => {
  const base = { selected: 3, already_in: 0, blocked: 0, already_opened: 0, plan_active: true };
  it("is off when the new opens are more than the opens left today", () => {
    expect(passesDailyLimit({ ...base, new_opens: 3, opens_left_today: 2 })).toBe(true);
    expect(passesDailyLimit({ ...base, new_opens: 1, opens_left_today: 0 })).toBe(true);
  });
  it("stays on when the new opens fit, or nothing new is opened", () => {
    expect(passesDailyLimit({ ...base, new_opens: 2, opens_left_today: 2 })).toBe(false);
    expect(passesDailyLimit({ ...base, new_opens: 0, opens_left_today: 0 })).toBe(false);
  });
});

describe("who reaches campaigns", () => {
  it("Owner, Admin, Recruiter and staff; never Hiring managers", () => {
    for (const a of [owner, admin, recruiter, staffAdmin, operator]) expect(canEnter(a, "campaigns")).toBe(true);
    for (const a of [hiringManager, signedOut]) expect(canEnter(a, "campaigns")).toBe(false);
  });
});

describe("describeLog for campaigns", () => {
  it("says what happened, and never that a test email was delivered", () => {
    expect(describeLog("campaign.created", { name: "CFO outreach" })).toBe("Created the campaign CFO outreach");
    expect(describeLog("campaign.recipients_added", { name: "CFO outreach", added: 4, blocked: 1, new_opens: 2 })).toBe(
      "Added 4 people to CFO outreach (1 blocked, 2 records used)",
    );
    expect(describeLog("campaign.send_started", { name: "CFO outreach", mode: "test" })).toBe("Started sending CFO outreach (test mode)");
    expect(describeLog("campaign.sent", { name: "CFO outreach", sent: 1, failed: 1, blocked: 3, mode: "test" })).toBe(
      "Finished CFO outreach: 1 sent · test mode, not delivered, 1 failed, 3 blocked",
    );
    expect(describeLog("invite.email_sent", { email: "a@acme.test", mode: "test" })).toBe(
      "Invite email to a@acme.test: sent · test mode, not delivered",
    );
  });
});
