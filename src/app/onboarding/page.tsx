import Link from "next/link";
import { redirect } from "next/navigation";
import { Brand } from "@/components/brand";
import { readCurrentAccount } from "@/lib/auth/server";
import { ProfileEditor } from "@/components/workspace/profile-editor";

export const metadata = { title: "Your profile" };

export default async function OnboardingPage() {
  const account = await readCurrentAccount();
  if (!account) redirect("/signin");
  if (account.role !== "student") redirect("/dashboard/" + account.role);
  return <div className="account-page"><header className="account-masthead"><Link href="/" aria-label="Placement home"><Brand /></Link><form action="/api/auth/logout" method="post"><button className="text-action" type="submit">Sign out</button></form></header><main id="main" className="profile-editor-page"><div className="profile-editor-intro"><h1>YOUR STORY.<br />IN YOUR WORDS.</h1><p>Add the evidence behind your next move. Your profile gives the resume agent real experience to work with.</p></div><ProfileEditor /></main></div>;
}
