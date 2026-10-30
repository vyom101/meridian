import type { Metadata } from "next";
import { DashboardShell } from "@/components/dashboard-shell";
import { loadDashboardPage } from "@/lib/dashboard/server";

export const metadata: Metadata = { title: "Student workspace" };

export default async function StudentPage() {
  const snapshot = await loadDashboardPage("student");
  return <DashboardShell key={`${snapshot.role}:${snapshot.mode}:${snapshot.viewer.id}`} snapshot={snapshot} />;
}
