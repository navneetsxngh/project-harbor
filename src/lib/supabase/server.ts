import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { publicEnv } from "./env";

/**
 * Supabase client for server components, server actions and route handlers.
 * Uses the publishable key and the signed-in user's session, so every query
 * runs under row-level security as that user. Never the service_role key.
 */
export async function createClient() {
  const cookieStore = await cookies();
  const { url, key } = publicEnv();
  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Called from a server component, where cookies are read-only.
          // The proxy refreshes the session instead.
        }
      },
    },
  });
}
