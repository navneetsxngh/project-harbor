// Words and formats for opening contacts (DECISIONS.md "Opening contacts and
// the daily cap"). The database decides everything (public.open_contact);
// this only turns its answer into text. It never sees a mobile number: the
// database returns only the direct number, or none.

export const NO_DIRECT_NUMBER = "No direct number available";
export const DNC_NOTE = "Do not contact: this person will never be emailed.";

export type OpenStatus = "opened" | "already_opened" | "no_plan" | "cap_reached";

export type OpenResult = {
  status: OpenStatus;
  person_id: string;
  email: string | null;
  direct_phone: string | null;
  on_dnc: boolean;
  new_open: boolean;
};

export type Outcome = { ok: true; badge: string } | { ok: false; title: string; text: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}

export function formatPhone(digits: string | null): string | null {
  if (!digits) return null;
  if (/^\d{10}$/.test(digits)) return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  return digits;
}

export function phoneText(digits: string | null): string {
  return formatPhone(digits) ?? NO_DIRECT_NUMBER;
}

export function formatCents(cents: number): string {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });
}

export function openOutcome(status: string): Outcome {
  switch (status) {
    case "opened":
      return { ok: true, badge: "Opened · used 1 record" };
    case "already_opened":
      return { ok: true, badge: "Already opened · free" };
    case "no_plan":
      return {
        ok: false,
        title: "No active plan",
        text: "Opening a new contact needs an active plan. People your company already opened stay free to view.",
      };
    case "cap_reached":
      return {
        ok: false,
        title: "Today's limit for new contacts is reached",
        text:
          "Opening new contacts has stopped for all customers until midnight US Central time. " +
          "No record was used. People your company already opened stay free to view.",
      };
    default:
      return { ok: false, title: "Not opened", text: "The contact could not be opened. Try again." };
  }
}

export function openErrorMessage(code: string | undefined): string {
  switch (code) {
    case "P0002":
      return "This person cannot be opened. They may have no email address.";
    case "22023":
      return "Pick a customer first. Records are charged to the customer you work for.";
    case "42501":
      return "Your role cannot open contacts for this company.";
    default:
      return "The contact could not be opened. Try again.";
  }
}
