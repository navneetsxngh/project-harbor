"use server";
// Jobs (F6). Every action checks access on the server first, then calls a
// database function that checks everything again (rule 6.2). Runs as the
// signed-in user, never the service_role key. Staff act for the customer that
// owns the job; the log and the job's history mark it as staff.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { canWriteJobs } from "@/lib/auth/access";
import { getAccess } from "@/lib/auth/session";
import { isUuid } from "@/lib/contacts";
import { runJobPublish } from "@/lib/job-posting";
import { type JobFields, jobErrorMessage, parseJobForm } from "@/lib/jobs";
import { createClient } from "@/lib/supabase/server";

export type JobState = {
  error?: { title: string; text: string };
  ok?: string;
  field?: keyof JobFields;
  fields?: JobFields;
} | null;

function text(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
}

function fieldsOf(form: FormData): JobFields {
  return {
    title: text(form, "title"),
    location: text(form, "location"),
    pay_min: text(form, "pay_min"),
    pay_max: text(form, "pay_max"),
    description: text(form, "description"),
  };
}

const NOT_ALLOWED: JobState = { error: { title: "Not allowed", text: jobErrorMessage("42501", undefined) } };

export async function createJob(_prev: JobState, form: FormData): Promise<JobState> {
  const access = await getAccess();
  const fields = fieldsOf(form);
  if (!canWriteJobs(access)) return { ...NOT_ALLOWED, fields };
  const parsed = parseJobForm(fields);
  if (!parsed.ok) return { error: { title: "Not saved", text: parsed.message }, field: parsed.field, fields };
  const v = parsed.values;
  const args: Record<string, string | number> = {
    p_title: v.title,
    p_location: v.location,
    p_pay_min: v.payMin,
    p_pay_max: v.payMax,
    p_description: v.description,
  };
  if (access.kind === "staff") {
    const customer = text(form, "customer");
    if (!isUuid(customer)) return { error: { title: "Pick a customer", text: "Staff create a job for a customer: pick one first." }, fields };
    args.p_company_id = customer;
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_job", args);
  if (error) return { error: { title: "Not saved", text: jobErrorMessage(error.code, error.message) }, fields };
  revalidatePath("/jobs");
  redirect(`/jobs/${data as string}?created=1`);
}

export async function updateJob(_prev: JobState, form: FormData): Promise<JobState> {
  const fields = fieldsOf(form);
  if (!canWriteJobs(await getAccess())) return { ...NOT_ALLOWED, fields };
  const id = text(form, "job_id");
  if (!isUuid(id)) return { error: { title: "Not saved", text: "Job not found." }, fields };
  const parsed = parseJobForm(fields);
  if (!parsed.ok) return { error: { title: "Not saved", text: parsed.message }, field: parsed.field, fields };
  const v = parsed.values;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("update_job", {
    p_job_id: id,
    p_title: v.title,
    p_location: v.location,
    p_pay_min: v.payMin,
    p_pay_max: v.payMax,
    p_description: v.description,
  });
  if (error) return { error: { title: "Not saved", text: jobErrorMessage(error.code, error.message) }, fields };
  revalidatePath(`/jobs/${id}`);
  revalidatePath("/jobs");
  return { ok: data === "unchanged" ? "Nothing changed." : "Draft saved.", fields };
}

export async function publishJob(_prev: JobState, form: FormData): Promise<JobState> {
  if (!canWriteJobs(await getAccess())) return NOT_ALLOWED;
  const id = text(form, "job_id");
  if (!isUuid(id)) return { error: { title: "Not published", text: "Job not found." } };
  if (text(form, "confirm") !== "yes") return { error: { title: "Not published", text: "Confirm that you want to publish the job." } };
  const supabase = await createClient();
  const result = await runJobPublish(supabase, id, text(form, "fail_one") === "on");
  revalidatePath(`/jobs/${id}`);
  revalidatePath("/jobs");
  if (!result.ok) return { error: { title: "Not published", text: jobErrorMessage(result.error.code, result.error.message) } };
  redirect(`/jobs/${id}?publish=${result.outcome}`);
}

export async function closeJob(_prev: JobState, form: FormData): Promise<JobState> {
  if (!canWriteJobs(await getAccess())) return NOT_ALLOWED;
  const id = text(form, "job_id");
  if (!isUuid(id)) return { error: { title: "Not closed", text: "Job not found." } };
  if (text(form, "confirm") !== "yes") return { error: { title: "Not closed", text: "Confirm that you want to close the job." } };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("close_job", { p_job_id: id });
  revalidatePath(`/jobs/${id}`);
  revalidatePath("/jobs");
  if (error) return { error: { title: "Not closed", text: jobErrorMessage(error.code, error.message) } };
  redirect(`/jobs/${id}?closed=${data === "already_closed" ? "already" : "1"}`);
}
