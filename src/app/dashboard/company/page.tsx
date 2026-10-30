import type { Metadata } from "next";
import { DashboardShell } from "@/components/dashboard-shell";
import { loadDashboardPage } from "@/lib/dashboard/server";

export const metadata: Metadata = { title: "Company workspace" };

export default async function CompanyPage() {
  const snapshot = await loadDashboardPage("company");
  return <DashboardShell key={`${snapshot.role}:${snapshot.mode}:${snapshot.viewer.id}`} snapshot={snapshot} />;
}
