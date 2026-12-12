import { redirect } from "next/navigation";
import { AuthFrame } from "@/components/AuthFrame";
import { getAccess } from "@/lib/auth/session";
import { MAIL_CATCHER_URL } from "@/lib/supabase/env";
import { SignInForm } from "./SignInForm";

const NOTICES: Record<string, string> = {
  confirmed: "Email confirmed. Sign in to continue.",
};

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  if ((await getAccess()).kind !== "signed_out") redirect("/home");
  const { notice } = await searchParams;
  return (
    <AuthFrame title="Welcome back">
      <SignInForm notice={notice ? NOTICES[notice] ?? null : null} mailCatcherUrl={MAIL_CATCHER_URL} />
    </AuthFrame>
  );
}
