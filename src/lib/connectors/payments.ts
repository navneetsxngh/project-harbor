// The payments connector (rule 6.4). No payment provider is chosen and
// nothing may cost money, so test mode is all there is: a payment link is a
// test page on this machine that says nothing is charged. Opening it changes
// nothing; only a Staff admin marks a charge paid.
import { type ConnectorMode, requireTestMode } from "./mode";

export { LIVE_MODE_REFUSED } from "./mode";

export const PAYMENT_TEST_NOTE = "Test mode · nothing is charged";

export function paymentLink(chargeId: string, mode: ConnectorMode = "test"): string {
  requireTestMode(mode);
  return `/pay/${encodeURIComponent(chargeId)}`;
}
