import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import { Brand } from "@/components/brand";
import { authConfiguration, readCurrentAccount } from "@/lib/auth/server";

export const metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ error?: string; invite?: string }> }) {
  const params = await searchParams;
  const config = authConfiguration();
  const invite = params.invite && /^[A-Za-z0-9_-]{43}$/.test(params.invite) ? params.invite : undefined;
  let account = null;
  let sessionUnavailable = false;
  if (config.ready && !params.error && !invite) {
    try { account = await readCurrentAccount(); } catch { sessionUnavailable = true; }
  }
  if (account) redirect(account.profileComplete ? "/dashboard/" + account.role : "/onboarding");
  const signInHref = "/api/auth/google" + (invite ? "?invite=" + encodeURIComponent(invite) : "");
  return <div className="account-page">
    <header className="account-masthead"><Link href="/" aria-label="Placement home"><Brand /></Link><Link href="/" className="text-action">Back to Placement<ArrowUpRight aria-hidden="true" /></Link></header>
    <main id="main" className="account-layout">
      <section className="account-introduction"><h1>MAKE IT<br />YOURS.</h1><p>Your applications, your work, your next move. Start with an account that belongs to you.</p><div className="account-trust"><ShieldCheck aria-hidden="true" /><p>Google verifies your identity. Signing in does not give Placement access to your inbox.</p></div></section>
      <section className="account-panel" aria-labelledby="signin-title"><h2 id="signin-title">Your placement starts here.</h2><p>Students can create an account with Google. Placement teams and company representatives need an invitation from an administrator.</p>
        {invite && <p className="form-notice">Sign in with the email address your invitation was issued to.</p>}
        {(params.error || sessionUnavailable) && <p className="form-error" role="alert">Sign-in could not be completed. Try again with your Google account. If you were invited, use the original invitation link and its email address.</p>}
        {config.ready ? <a href={signInHref} className="primary-button account-signin">Continue with Google<ArrowUpRight aria-hidden="true" /></a> : <div className="setup-notice"><h3>Placement is being set up.</h3><p>An administrator needs to connect the database and Google sign-in before accounts can be created.</p><details><summary>Administrator setup</summary><p>Configure the following server settings and apply the database migrations:</p><ul>{config.missing.map((key) => <li key={key}><code>{key}</code></li>)}</ul><p>The setup guide is in <code>docs/production-setup.md</code> in the project.</p></details></div>}
        <p className="account-small">Your workspace starts empty. Add your profile, discover actual openings, and track the applications you choose to make.</p>
      </section>
    </main>
    <footer className="account-footer">Your saved applications stay private. You choose whether to share progress with your college. <Link href="/privacy" className="underline">Privacy policy</Link></footer>
  </div>;
}
