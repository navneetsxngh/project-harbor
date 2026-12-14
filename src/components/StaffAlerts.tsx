import { Ban, BellRing, CircleCheck, CircleX, Clock } from "lucide-react";
import { SendAlertsForm } from "@/components/request-forms";
import { formatWhen } from "@/lib/log-text";
import { sendSavedAlerts } from "@/lib/request-actions";
import { alertStatusLabel } from "@/lib/requests";
import { createClient } from "@/lib/supabase/server";
import { Badge, EmptyState, Panel, type Tone } from "./ui";

// Staff only (row-level security returns nothing to anyone else). Every alert
// goes through the staff alert connector, which only has a test mode: a sent
// alert reads "Sent · test mode, not delivered".

type Alert = {
  id: number;
  kind: string;
  status: string;
  mode: string | null;
  error: string | null;
  details: Record<string, unknown>;
  created_at: string;
};

function alertText(a: Alert): string {
  if (a.kind === "daily_cap_reached") {
    return `Daily cap reached: ${String(a.details.opened_today ?? "")} new contacts opened today (cap ${String(a.details.cap ?? "")})`;
  }
  return `New request from ${String(a.details.company_name ?? "a customer")}: ${String(a.details.headcount ?? "")} × ${String(a.details.role_title ?? "")} in ${String(a.details.location ?? "")}`;
}

const TONES: Record<string, { tone: Tone; icon: typeof Clock }> = {
  sent: { tone: "success", icon: CircleCheck },
  failed: { tone: "danger", icon: CircleX },
  sending: { tone: "accent", icon: Clock },
  saved: { tone: "neutral", icon: Clock },
};

export async function StaffAlerts({ limit = 8 }: { limit?: number }) {
  const supabase = await createClient();
  const [list, waiting] = await Promise.all([
    supabase.from("staff_alerts").select("id, kind, status, mode, error, details, created_at").order("id", { ascending: false }).limit(limit),
    supabase.from("staff_alerts").select("id", { count: "exact", head: true }).eq("status", "saved"),
  ]);
  const alerts = (list.data ?? []) as Alert[];
  return (
    <Panel title="Staff alerts" aside={<Badge tone="warn">Test mode</Badge>} data-testid="staff-alerts">
      <p className="muted small">Sent through the staff alert connector. Test mode: nothing is delivered anywhere; alerts only show here.</p>
      {alerts.length === 0 ? (
        <EmptyState icon={BellRing} title="No alerts yet">
          New requests and the daily cap show up here.
        </EmptyState>
      ) : (
        <ul className="list-plain log">
          {alerts.map((a) => {
            const t = TONES[a.status] ?? TONES.saved;
            return (
              <li key={a.id} data-testid="staff-alert">
                <time dateTime={a.created_at}>{formatWhen(a.created_at)}</time>
                <span>
                  {alertText(a)}
                  <span className="by">
                    <Badge tone={t.tone} icon={a.status === "failed" && a.error?.includes("Interrupted") ? Ban : t.icon}>
                      {alertStatusLabel(a.status, a.mode)}
                    </Badge>
                    {a.status === "failed" && a.error ? <span className="muted small">{a.error}</span> : null}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <SendAlertsForm action={sendSavedAlerts} waiting={waiting.count ?? 0} />
    </Panel>
  );
}
