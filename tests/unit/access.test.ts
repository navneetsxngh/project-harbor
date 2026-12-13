// Server-side permission rules for pages and actions (rule 6.2).
// The database enforces the same rules again; these decide what the server
// renders and which actions it will even try.
import { describe, expect, it } from "vitest";
import {
  type Access,
  canChangeRole,
  canEnter,
  canOpenContacts,
  invitableRoles,
} from "@/lib/auth/access";

const owner: Access = { kind: "member", userId: "u1", email: "o@acme.test", fullName: "O", companyId: "c1", companyName: "Acme", role: "owner" };
const admin: Access = { ...owner, userId: "u2", role: "admin" };
const recruiter: Access = { ...owner, userId: "u3", role: "recruiter" };
const hiringManager: Access = { ...owner, userId: "u4", role: "hiring_manager" };
const staffAdmin: Access = { kind: "staff", userId: "s1", email: "a@harbor-staff.test", fullName: "A", role: "staff_admin" };
const operator: Access = { ...staffAdmin, userId: "s2", role: "operator" };
const noAccess: Access = { kind: "no_access", userId: "x", email: "x@acme.test", reason: "domain_taken", invite: null };
const signedOut: Access = { kind: "signed_out" };

describe("canEnter", () => {
  it("lets every signed-in user reach their home page", () => {
    for (const a of [owner, admin, recruiter, hiringManager, staffAdmin, operator, noAccess]) {
      expect(canEnter(a, "home")).toBe(true);
    }
    expect(canEnter(signedOut, "home")).toBe(false);
  });

  it("opens the team page to Owner and Admin only", () => {
    expect(canEnter(owner, "team")).toBe(true);
    expect(canEnter(admin, "team")).toBe(true);
    for (const a of [recruiter, hiringManager, staffAdmin, operator, noAccess, signedOut]) {
      expect(canEnter(a, "team")).toBe(false);
    }
  });

  it("opens the staff accounts page to a Staff admin only", () => {
    expect(canEnter(staffAdmin, "staff_accounts")).toBe(true);
    for (const a of [operator, owner, admin, recruiter, hiringManager, noAccess, signedOut]) {
      expect(canEnter(a, "staff_accounts")).toBe(false);
    }
  });

  it("opens search to Owner, Admin, Recruiter and staff, never a Hiring manager", () => {
    for (const a of [owner, admin, recruiter, staffAdmin, operator]) {
      expect(canEnter(a, "search")).toBe(true);
    }
    for (const a of [hiringManager, noAccess, signedOut]) {
      expect(canEnter(a, "search")).toBe(false);
    }
  });
});

describe("usage and opening contacts (step 4)", () => {
  it("opens the usage page to Owner and Admin only", () => {
    expect(canEnter(owner, "usage")).toBe(true);
    expect(canEnter(admin, "usage")).toBe(true);
    for (const a of [recruiter, hiringManager, staffAdmin, operator, noAccess, signedOut]) {
      expect(canEnter(a, "usage")).toBe(false);
    }
  });

  it("lets Owner, Admin, Recruiter and staff open contacts, never a Hiring manager", () => {
    for (const a of [owner, admin, recruiter, staffAdmin, operator]) {
      expect(canOpenContacts(a)).toBe(true);
    }
    for (const a of [hiringManager, noAccess, signedOut]) {
      expect(canOpenContacts(a)).toBe(false);
    }
  });
});

describe("invitableRoles", () => {
  it("lets Owner and Admin invite every role except Owner", () => {
    expect(invitableRoles(owner)).toEqual(["admin", "recruiter", "hiring_manager"]);
    expect(invitableRoles(admin)).toEqual(["admin", "recruiter", "hiring_manager"]);
  });

  it("gives nobody else any role to invite", () => {
    for (const a of [recruiter, hiringManager, staffAdmin, operator, noAccess, signedOut]) {
      expect(invitableRoles(a)).toEqual([]);
    }
  });
});

describe("canChangeRole", () => {
  it("lets Owner and Admin change other non-Owner members", () => {
    expect(canChangeRole(owner, { userId: "u3", role: "recruiter" })).toBe(true);
    expect(canChangeRole(admin, { userId: "u4", role: "hiring_manager" })).toBe(true);
  });

  it("never lets anyone change the Owner's role, including an Admin", () => {
    expect(canChangeRole(admin, { userId: "u1", role: "owner" })).toBe(false);
  });

  it("never lets anyone change their own role", () => {
    expect(canChangeRole(owner, { userId: "u1", role: "owner" })).toBe(false);
    expect(canChangeRole(admin, { userId: "u2", role: "admin" })).toBe(false);
  });

  it("refuses Recruiters, Hiring managers, staff and people without access", () => {
    for (const a of [recruiter, hiringManager, staffAdmin, operator, noAccess, signedOut]) {
      expect(canChangeRole(a, { userId: "u9", role: "recruiter" })).toBe(false);
    }
  });
});
