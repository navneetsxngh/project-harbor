import { redirect } from "next/navigation";
import { getAccess } from "@/lib/auth/session";

export default async function IndexPage() {
  redirect((await getAccess()).kind === "signed_out" ? "/sign-in" : "/home");
}
