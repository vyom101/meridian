import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Brand } from "@/components/brand";
import styles from "./privacy.module.css";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "How Meridian accesses, uses, stores and shares account information, Gmail data and information you provide.",
};

export default function PrivacyPage() {
  return <div className="account-page">
    <header className="account-masthead">
      <Link href="/" aria-label="Meridian home"><Brand /></Link>
      <Link href="/" className="text-action">Back to Meridian<ArrowUpRight aria-hidden="true" /></Link>
    </header>
    <main id="main" className={styles.document}>
      <article aria-labelledby="privacy-title">
        <header className={styles.introduction}>
          <h1 id="privacy-title">Privacy policy</h1>
          <p>Effective <time dateTime="2026-10-30">30 October 2026</time></p>
        </header>

        <section aria-labelledby="operator">
          <h2 id="operator">Who operates Meridian</h2>
          <p>Meridian is a college placement application. The person who hosts this installation is the operator. Before you publish this site or use it in Google OAuth branding, replace this paragraph with your name and a contact email for privacy, access and deletion requests.</p>
        </section>

        <section aria-labelledby="information">
          <h2 id="information">Information you provide</h2>
          <p>When you sign in with Google, Meridian receives your verified account identifier, name and email address. Signing in alone does not connect your Gmail inbox.</p>
          <p>You may provide college details, education, experience, certifications, skills, CGPA, public GitHub and LinkedIn profiles, applications, job descriptions, notes, deadlines and resume drafts. Meridian stores the information you save to provide your workspace. Public GitHub repository evidence may be retrieved and cached when you use the corresponding features.</p>
          <p>Generated CV drafts are cached privately for your account and the selected role so unchanged inputs can reuse a draft without another AI generation. The latest cached draft remains until replaced or the account or role is deleted. Caching a draft does not save a reviewed resume version or submit an application.</p>
        </section>

        <section aria-labelledby="gmail">
          <h2 id="gmail">Gmail access and use</h2>
          <p>Connecting Gmail is optional and requires separate consent for read-only access. You can use the other student workspace features without connecting your inbox.</p>
          <p>After connection, Meridian checks new inbox messages for application confirmations, assessments, interviews, offers and rejections. It reads message headers and text and sends selected message content to the configured AI provider to determine whether a message is recruitment-related and classify any application update. This means non-recruitment messages can also be processed while the tracker decides to ignore them. The current tracker configuration uses Groq. This feature does not grant permission to send, modify or delete your email. The tracker does not read attachments or follow links inside email messages.</p>
          <p>Meridian stores an encrypted Google refresh token and the minimum tracking state needed to continue checking your inbox. Saved tracking records include message/thread references, processing outcomes, review notices and supported application-stage updates. The application does not persist complete Gmail message bodies or attachments.</p>
          <p>Tracking begins from the connection&apos;s starting point. A fresh consent can replace expired Gmail authorization while preserving the saved tracking position. If Google no longer retains the required history, the app explains the separate future-only reconnection process instead of claiming older messages were checked.</p>
        </section>

        <section aria-labelledby="providers">
          <h2 id="providers">AI and other service providers</h2>
          <p>Meridian uses third-party services to operate the application. Its current implementation supports Vercel hosting, PostgreSQL hosting such as Neon, Google sign-in/Gmail, public GitHub data, and configured AI and search providers such as Groq and DeepSeek. Job discovery may use Jooble, SerpApi or public employer boards. Providers receive the information needed for the feature you choose, rather than general access to your entire workspace.</p>
          <p>For example, tailored CV generation uses your saved profile, selected job description and public GitHub evidence; the CV import helper analyzes the plain text you explicitly submit; Gmail tracking analyzes new email text after its separate consent; and voice transcription processes a recording you explicitly choose to upload. These services process transmitted information under their own applicable terms and privacy policies. Review the feature&apos;s disclosure before proceeding.</p>
        </section>

        <section aria-labelledby="import-voice">
          <h2 id="import-voice">CV import and voice recordings</h2>
          <p>The optional CV importer extracts text from supported PDF/DOCX files in your browser. The original file is not uploaded or stored by the app. After consent, extracted text is sent for AI field extraction. Imported fields remain a draft until you review and save them.</p>
          <p>Voice recording starts after microphone permission and an explicit recording action. Audio is uploaded only when you choose transcription. The app processes that audio in memory and does not save voice recordings to its database. You can review and edit the transcript before sending it as a command.</p>
        </section>

        <section aria-labelledby="sharing">
          <h2 id="sharing">Sharing within Meridian</h2>
          <p>Student profile/application data is private to the student&apos;s workspace unless an authorized sharing flow applies. A placement officer can view currently shared student information for the officer&apos;s assigned college. Students control the college-sharing setting. A company representative can view authorized applicants to roles belonging to that representative&apos;s assigned company.</p>
          <p>Private application notes, mailbox contents and private CV payloads are excluded from those other-role dashboard views. Public company, professional-contact and alumni discoveries are stored separately in the shared data lake with source evidence; they are not private student account records. Meridian does not automatically send outreach messages or submit job applications for you.</p>
        </section>

        <section aria-labelledby="retention">
          <h2 id="retention">Security and retention</h2>
          <p>Meridian uses server-side account/role checks and encrypts stored Gmail refresh tokens. No method of storage or transmission can be guaranteed secure in every circumstance.</p>
          <p>Saved profiles, applications, resume versions and minimal tracking records are retained to provide the workspace and its history. Public discovery records may also remain in the shared lake. Contact the operator above to request access, correction or deletion; requests need to be verified so that another person&apos;s records are not changed. Retention by third-party providers is governed by their own applicable terms.</p>
        </section>

        <section aria-labelledby="controls">
          <h2 id="controls">Your controls</h2>
          <ul>
            <li>You can edit saved profile and application information through your workspace.</li>
            <li>You can choose whether to share placement information with your college.</li>
            <li>You can decline Gmail connection, CV import or voice transcription and continue using the relevant manual alternatives.</li>
            <li><strong>Disconnect Gmail</strong> removes the app&apos;s stored Gmail credential and stops future tracking. Existing application and tracking history stays saved unless separately removed.</li>
            <li>You can separately revoke Meridian&apos;s Google permissions through <a href="https://myaccount.google.com/permissions">your Google Account connections</a>.</li>
            <li>You can revoke a paired browser-extension connection through the student dashboard.</li>
          </ul>
        </section>

        <section aria-labelledby="contact">
          <h2 id="contact">Changes and contact</h2>
          <p>If the application&apos;s data handling changes, the operator should update this policy and any affected consent disclosure. Direct privacy questions to the contact published in the operator section above.</p>
        </section>
      </article>
    </main>
    <footer className="account-footer"><Link href="/">Back to Meridian</Link></footer>
  </div>;
}
