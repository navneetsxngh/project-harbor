// Live mode does not exist in this build. Every connector runs in test mode,
// and the app must say so on every screen without claiming anything real happened.
export const APP_MODE = "test" as const;

export type AppMode = typeof APP_MODE;

export function modeBannerText(mode: AppMode = APP_MODE): string {
  if (mode !== "test") {
    throw new Error("Only test mode exists in this build.");
  }
  // The banner puts a "TEST MODE" label in front of this text, so it does not say it again.
  return "Nothing real is sent. No email, job post or payment leaves this machine.";
}
