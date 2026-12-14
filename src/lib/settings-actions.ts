"use server";
// Staff settings (F7): the daily cap and each connector's mode. Staff admin
// only, checked here and again in the database (public.set_daily_cap,
// public.set_connector_mode). Live mode does not exist: asking for it is
// refused by the database with the reason, which the screen shows as it is.

import { revalidatePath } from "next/cache";
import { canChangeSettings } from "@/lib/auth/access";
import { getAccess } from "@/lib/auth/session";
import { CONNECTOR_LABELS, parseCap, settingsErrorMessage } from "@/lib/staff-console";
import { createClient } from "@/lib/supabase/server";

export type SettingsState = { error?: { title: string; text: string }; ok?: string } | null;

function text(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
}

export async function saveDailyCap(_prev: SettingsState, form: FormData): Promise<SettingsState> {
  if (!canChangeSettings(await getAccess())) return { error: { title: "Not allowed", text: settingsErrorMessage("42501", undefined) } };
  const cap = parseCap(text(form, "cap"));
  if (cap === null) return { error: { title: "Not saved", text: "The daily cap must be a whole number of at least 1." } };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_daily_cap", { p_cap: cap });
  if (error) return { error: { title: "Not saved", text: settingsErrorMessage(error.code, error.message) } };
  revalidatePath("/", "layout");
  return { ok: `Daily cap saved: ${data as number} new contacts a day, for every customer together. It applies now, and the change is in the log.` };
}

export async function saveConnectorMode(_prev: SettingsState, form: FormData): Promise<SettingsState> {
  if (!canChangeSettings(await getAccess())) return { error: { title: "Not allowed", text: settingsErrorMessage("42501", undefined) } };
  const name = text(form, "connector");
  const mode = text(form, "mode");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_connector_mode", { p_name: name, p_mode: mode });
  if (error) {
    return { error: { title: mode === "live" ? "Live mode refused" : "Not saved", text: settingsErrorMessage(error.code, error.message) } };
  }
  revalidatePath("/staff/settings");
  return { ok: `${CONNECTOR_LABELS[name] ?? name} stays in test mode. Nothing real is sent.` };
}
