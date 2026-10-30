import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DashboardShell } from "@/components/dashboard-shell";
import { loadDashboardPage } from "@/lib/dashboard/server";

export const metadata: Metadata = { title: "Application workspace" };

export default async function ApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const snapshot = await loadDashboardPage("student");
  const application = snapshot.applications.find((row) => row.id === id && row.studentId === snapshot.viewer.id);
  if (snapshot.mode !== "live" || !application) notFound();
  return <DashboardShell key={`${snapshot.role}:${snapshot.viewer.id}:${id}`} snapshot={snapshot} application={application} />;
}
