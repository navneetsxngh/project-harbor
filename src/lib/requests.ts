// Words for done-for-you requests (F2). The database decides every rule
// (public.create_request, public.set_request_status, ...); this only turns
// its answers into text. Nothing here says a staff alert was delivered.
import type { LucideIcon } from "lucide-react";
import { CheckCheck, Circle, CircleDot, Hourglass } from "lucide-react";
import type { Tone } from "@/components/ui";

export type RequestStatus = "new" | "in_progress" | "waiting_on_customer" | "done";
export type UpdateKind = "created" | "assigned" | "status_changed" | "message";

export const STATUS_LABELS: Record<RequestStatus, string> = {
  new: "New",
  in_progress: "In progress",
  waiting_on_customer: "Waiting on customer",
  done: "Done",
};

export function requestStatusBadge(status: RequestStatus): { tone: Tone; label: string; icon: LucideIcon } {
  switch (status) {
    case "in_progress":
      return { tone: "accent", label: STATUS_LABELS.in_progress, icon: CircleDot };
    case "waiting_on_customer":
      return { tone: "warn", label: STATUS_LABELS.waiting_on_customer, icon: Hourglass };
    case "done":
      return { tone: "success", label: STATUS_LABELS.done, icon: CheckCheck };
    default:
      return { tone: "neutral", label: STATUS_LABELS.new, icon: Circle };
  }
}

/** Where a request can go from here. Never back to New; Done is final. */
export function nextStatuses(status: RequestStatus): RequestStatus[] {
  const order: RequestStatus[] = ["in_progress", "waiting_on_customer", "done"];
  return status === "done" ? [] : order.filter((s) => s !== status);
}

export function statusLabel(s: unknown): string {
  return (STATUS_LABELS as Record<string, string>)[String(s)] ?? String(s ?? "");
}

export function updateText(u: { kind: UpdateKind; from_status: RequestStatus | null; to_status: RequestStatus | null }): string {
  switch (u.kind) {
    case "created":
      return "Sent the request";
    case "assigned":
      return "Took the request";
    case "status_changed":
      return `Moved it from ${statusLabel(u.from_status)} to ${statusLabel(u.to_status)}`;
    case "message":
      return "Wrote";
  }
}

export const ALERT_SENT_LABEL = "Sent · test mode, not delivered";

export function alertStatusLabel(status: string, mode: string | null): string {
  switch (status) {
    case "sent":
      // Only test mode exists, so an alert is never "delivered".
      return mode === "test" || !mode ? ALERT_SENT_LABEL : "Sent";
    case "sending":
      return "Sending";
    case "failed":
      return "Failed";
    default:
      return "Saved, not sent yet";
  }
}

export function requestErrorMessage(code: string | undefined, message: string | undefined): string {
  switch (code) {
    case "P0001":
    case "P0002":
    case "22023":
      return message ?? "That did not work. Try again.";
    case "42501":
      return "Your role cannot do this.";
    default:
      return "That did not work. Try again.";
  }
}
