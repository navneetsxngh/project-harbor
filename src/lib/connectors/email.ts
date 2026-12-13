// The email connector (rule 6.4). Every outgoing email (campaigns and
// invites) is first a row in public.email_outbox, saved with its mode and
// claimed with a one-time token. This delivers one claimed row.
//
// Test mode is the only mode: it sends nothing and never says it did. A row
// marked test_fail (the "make one email fail" choice, test mode only) fails on
// purpose, so Failed can be seen safely. Live mode is refused with the reason.
// The connector never receives an email address in test mode: it has nothing
// to send. A live connector would read the address from the outbox itself.
import { type ConnectorMode, requireTestMode } from "./mode";

export { LIVE_MODE_REFUSED } from "./mode";

export const TEST_FAIL_ERROR = "Failed on purpose (test mode). Nothing was sent.";

export type OutgoingEmail = { outboxId: number; mode: ConnectorMode | string; testFail: boolean };
export type Delivery = { ok: true; delivered: false } | { ok: false; error: string };

export async function deliverEmail(email: OutgoingEmail): Promise<Delivery> {
  requireTestMode(email.mode);
  if (email.testFail) return { ok: false, error: TEST_FAIL_ERROR };
  // Test mode: nothing leaves this machine.
  return { ok: true, delivered: false };
}
