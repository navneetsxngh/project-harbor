import { roleLabel } from "@/lib/auth/access";
import { formatCents } from "@/lib/contacts";

type Details = Record<string, unknown> & { old?: Record<string, unknown>; new?: Record<string, unknown> };

/** One plain sentence for an activity log row. */
export function describeLog(action: string, details: Details): string {
  const email = typeof details.email === "string" ? details.email : "";
  const role = typeof details.role === "string" ? roleLabel(details.role) : "";
  const oldRole = typeof details.old?.role === "string" ? roleLabel(details.old.role) : "";
  const newRole = typeof details.new?.role === "string" ? roleLabel(details.new.role) : "";
  switch (action) {
    case "company.created":
      return `Created the company ${String(details.name ?? "")} (${String(details.domain ?? "")})`;
    case "company.renamed":
      return `Renamed the company from ${String(details.old?.name ?? "")} to ${String(details.new?.name ?? "")}`;
    case "member.joined":
      return `${email} joined as ${role}${details.via === "invite" ? " (invited)" : ""}`;
    case "invite.created":
      return `Invited ${email} as ${role}`;
    case "invite.revoked":
      return `Revoked the invite for ${email}`;
    case "member.role_changed":
      return `Changed ${email} from ${oldRole} to ${newRole}`;
    case "staff.joined":
      return `${email} joined staff as ${role}`;
    case "staff.invite_created":
      return `Invited ${email} to staff as ${role}`;
    case "staff.invite_revoked":
      return `Revoked the staff invite for ${email}`;
    case "staff.role_changed":
      return `Changed ${email} from ${oldRole} to ${newRole}`;
    case "contact.opened": {
      const title = typeof details.title === "string" && details.title ? `, ${details.title}` : "";
      return `Opened the contact for ${String(details.name ?? "a person")}${title}`;
    }
    case "plan.status_changed":
      return `Plan changed from ${planLabel(details.old?.plan_status)} to ${planLabel(details.new?.plan_status)}`;
    case "daily_cap.reached":
      return `Daily cap reached: ${String(details.opened_today ?? "")} new contacts opened today (cap ${String(details.cap ?? "")})`;
    case "charge.created":
      return `Created a draft charge: ${chargeText(details)}`;
    case "charge.issued":
      return `Issued a charge: ${chargeText(details)}`;
    case "charge.paid":
      return `Marked paid: ${chargeText(details)}`;
    case "charge.voided":
      return `Voided: ${chargeText(details)}${typeof details.reason === "string" && details.reason ? ` (${details.reason})` : ""}`;
    default:
      return action;
  }
}

function planLabel(v: unknown): string {
  return v === "active" ? "active" : v === "none" ? "no plan" : v === "pending" ? "waiting for payment" : String(v ?? "");
}

function chargeText(d: Details): string {
  const amount = typeof d.amount_cents === "number" ? `, ${formatCents(d.amount_cents)}` : "";
  return `${String(d.description ?? "a charge")}${amount}`;
}

export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Chicago",
  });
}
