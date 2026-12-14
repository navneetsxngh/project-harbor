// Publishes a job through the job board connector, as the signed-in user
// (never service_role). Used by the server action and by the integration
// tests with a signed-in API client.
//
// publish_job locks the job and claims its one post row with a one-time
// token; the connector runs; finish_job_post records the answer once. A
// double click or a second person gets "already published" or "in progress",
// never a second post.
import type { SupabaseClient } from "@supabase/supabase-js";
import { type PostResult, postJob } from "./connectors/job-board";
import type { JobStatus } from "./jobs";

type Claim = { outcome: "claimed" | "already_published" | "in_progress"; post_id: number | null; claim_token: string | null; mode: string | null; test_fail: boolean | null };
type RpcError = { code?: string; message: string };

export type PublishResult =
  | { ok: true; outcome: "published" | "already_published" | "in_progress"; status: JobStatus }
  | { ok: true; outcome: "failed"; status: JobStatus; error: string }
  | { ok: false; error: RpcError };

export async function runJobPublish(supabase: SupabaseClient, jobId: string, testFail = false): Promise<PublishResult> {
  const claim = await supabase.rpc("publish_job", { p_job_id: jobId, p_test_fail: testFail });
  if (claim.error) return { ok: false, error: claim.error };
  const row = (claim.data as Claim[] | null)?.[0];
  if (!row) return { ok: false, error: { message: "The job was not claimed for publishing." } };
  if (row.outcome === "already_published") return { ok: true, outcome: "already_published", status: "published" };
  if (row.outcome === "in_progress") return { ok: true, outcome: "in_progress", status: "draft" };

  let result: PostResult;
  try {
    result = await postJob({ postId: row.post_id!, mode: row.mode!, testFail: row.test_fail === true });
  } catch (e) {
    // Live mode refused (or any connector error): recorded as Failed, with the reason.
    result = { ok: false, error: e instanceof Error ? e.message : "The job board connector failed." };
  }
  const finish = await supabase.rpc("finish_job_post", {
    p_post_id: row.post_id,
    p_claim_token: row.claim_token,
    p_ok: result.ok,
    p_error: result.ok ? null : result.error,
  });
  if (finish.error) return { ok: false, error: finish.error };
  const status = finish.data as JobStatus;
  return result.ok ? { ok: true, outcome: "published", status } : { ok: true, outcome: "failed", status, error: result.error };
}
