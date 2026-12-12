import { type NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// The confirmation email links to Supabase Auth, which confirms the email (the
// database then creates the company or joins the invite) and sends the browser
// here with a one-time code. We swap it for a session. If that fails (for
// example the link was opened in another browser), the email is still
// confirmed, so we ask the person to sign in.
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(sameHost(request, "/home"));
  }
  return NextResponse.redirect(sameHost(request, "/sign-in?notice=confirmed"));
}

// Stay on the address the browser used (localhost or 127.0.0.1): the session
// cookie belongs to that host. In dev, request.url always says "localhost".
function sameHost(request: NextRequest, path: string): URL {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "");
  return new URL(path, host ? `${proto}://${host}` : request.url);
}
