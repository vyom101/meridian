import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Brand } from "@/components/brand";
import { InvitationManager } from "@/components/admin/invitation-manager";
import { readAdminAccount } from "@/lib/admin/server";

export const metadata = { title: "Invite people" };
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const { account, admin } = await readAdminAccount();
  if (!account) redirect("/signin");
  // Non-admins get an ordinary "not found": the page doesn't advertise itself.
  if (!admin) notFound();
  return <div className="account-page">
    <header className="account-masthead"><Link href="/" aria-label="Placement home"><Brand /></Link><Link className="text-action" href={`/dashboard/${account.role}`}>Back to your workspace</Link></header>
    <main id="main"><InvitationManager defaultCollege={account.collegeName} /></main>
  </div>;
}
