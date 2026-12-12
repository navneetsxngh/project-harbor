import { redirect } from "next/navigation";
import { AuthFrame } from "@/components/AuthFrame";
import { getAccess } from "@/lib/auth/session";
import { MAIL_CATCHER_URL } from "@/lib/supabase/env";
import { SignUpForm } from "./SignUpForm";

export default async function SignUpPage({ searchParams }: { searchParams: Promise<{ email?: string }> }) {
  if ((await getAccess()).kind !== "signed_out") redirect("/home");
  const { email } = await searchParams;
  return (
    <AuthFrame title="Hire with your whole team">
      <SignUpForm initialEmail={typeof email === "string" ? email : ""} mailCatcherUrl={MAIL_CATCHER_URL} />
    </AuthFrame>
  );
}
