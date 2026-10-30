import { Brand } from "@/components/brand";

export default function DashboardLoading() {
  return <main id="main" className="dashboard-fallback" aria-busy="true"><Brand /><h1>Your workspace is on its way.</h1><p role="status">Loading your applications and placement records…</p><div aria-hidden="true" style={{ marginTop: 32 }}><div className="skeleton skeleton-command" /><div className="skeleton-cards">{[0, 1, 2, 3].map((item) => <div className="skeleton skeleton-card" key={item} />)}</div><div className="skeleton skeleton-panel" /></div></main>;
}
