"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, BriefcaseBusiness, Building2, CircleHelp, GraduationCap, LayoutDashboard, Menu, Network, ScanSearch, Sparkles, Users, X } from "lucide-react";
import { Brand } from "@/components/brand";
import { CommandBar, type CommandBarHandle } from "@/components/dashboard/command-bar";
import { DailyBrief } from "@/components/dashboard/daily-brief";
import "@/components/dashboard/dashboard-ai.css";
import { CompanyView } from "@/components/dashboard/company-view";
import { StudentView } from "@/components/dashboard/student-view";
import { TpoView } from "@/components/dashboard/tpo-view";
import { Avatar } from "@/components/dashboard/shared";
import { ApplicationWorkspace } from "@/components/workspace/application-workspace";
import { GmailConnectionPanel } from "@/components/workspace/gmail-connection-panel";
import { BrowserCapturePanel } from "@/components/workspace/browser-capture-panel";
import type { DashboardApplication, DashboardCommandResult, DashboardRole, DashboardSnapshot } from "@/lib/dashboard/types";

/** Read-only answers leave saved records unchanged, so the page needn't reload everything after them. */
export const changesSavedRecords = (result: DashboardCommandResult) =>
  !!result.proposal || !["summary", "applications", "contacts", "candidates", "outreach", "help"].includes(result.kind);

const workspaces = {
  student: { label: "Student workspace", shortLabel: "Student", icon: GraduationCap, nav: [{ title: "Overview", id: "overview", icon: LayoutDashboard }, { title: "Applications", id: "applications", icon: BriefcaseBusiness }, { title: "Explore opportunities", id: "opportunities", icon: ScanSearch }, { title: "Resume studio", id: "profile", icon: GraduationCap }, { title: "My network", id: "connections", icon: Network }], prompts: ["Show my application stages", "Find hybrid startups in Mumbai", "Find senior alumni from my college"] },
  tpo: { label: "Placement workspace", shortLabel: "Placement team", icon: Users, nav: [{ title: "Overview", id: "overview", icon: LayoutDashboard }, { title: "Student progress", id: "students", icon: Users }, { title: "Company outreach", id: "outreach", icon: Building2 }, { title: "Alumni network", id: "alumni", icon: Network }], prompts: ["Show our placement funnel", "Show students at the assessment stage", "Find VP+ alumni from my college"] },
  company: { label: "Hiring workspace", shortLabel: "Company", icon: Building2, nav: [{ title: "Overview", id: "overview", icon: LayoutDashboard }, { title: "Candidates", id: "candidates", icon: Users }, { title: "Listed roles", id: "roles", icon: BriefcaseBusiness }, { title: "Campus relationships", id: "outreach", icon: Network }], prompts: ["Find applicants with React skills", "Show interview stages", "Show campus relationships"] },
} as const;

export function DashboardShell({ snapshot, application }: { snapshot: DashboardSnapshot; application?: DashboardApplication }) {
  const router = useRouter();
  const assistant = useRef<CommandBarHandle>(null);
  const navigation = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [section, setSection] = useState("overview");
  const [commandRevision, setCommandRevision] = useState(0);
  const workspace = workspaces[snapshot.role];

  useEffect(() => {
    if (!menuOpen) return;
    const trigger = menuButton.current;
    closeButton.current?.focus();
    const desktop = window.matchMedia("(min-width: 851px)");
    const closeOnDesktop = () => { if (desktop.matches) setMenuOpen(false); };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); setMenuOpen(false); }
      if (event.key !== "Tab") return;
      const controls = [...navigation.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? []].filter((control) => control.getClientRects().length > 0);
      const first = controls[0];
      const last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    desktop.addEventListener("change", closeOnDesktop);
    return () => {
      document.removeEventListener("keydown", onKey);
      desktop.removeEventListener("change", closeOnDesktop);
      trigger?.focus();
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible[0]) setSection(visible[0].target.id);
    }, { rootMargin: "-85px 0px -55% 0px", threshold: 0 });
    workspace.nav.forEach((item) => {
      const target = document.getElementById(item.id);
      if (target) observer.observe(target);
    });
    return () => observer.disconnect();
  }, [workspace]);

  const ask = (text: string, jobId?: string) => {
    assistant.current?.submit(text, jobId);
    document.getElementById("placement-assistant")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
  };

  // Phone tab bar: the first three sections plus the assistant, in thumb reach.
  const focusAssistant = () => {
    const target = document.getElementById("placement-assistant");
    target?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
    target?.querySelector<HTMLTextAreaElement>("textarea")?.focus({ preventScroll: true });
  };
  const tabLinks = workspace.nav.slice(0, 3).map((item) => <a key={item.id} href={(application ? "/dashboard/student" : "") + "#" + item.id} aria-current={(application ? item.id === "applications" : section === item.id) ? "location" : undefined} onClick={() => setSection(item.id)}><item.icon aria-hidden="true" /><span>{item.title.split(" ")[0]}</span></a>);

  const navigationLinks = workspace.nav.map((item) => <a key={item.id} href={(application ? "/dashboard/student" : "") + "#" + item.id} aria-current={(application ? item.id === "applications" : section === item.id) ? "location" : undefined} onClick={() => { setSection(item.id); setMenuOpen(false); }}><item.icon aria-hidden="true" />{item.title}</a>);

  return <div className="dashboard-app" data-workspace={snapshot.role}>
    {menuOpen && <button className="sidebar-backdrop" tabIndex={-1} aria-hidden="true" onClick={() => setMenuOpen(false)} />}
    <aside ref={navigation} className="dashboard-sidebar" data-open={menuOpen} id="workspace-navigation" role={menuOpen ? "dialog" : undefined} aria-modal={menuOpen || undefined} aria-label={menuOpen ? "Workspace navigation" : undefined}>
      <div className="sidebar-brand"><Link href="/" aria-label="Placement home"><Brand inverted /></Link><button ref={closeButton} type="button" className="sidebar-close" aria-label="Close navigation" onClick={() => setMenuOpen(false)}><X aria-hidden="true" /></button></div>
      <div className="sidebar-workspace"><span>{workspace.label}</span></div>
      <nav className="sidebar-links" aria-label="Workspace sections">{navigationLinks}</nav>
      <div className="sidebar-bottom">
        <button type="button" className="sidebar-help" onClick={() => { setMenuOpen(false); ask("What can I ask you to help with?"); }}><CircleHelp aria-hidden="true" /> Help with this workspace<ArrowUpRight aria-hidden="true" /></button>
        <div className="sidebar-person"><Avatar name={snapshot.viewer.fullName} small /><div><strong>{snapshot.viewer.fullName}</strong><span>{snapshot.viewer.collegeName}</span></div></div>
        {/* On a phone the account links live here, away from the crowded top bar. */}
        {snapshot.mode === "live" && <div className="sidebar-account">{snapshot.role === "student" && <Link href="/onboarding">Edit profile</Link>}<form action="/api/auth/logout" method="post"><button type="submit">Sign out</button></form></div>}
      </div>
    </aside>
    <div className="dashboard-body" inert={menuOpen}>
      <header className="dashboard-topbar">
        <div className="topbar-location"><Link href="/" aria-label="Placement home"><Brand /></Link><span className="masthead-divider" /><span className="masthead-context">{workspace.shortLabel}<br /><strong>{snapshot.viewer.collegeName}</strong></span></div>
        <div className="topbar-controls"><span className="workspace-mode" data-mode={snapshot.mode}>{snapshot.mode === "demo" ? "Fictional preview" : "Your workspace"}</span>{snapshot.mode === "demo" && <label className="workspace-switcher"><span className="sr-only">Preview workspace as</span><select value={snapshot.role} onChange={(event) => router.push("/dashboard/" + (event.target.value as DashboardRole))}><option value="student">Student view</option><option value="tpo">Placement team</option><option value="company">Company view</option></select></label>}<span className="topbar-person"><Avatar name={snapshot.viewer.fullName} small /><span>{snapshot.viewer.fullName.split(" ")[0]}</span></span>{snapshot.mode === "live" && <div className="account-actions">{snapshot.role === "student" && <Link href="/onboarding">Edit profile</Link>}<form action="/api/auth/logout" method="post"><button type="submit">Sign out</button></form></div>}<button ref={menuButton} type="button" className="mobile-menu" aria-label="Open navigation" aria-expanded={menuOpen} aria-controls="workspace-navigation" onClick={() => setMenuOpen(true)}><Menu aria-hidden="true" /></button></div>
      </header>
      <div className="workspace-nav"><nav aria-label="Workspace sections">{navigationLinks}</nav><button type="button" onClick={() => ask("What can I ask you to help with?")}><CircleHelp aria-hidden="true" />Workspace help</button></div>
      <main className="dashboard-content" id="main">
        <div id="placement-assistant"><CommandBar ref={assistant} role={snapshot.role} mode={snapshot.mode} actorName={snapshot.viewer.fullName} prompts={[...workspace.prompts]} onResult={(result) => { if (snapshot.mode === "live" && changesSavedRecords(result)) { setCommandRevision((value) => value + 1); router.refresh(); } }} /></div>
        {!application && <DailyBrief digest={snapshot.digest} mode={snapshot.mode} onAsk={ask} />}
        {application ? <ApplicationWorkspace key={application.id} application={application} onAsk={ask} refreshToken={commandRevision} /> : snapshot.role === "student" ? <StudentView snapshot={snapshot} onAsk={ask} /> : snapshot.role === "tpo" ? <TpoView snapshot={snapshot} onAsk={ask} /> : <CompanyView snapshot={snapshot} onAsk={ask} />}
        {snapshot.mode === "live" && snapshot.role === "student" && !application && <><GmailConnectionPanel applications={snapshot.applications}/><BrowserCapturePanel /></>}
        <footer className="workspace-footer"><Link href="/" aria-label="Placement home"><Brand /></Link><p>{snapshot.mode === "demo" ? "An example of what comes next. All people, companies and activity shown here are fictional." : "Your applications, tools and connections. One clearer view."}</p></footer>
      </main>
      <nav className="mobile-tabbar" aria-label="Quick navigation">{tabLinks}<button type="button" onClick={focusAssistant}><Sparkles aria-hidden="true" /><span>Ask AI</span></button></nav>
    </div>
  </div>;
}
