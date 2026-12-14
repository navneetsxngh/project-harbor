// The job board connector (rule 6.4). Publishing a job first claims its one
// row in public.job_board_posts, saved with its mode, with a one-time token.
// This posts one claimed row.
//
// Test mode is the only mode: it posts nothing to LinkedIn and never says it
// did. A row marked test_fail (the "make this post fail" choice, test mode
// only) fails on purpose, so Failed and Try again can be seen safely. Live
// mode is refused with the reason.
import { type ConnectorMode, requireTestMode } from "./mode";

export { LIVE_MODE_REFUSED } from "./mode";

export const TEST_FAIL_ERROR = "Failed on purpose (test mode). Nothing was posted.";

export type OutgoingPost = { postId: number; mode: ConnectorMode | string; testFail: boolean };
export type PostResult = { ok: true; posted: false } | { ok: false; error: string };

export async function postJob(post: OutgoingPost): Promise<PostResult> {
  requireTestMode(post.mode);
  if (post.testFail) return { ok: false, error: TEST_FAIL_ERROR };
  // Test mode: nothing leaves this machine.
  return { ok: true, posted: false };
}
