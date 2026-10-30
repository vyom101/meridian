"use client";

import Link from "next/link";
import { RotateCcw } from "lucide-react";
import { Brand } from "@/components/brand";

export default function DashboardError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main id="main" className="dashboard-fallback"><Brand /><h1>We couldn’t load this workspace.</h1><p>Your saved records are temporarily unavailable. Check your connection and try again, or return to the workspace selection.</p><div className="fallback-actions"><button type="button" className="primary-button" onClick={reset}><RotateCcw aria-hidden="true" />Try again</button><Link href="/" className="subtle-button">Back to Placement</Link></div></main>;
}
