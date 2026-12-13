// Every outside system sits behind its own connector (rule 6.4). Live mode
// does not exist in this build: asking for it is refused with this reason,
// which the screen shows as it is.
export type ConnectorMode = "test" | "live";

export const LIVE_MODE_REFUSED =
  "Live mode does not exist in this build. Nothing real may leave this machine, so every connector stays in test mode.";

export class LiveModeRefused extends Error {
  constructor() {
    super(LIVE_MODE_REFUSED);
    this.name = "LiveModeRefused";
  }
}

/** Throws LiveModeRefused for anything but test mode. */
export function requireTestMode(mode: ConnectorMode | string): "test" {
  if (mode !== "test") throw new LiveModeRefused();
  return "test";
}
