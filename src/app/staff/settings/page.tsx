import { ScrollText } from "lucide-react";
import { ActivityLog, type LogRow } from "@/components/ActivityLog";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { CapForm, ConnectorForm } from "@/components/settings-forms";
import { Badge, EmptyState, Notice, PageHead, Panel } from "@/components/ui";
import { requireSignedIn } from "@/lib/auth/session";
import { saveConnectorMode, saveDailyCap } from "@/lib/settings-actions";
import { capSummary, CONNECTOR_LABELS } from "@/lib/staff-console";
import { createClient } from "@/lib/supabase/server";

// Settings (F7): Staff admin only, checked here and again in the database.
// The daily cap is read from settings and saved through public.set_daily_cap
// (logged for staff). Each connector's mode goes through
// public.set_connector_mode: test is the only mode, and live is refused with
// the reason, shown as the database gives it.

export default async function StaffSettingsPage() {
  const { access, allowed } = await requireSignedIn("staff_settings");
  if (!allowed) {
    return (
      <AppShell access={access} current="/staff/settings">
        <NotAllowed what="Only a Staff admin can change settings: the daily cap and connector modes." />
      </AppShell>
    );
  }
  const supabase = await createClient();
  const [settings, connectors, overview, log] = await Promise.all([
    supabase.from("settings").select("daily_open_cap").single(),
    supabase.from("connector_settings").select("name, mode").order("name"),
    supabase.rpc("staff_overview"),
    supabase
      .from("activity_log")
      .select("id, created_at, actor_name, actor_is_staff, action, details, customer_visible")
      .eq("action", "settings.updated")
      .order("created_at", { ascending: false })
      .limit(10),
  ]);
  const cap = settings.data?.daily_open_cap ?? 0;
  const today = (overview.data as { opened_today: number }[] | null)?.[0]?.opened_today ?? 0;
  const summary = capSummary(today, cap);

  return (
    <AppShell access={access} current="/staff/settings">
      <PageHead eyebrow="Harbor staff · Staff admin" title="Settings" lead="The daily cap and the mode of each connector. Every change is logged." />

      <div className="columns">
        <Panel title="Daily cap" data-testid="settings-cap">
          <p className="muted small" data-testid="settings-cap-today">
            Now: {summary.text}.
          </p>
          <CapForm action={saveDailyCap} current={cap} />
        </Panel>

        <Panel title="Connectors" aside={<Badge tone="warn">Test mode only</Badge>} data-testid="settings-connectors">
          <Notice tone="test" title="Live mode does not exist in this build">
            <p>Every connector runs in test mode, so nothing real is sent. Choosing live is refused, with the reason.</p>
          </Notice>
          <div className="stack">
            {((connectors.data ?? []) as { name: string; mode: string }[]).map((c) => (
              <div key={c.name} className="connector-row">
                <p className="connector-name">
                  <span className="name">{CONNECTOR_LABELS[c.name] ?? c.name}</span> <Badge tone="warn">Test mode</Badge>
                </p>
                <ConnectorForm action={saveConnectorMode} name={c.name} label={CONNECTOR_LABELS[c.name] ?? c.name} mode={c.mode} />
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <Panel title="Settings history" data-testid="settings-history">
        {log.data?.length ? <ActivityLog rows={log.data as LogRow[]} /> : <EmptyState icon={ScrollText} title="No changes logged yet" />}
      </Panel>
    </AppShell>
  );
}
