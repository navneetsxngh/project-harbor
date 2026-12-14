// Words for campaigns (DECISIONS.md "Campaigns"). The database decides every
// rule (public.add_to_campaign, public.start_campaign_send, ...); this only
// turns its answers into text. Nothing here says a test email was delivered.
import type { LucideIcon } from "lucide-react";
import { Ban, CircleCheck, CircleX, Clock } from "lucide-react";
import type { Tone } from "@/components/ui";

export type RecipientStatus = "queued" | "sent" | "failed" | "blocked";
export type CampaignStatus = "draft" | "sending" | "sent";

export type Preview = {
  selected: number;
  already_in: number;
  blocked: number;
  already_opened: number;
  new_opens: number;
  opens_left_today: number;
  plan_active: boolean;
};

export type AddResult = {
  status: "added" | "no_plan" | "cap_reached" | "confirm_again";
  added: number;
  blocked: number;
  new_opens: number;
  opens_left_today: number | null;
};

type BadgeSpec = { tone: Tone; label: string; icon: LucideIcon };

export const SENT_TEST_LABEL = "Sent · test mode, not delivered";

export function recipientBadge(status: RecipientStatus, mode: string | null, reason?: string | null): BadgeSpec {
  switch (status) {
    case "sent":
      // Only test mode exists, so a sent email is never "delivered".
      return { tone: "success", label: mode === "test" || !mode ? SENT_TEST_LABEL : "Sent", icon: CircleCheck };
    case "failed":
      return { tone: "danger", label: "Failed", icon: CircleX };
    case "blocked":
      return { tone: "danger", label: `Blocked · ${reason || "Do not contact"}`, icon: Ban };
    default:
      return { tone: "neutral", label: "Queued", icon: Clock };
  }
}

export function campaignBadge(status: CampaignStatus): { tone: Tone; label: string } {
  switch (status) {
    case "sent":
      return { tone: "success", label: "Sent · test mode" };
    case "sending":
      return { tone: "accent", label: "Sending" };
    default:
      return { tone: "neutral", label: "Draft" };
  }
}

function people(n: number): string {
  return `${n} ${n === 1 ? "person" : "people"}`;
}

/** What adding these people will do, before the customer confirms. */
export function previewText(p: Preview): string[] {
  const lines = [
    p.new_opens > 0
      ? `This uses ${p.new_opens} ${p.new_opens === 1 ? "record" : "records"}: ${people(p.new_opens)} your company has not opened yet ${p.new_opens === 1 ? "is" : "are"} opened now.`
      : "This uses no records.",
  ];
  if (p.already_opened > 0) lines.push(`${p.already_opened} already opened: free.`);
  if (p.blocked > 0) lines.push(`${p.blocked} Do not contact: added as Blocked, never opened, charged for or emailed.`);
  if (p.already_in > 0) lines.push(`${p.already_in} already in this campaign: not added twice.`);
  return lines;
}

/**
 * True when the add would open more new people than today's cap has left.
 * The page turns the Confirm button off; add_to_campaign still refuses it.
 */
export function passesDailyLimit(p: Preview): boolean {
  return p.new_opens > 0 && p.new_opens > p.opens_left_today;
}

export function addOutcome(r: AddResult): { ok: true; text: string } | { ok: false; title: string; text: string } {
  switch (r.status) {
    case "added": {
      const blocked = r.blocked > 0 ? ` (${r.blocked} Blocked · Do not contact)` : "";
      const records = r.new_opens > 0 ? ` Used ${r.new_opens} ${r.new_opens === 1 ? "record" : "records"}.` : " No records used.";
      return { ok: true, text: `Added ${people(r.added)}${blocked}.${records}` };
    }
    case "cap_reached": {
      const left = r.opens_left_today ?? 0;
      return {
        ok: false,
        title: "That would pass today's limit for new contacts",
        text: `Nobody was added or opened. ${left} new ${left === 1 ? "contact" : "contacts"} can still be opened today, for all customers together. Pick fewer new people, or try again after midnight US Central time.`,
      };
    }
    case "no_plan":
      return {
        ok: false,
        title: "No active plan",
        text: "Nobody was added or opened. Adding people your company has not opened yet needs an active plan.",
      };
    case "confirm_again":
      return {
        ok: false,
        title: "Please confirm again",
        text: `Nobody was added. This now needs ${r.new_opens} ${r.new_opens === 1 ? "record" : "records"}, more than you confirmed. Check the numbers and confirm again.`,
      };
  }
}

export function campaignErrorMessage(code: string | undefined, message: string | undefined): string {
  switch (code) {
    case "P0001":
      return message ?? "That did not work.";
    case "P0002":
      return message ?? "Not found.";
    case "42501":
      return "Your role cannot work on campaigns.";
    case "22023":
      return "Pick a customer first.";
    default:
      return "That did not work. Reload the page and try again.";
  }
}
