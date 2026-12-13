// Words and money for the plan and charges (DECISIONS.md "Plan and charges").
// The database decides every rule; this only turns its answers into text.
import type { LucideIcon } from "lucide-react";
import { Ban, CircleCheck, CircleDashed, FilePen, Hourglass } from "lucide-react";
import type { Tone } from "@/components/ui";

export type ChargeStatus = "draft" | "issued" | "paid" | "void";
export type PlanStatus = "none" | "pending" | "active";

export type Charge = {
  id: string;
  company_id: string;
  kind: "plan" | "other";
  description: string;
  amount_cents: number;
  status: ChargeStatus;
  payment_mode: "test";
  created_at: string;
  issued_at: string | null;
  paid_at: string | null;
  voided_at: string | null;
  void_reason: string | null;
};

type BadgeSpec = { tone: Tone; label: string; icon: LucideIcon };

export function chargeBadge(status: ChargeStatus): BadgeSpec {
  switch (status) {
    case "draft":
      return { tone: "neutral", label: "Draft", icon: FilePen };
    case "issued":
      return { tone: "warn", label: "Issued · unpaid", icon: Hourglass };
    case "paid":
      return { tone: "success", label: "Paid", icon: CircleCheck };
    case "void":
      return { tone: "neutral", label: "Void", icon: Ban };
  }
}

export function planBadge(status: PlanStatus): BadgeSpec {
  switch (status) {
    case "active":
      return { tone: "success", label: "Plan active", icon: CircleCheck };
    case "pending":
      return { tone: "warn", label: "Waiting for payment", icon: Hourglass };
    default:
      return { tone: "neutral", label: "No plan", icon: CircleDashed };
  }
}

/** "900", "4.5", "$1,250.99" into whole cents. Null for anything else, zero or below. */
export function parseDollars(input: string): number | null {
  const s = input.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

export function chargeErrorMessage(code: string | undefined): string {
  switch (code) {
    case "42501":
      return "You are not allowed to do this. Only a Staff admin changes charges, and only the Owner starts or cancels the plan.";
    case "P0002":
      return "That charge was not found.";
    case "22023":
      return "Pick a customer that exists.";
    default:
      return "That did not work. Reload the page and try again.";
  }
}
