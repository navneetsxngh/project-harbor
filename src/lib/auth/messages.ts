// The words people see for each sign-up rule. The database has the same rules
// (and its own copy of the refusal text for people who call Auth directly).

import type { NoAccessReason } from "./access";

export type SignupCheck = "ok" | "free_domain" | "domain_taken" | "staff_domain" | "invalid_email";

export function signupRefusal(code: SignupCheck | string): string | null {
  switch (code) {
    case "ok":
      return null;
    case "free_domain":
      return "Please sign up with your work email. Free mail addresses such as Gmail, Outlook and Yahoo are not accepted.";
    case "domain_taken":
      return "Your company already has an account. Please ask your company's Owner for an invite.";
    case "staff_domain":
      return "Staff accounts are created by a Staff admin. Please ask a Staff admin for an invite.";
    case "invalid_email":
      return "Please enter a valid email address.";
    default:
      return "This email cannot be used to sign up.";
  }
}

/** Why a confirmed login has no company or staff role. */
export function noAccessMessage(reason: NoAccessReason | string): string {
  switch (reason) {
    case "domain_taken":
      return "Your email domain already has a company on Harbor, so we could not create a new one for you. Ask your company's Owner or an Admin to invite this email address; once they do, you can join from this page.";
    case "free_domain":
      return "This login uses a free mail address. Harbor accounts need a work email.";
    case "staff_domain":
      return "Staff accounts need an invite from a Staff admin. Once a Staff admin invites this email, you can join from this page.";
    case "unconfirmed":
      return "Please confirm your email first. The confirmation email is in the local mail catcher.";
    case "invalid_email":
      return "This login does not have a valid email address.";
    default:
      return "Your account is not linked to a company yet.";
  }
}

/** The sign-up link an Owner or Admin copies for an invited colleague. */
export function inviteSignupLink(origin: string, email: string): string {
  return `${origin.replace(/\/+$/, "")}/sign-up?email=${encodeURIComponent(email)}`;
}
