import { roleLabel } from "@/lib/auth/access";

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
    default:
      return action;
  }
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
