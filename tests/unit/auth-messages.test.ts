// The words people see for each sign-up rule, and the invite link.
import { describe, expect, it } from "vitest";
import { inviteSignupLink, noAccessMessage, signupRefusal } from "@/lib/auth/messages";

describe("signupRefusal", () => {
  it("asks for a work email on a free mail domain", () => {
    expect(signupRefusal("free_domain")).toMatch(/work email/i);
  });

  it("tells people on a taken domain to ask their Owner for an invite", () => {
    expect(signupRefusal("domain_taken")).toMatch(/ask your company's Owner for an invite/i);
  });

  it("explains that staff accounts are invite-only", () => {
    expect(signupRefusal("staff_domain")).toMatch(/Staff admin/i);
  });

  it("allows an ok email", () => {
    expect(signupRefusal("ok")).toBeNull();
  });
});

describe("noAccessMessage", () => {
  it("explains a taken domain to someone who confirmed but has no company", () => {
    expect(noAccessMessage("domain_taken")).toMatch(/already has a company/i);
    expect(noAccessMessage("domain_taken")).toMatch(/invite/i);
  });
});

describe("inviteSignupLink", () => {
  it("links to sign-up with the email filled in and encoded", () => {
    expect(inviteSignupLink("http://127.0.0.1:3000", "rita+x@acme.test")).toBe(
      "http://127.0.0.1:3000/sign-up?email=rita%2Bx%40acme.test",
    );
  });

  it("does not double the slash when the origin ends with one", () => {
    expect(inviteSignupLink("http://localhost:3000/", "a@acme.test")).toBe(
      "http://localhost:3000/sign-up?email=a%40acme.test",
    );
  });
});
