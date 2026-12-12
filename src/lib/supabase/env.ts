// Public settings only. The service_role / secret key is never read in app code.
export function publicEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error("Supabase settings are missing. Run `npm run up`, which writes .env.local.");
  }
  return { url, key };
}

export const MAIL_CATCHER_URL = process.env.NEXT_PUBLIC_MAIL_CATCHER_URL ?? "http://127.0.0.1:54324";
