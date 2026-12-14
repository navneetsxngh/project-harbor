import { roleLabel } from "@/lib/auth/access";
import { formatCents } from "@/lib/contacts";
import { jobLogText } from "@/lib/jobs";
import { statusLabel } from "@/lib/requests";

// old and new are the changed values: an object for most changes, or plain
// text (a request status).
type Details = Record<string, unknown> & { old?: Record<string, unknown> | string; new?: Record<string, unknown> | string };

function part(v: Record<string, unknown> | string | undefined, key: string): unknown {
  return v && typeof v === "object" ? v[key] : undefined;
}

/** One plain sentence for an activity log row. */
export function describeLog(action: string, details: Details): string {
  const email = typeof details.email === "string" ? details.email : "";
  const role = typeof details.role === "string" ? roleLabel(details.role) : "";
  const oldRoleRaw = part(details.old, "role");
  const newRoleRaw = part(details.new, "role");
  const oldRole = typeof oldRoleRaw === "string" ? roleLabel(oldRoleRaw) : "";
  const newRole = typeof newRoleRaw === "string" ? roleLabel(newRoleRaw) : "";
  switch (action) {
    case "company.created":
      return `Created the company ${String(details.name ?? "")} (${String(details.domain ?? "")})`;
    case "company.renamed":
      return `Renamed the company from ${String(part(details.old, "name") ?? "")} to ${String(part(details.new, "name") ?? "")}`;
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
      return `Plan changed from ${planLabel(part(details.old, "plan_status"))} to ${planLabel(part(details.new, "plan_status"))}`;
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
    case "campaign.created":
      return `Created the campaign ${String(details.name ?? "")}`;
    case "campaign.recipients_added":
      return `Added ${num(details.added)} ${num(details.added) === 1 ? "person" : "people"} to ${String(details.name ?? "a campaign")} (${num(details.blocked)} blocked, ${num(details.new_opens)} ${num(details.new_opens) === 1 ? "record" : "records"} used)`;
    case "campaign.send_started":
      return `Started sending ${String(details.name ?? "a campaign")}${details.mode === "test" ? " (test mode)" : ""}`;
    case "campaign.sent":
      return `Finished ${String(details.name ?? "a campaign")}: ${num(details.sent)} sent · test mode, not delivered, ${num(details.failed)} failed, ${num(details.blocked)} blocked`;
    case "invite.email_sent":
      return `Invite email to ${email}: sent · test mode, not delivered`;
    case "invite.email_failed":
      return `Invite email to ${email}: failed${typeof details.error === "string" && details.error ? ` (${details.error})` : ""}`;
    case "settings.updated":
      return `Changed ${settingsChanges(details)}`;
    case "request.created":
      return `Sent a request: ${num(details.headcount)} × ${String(details.role_title ?? "")} in ${String(details.location ?? "")}`;
    case "request.assigned":
      return `Took the request for ${String(details.role_title ?? "")}`;
    case "request.status_changed":
      return `Moved the request for ${String(details.role_title ?? "")} from ${statusLabel(details.old)} to ${statusLabel(details.new)}`;
    case "request.message":
      return `Wrote a message on the request for ${String(details.role_title ?? "")}`;
    case "request.internal_note":
      return `Wrote an internal note on the request for ${String(details.role_title ?? "")} (staff only)`;
    case "staff_alert.sent":
      return `Staff alert for ${alertKind(details.kind)}: sent · test mode, not delivered`;
    case "staff_alert.failed":
      return `Staff alert for ${alertKind(details.kind)}: failed${typeof details.error === "string" && details.error ? ` (${details.error})` : ""}`;
    default:
      return jobLogText(action, details) ?? action;
  }
}

const SETTING_LABELS: Record<string, string> = {
  daily_open_cap: "the daily cap",
  plan_price_cents: "the plan price",
  included_records: "the records included",
  extra_record_price_cents: "the price per extra record",
};

function settingsChanges(d: Details): string {
  const after = typeof d.new === "object" && d.new ? d.new : {};
  const before = typeof d.old === "object" && d.old ? d.old : {};
  const parts = Object.keys(after).map((k) => {
    const money = k.endsWith("_cents");
    const show = (v: unknown) => (money && typeof v === "number" ? formatCents(v) : String(v ?? ""));
    return `${SETTING_LABELS[k] ?? k} from ${show(before[k])} to ${show(after[k])}`;
  });
  return parts.length ? parts.join("; ") : "settings";
}

function alertKind(v: unknown): string {
  return v === "daily_cap_reached" ? "the daily cap" : v === "request_created" ? "a new request" : String(v ?? "");
}

function planLabel(v: unknown): string {
  return v === "active" ? "active" : v === "none" ? "no plan" : v === "pending" ? "waiting for payment" : String(v ?? "");
}

function num(v: unknown): number {
  return typeof v === "number" ? v : Number(v ?? 0) || 0;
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
