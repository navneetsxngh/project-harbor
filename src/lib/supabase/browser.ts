"use client";
import { createBrowserClient } from "@supabase/ssr";

/**
 * Browser client with the publishable key. Sign-up and sign-in go straight
 * from the browser to Supabase Auth, so our server never sees a password.
 */
export function createClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  return createBrowserClient(url, key);
}
