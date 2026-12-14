// F6 jobs: the job board connector, the words on screen and the form check
// (DECISIONS.md "Jobs: how it is built"). The database checks every rule again.
import { describe, expect, it } from "vitest";
import { canEnter, canWriteJobs, type Access } from "@/lib/auth/access";
import { LIVE_MODE_REFUSED, LiveModeRefused } from "@/lib/connectors/mode";
import { TEST_FAIL_ERROR, postJob } from "@/lib/connectors/job-board";
import {
  PUBLISHED_TEST_LABEL,
  formatPay,
  jobErrorMessage,
  jobEventText,
  jobStatusBadge,
  parseJobForm,
  postBadge,
  publishOutcome,
} from "@/lib/jobs";
import { describeLog } from "@/lib/log-text";

const member = (role: "owner" | "admin" | "recruiter" | "hiring_manager"): Access => ({
  kind: "member",
  userId: "u",
  email: "a@acme.test",
  fullName: "A",
  companyId: "c",
  companyName: "Acme",
  role,
});
const staff = (role: "staff_admin" | "operator"): Access => ({ kind: "staff", userId: "s", email: "s@harbor-staff.test", fullName: "S", role });

describe("the job board connector", () => {
  it("posts nothing in test mode and never says it did", async () => {
    expect(await postJob({ postId: 1, mode: "test", testFail: false })).toEqual({ ok: true, posted: false });
  });

  it("fails on purpose only when asked, and says nothing was posted", async () => {
    expect(await postJob({ postId: 1, mode: "test", testFail: true })).toEqual({ ok: false, error: TEST_FAIL_ERROR });
    expect(TEST_FAIL_ERROR).toBe("Failed on purpose (test mode). Nothing was posted.");
  });

  it("refuses live mode with the reason", async () => {
    await expect(postJob({ postId: 1, mode: "live", testFail: false })).rejects.toThrow(LiveModeRefused);
    await expect(postJob({ postId: 1, mode: "live", testFail: false })).rejects.toThrow(LIVE_MODE_REFUSED);
  });
});

describe("who can do what with jobs", () => {
  it("every company role and staff see jobs", () => {
    for (const r of ["owner", "admin", "recruiter", "hiring_manager"] as const) expect(canEnter(member(r), "jobs")).toBe(true);
    expect(canEnter(staff("operator"), "jobs")).toBe(true);
    expect(canEnter(staff("staff_admin"), "jobs")).toBe(true);
    expect(canEnter({ kind: "signed_out" }, "jobs")).toBe(false);
  });

  it("Owner, Admin, Recruiter and staff change jobs; Hiring managers only view", () => {
    expect(canWriteJobs(member("owner"))).toBe(true);
    expect(canWriteJobs(member("admin"))).toBe(true);
    expect(canWriteJobs(member("recruiter"))).toBe(true);
    expect(canWriteJobs(member("hiring_manager"))).toBe(false);
    expect(canWriteJobs(staff("operator"))).toBe(true);
    expect(canWriteJobs(staff("staff_admin"))).toBe(true);
  });
});

describe("words on screen", () => {
  it("a published job says test mode and not posted to LinkedIn, never live", () => {
    expect(PUBLISHED_TEST_LABEL).toBe("Published · test mode, not posted to LinkedIn");
    const b = jobStatusBadge("published");
    expect(b.label).toBe(PUBLISHED_TEST_LABEL);
    for (const s of ["draft", "published", "closed"] as const) expect(jobStatusBadge(s).label).not.toMatch(/\blive\b/i);
    expect(jobStatusBadge("draft").label).toBe("Draft");
    expect(jobStatusBadge("closed").label).toBe("Closed");
  });

  it("a failed post shows Failed and the reason", () => {
    expect(postBadge({ status: "failed", error: TEST_FAIL_ERROR, attempts: 1 })).toMatchObject({ tone: "danger", label: "Publish failed" });
    expect(postBadge({ status: "sending", error: null, attempts: 1 })).toMatchObject({ label: "Being published" });
    expect(postBadge({ status: "posted", error: null, attempts: 2 })?.label).toBe(PUBLISHED_TEST_LABEL);
  });

  it("pay is shown as a yearly range in whole dollars", () => {
    expect(formatPay(120000, 150000)).toBe("$120,000 – $150,000 a year");
    expect(formatPay(150000, 150000)).toBe("$150,000 a year");
    expect(formatPay(0, 0)).toBe("$0 a year");
  });

  it("publish outcomes are plain and never claim a real post", () => {
    expect(publishOutcome("published")).toMatchObject({ ok: true, text: expect.stringContaining("not posted to LinkedIn") });
    expect(publishOutcome("already_published")).toMatchObject({ ok: true });
    expect(publishOutcome("in_progress")).toMatchObject({ ok: false, title: "Already being published" });
    expect(publishOutcome("failed", TEST_FAIL_ERROR)).toMatchObject({ ok: false, title: "Publishing failed", text: expect.stringContaining(TEST_FAIL_ERROR) });
    for (const o of ["published", "already_published", "in_progress", "failed"] as const) {
      const r = publishOutcome(o, "x");
      expect(r.text).not.toMatch(/\blive\b/i);
    }
  });

  it("history and log rows say who and what, and never claim a real post", () => {
    expect(jobEventText("published", { mode: "test" })).toBe(PUBLISHED_TEST_LABEL);
    expect(jobEventText("publish_failed", { error: TEST_FAIL_ERROR })).toBe(`Publishing failed: ${TEST_FAIL_ERROR}`);
    expect(jobEventText("created", {})).toBe("Created the job as a draft");
    expect(jobEventText("updated", { new: { title: "CFO", pay_min: 1 } })).toBe("Edited the draft: title, lowest pay");
    expect(jobEventText("closed", { was: "published" })).toBe("Closed the job");
    expect(describeLog("job.created", { title: "CFO" })).toBe("Created the job CFO");
    expect(describeLog("job.published", { title: "CFO", mode: "test" })).toBe("Published the job CFO · test mode, not posted to LinkedIn");
    expect(describeLog("job.publish_failed", { title: "CFO", error: "x" })).toBe("Publishing the job CFO failed: x");
    expect(describeLog("job.updated", { title: "CFO", new: { location: "Dallas" } })).toBe("Edited the job CFO: location");
    expect(describeLog("job.closed", { title: "CFO" })).toBe("Closed the job CFO");
  });
});

describe("the job form, checked on the server before the database", () => {
  const ok = { title: " CFO ", location: "Dallas, TX", pay_min: "120,000", pay_max: "$150000", description: "Lead finance." };

  it("takes whole dollars with commas or a dollar sign", () => {
    expect(parseJobForm(ok)).toEqual({
      ok: true,
      values: { title: "CFO", location: "Dallas, TX", payMin: 120000, payMax: 150000, description: "Lead finance." },
    });
  });

  it("refuses a lowest pay above the highest, with the database's words", () => {
    expect(parseJobForm({ ...ok, pay_min: "200000", pay_max: "150000" })).toEqual({
      ok: false,
      field: "pay_min",
      message: "The lowest pay cannot be above the highest pay.",
    });
  });

  it("requires every field", () => {
    expect(parseJobForm({ ...ok, title: " " })).toMatchObject({ ok: false, field: "title" });
    expect(parseJobForm({ ...ok, location: "" })).toMatchObject({ ok: false, field: "location" });
    expect(parseJobForm({ ...ok, pay_min: "" })).toMatchObject({ ok: false, field: "pay_min" });
    expect(parseJobForm({ ...ok, pay_max: "" })).toMatchObject({ ok: false, field: "pay_max" });
    expect(parseJobForm({ ...ok, description: "" })).toMatchObject({ ok: false, field: "description" });
  });

  it("refuses pay that is not whole dollars, negative or too large", () => {
    for (const bad of ["12.50", "-1", "abc", "10000001", "1e6"]) {
      expect(parseJobForm({ ...ok, pay_min: bad })).toMatchObject({ ok: false, field: "pay_min" });
    }
  });

  it("turns database errors into plain words", () => {
    expect(jobErrorMessage("42501", undefined)).toBe("Your role cannot change jobs. Hiring managers can only view them.");
    expect(jobErrorMessage("P0002", "Job not found.")).toBe("Job not found.");
    expect(jobErrorMessage("22023", "The lowest pay cannot be above the highest pay.")).toBe("The lowest pay cannot be above the highest pay.");
    expect(jobErrorMessage(undefined, undefined)).toBe("That did not work. Reload the page and try again.");
  });
});
