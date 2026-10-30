import type { Metadata } from "next";
import { DashboardShell } from "@/components/dashboard-shell";
import { loadDashboardPage } from "@/lib/dashboard/server";

export const metadata: Metadata = { title: "Placement team workspace" };

export default async function TpoPage() {
  const snapshot = await loadDashboardPage("tpo");
  return <DashboardShell key={`${snapshot.role}:${snapshot.mode}:${snapshot.viewer.id}`} snapshot={snapshot} />;
}
