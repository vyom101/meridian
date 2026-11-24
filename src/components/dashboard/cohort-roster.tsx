"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Download, Search } from "lucide-react";
import { buildCohortRoster, cohortCsv, cohortStatusLabels, needsNudge, sortCohort, type CohortRow, type CohortSort } from "@/lib/dashboard/cohort";
import type { DashboardSnapshot } from "@/lib/dashboard/types";
import { displayName } from "@/lib/dashboard/presentation";
import { Avatar, SectionHeading, StageBadge } from "./shared";
import styles from "./cohort-roster.module.css";

type Filter = "all" | "nudge" | "offer" | "none";
const filters: { id: Filter; label: string; test: (row: CohortRow) => boolean }[] = [
  { id: "all", label: "All students", test: () => true },
  { id: "nudge", label: "Need a check-in", test: (row) => needsNudge(row.status) },
  { id: "offer", label: "With offers", test: (row) => row.status === "offer" },
  { id: "none", label: "No applications", test: (row) => row.status === "none" },
];

function ago(value: string | null, now: number, applications: number) {
  if (!value) return applications ? "Date not recorded" : "No activity yet";
  const days = Math.floor((now - Date.parse(value)) / 86_400_000);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 30 ? `${days} days ago` : new Date(value).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** A placement officer's view of each student who shares progress with the college. */
export function CohortRoster({ snapshot }: { snapshot: DashboardSnapshot }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<CohortSort>("activity");
  const [now] = useState(() => Date.now());
  const roster = useMemo(() => buildCohortRoster(snapshot.students, snapshot.applications, new Date(now)), [snapshot.students, snapshot.applications, now]);
  const counts = Object.fromEntries(filters.map((item) => [item.id, roster.filter(item.test).length])) as Record<Filter, number>;
  const text = query.trim().toLowerCase();
  const rows = sortCohort(roster.filter((row) => filters.find((item) => item.id === filter)!.test(row)
    && (!text || row.fullName.toLowerCase().includes(text) || row.skills.some((skill) => skill.toLowerCase().includes(text)))), sort);
  const applicationsOf = (id: string) => snapshot.applications.filter((row) => row.studentId === id);

  function download() {
    const blob = new Blob([cohortCsv(rows)], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `students-${new Date(now).toISOString().slice(0, 10)}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  return <section className="workspace-panel" id="students">
    <SectionHeading title="Your students" description={`Students from ${snapshot.viewer.collegeName} who share their progress with you. Last activity is their latest application update.`}
      action={roster.length ? <button type="button" className="text-action" onClick={download}><Download aria-hidden="true" />Download CSV</button> : undefined} />
    {!roster.length ? <p className={styles.empty}>No students share their progress yet. Students choose this in their profile; once they do, they appear here with their applications.</p> : <>
      <div className="application-stage-tabs" aria-label="Filter students">{filters.map((item) => <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{item.label}<span>{counts[item.id]}</span></button>)}</div>
      <div className={styles.controls}>
        <label className="search-field"><Search aria-hidden="true" /><span className="sr-only">Search students</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name or skill" /></label>
        <label className="select-field"><span className="sr-only">Sort students</span><select value={sort} onChange={(event) => setSort(event.target.value as CohortSort)}><option value="activity">Longest without activity</option><option value="name">Name</option><option value="cgpa">Highest CGPA</option><option value="applications">Most applications</option></select></label>
      </div>
      {!rows.length && <p className={styles.empty}>No students match. Try another filter or search.</p>}
      <ul className={styles.list}>{rows.map((row) => {
        const own = applicationsOf(row.id);
        return <li key={row.id}><details className={styles.student}>
          <summary>
            <span className={styles.identity}><Avatar name={row.fullName} small /><span><strong>{displayName(row.fullName, snapshot.mode)}</strong><small>{row.graduationYear ? `Class of ${row.graduationYear}` : "Graduation year not set"}{row.cgpa !== null ? ` · CGPA ${row.cgpa.toFixed(2)}` : ""}</small></span></span>
            <span className={styles.fact}><small>Applications</small>{row.applications}{row.saved ? <small>+{row.saved} saved</small> : null}</span>
            <span className={styles.fact}><small>Furthest</small>{row.furthestStage ? <StageBadge stage={row.furthestStage} /> : "—"}</span>
            <span className={styles.fact}><small>Last activity</small>{ago(row.lastActivity, now, row.applications + row.saved)}</span>
            <span className={styles.status} data-status={row.status}>{cohortStatusLabels[row.status]}</span>
            <ChevronDown className={styles.chevron} aria-hidden="true" />
          </summary>
          <div className={styles.detail}>
            <p><strong>Skills</strong> {row.skills.length ? row.skills.slice(0, 12).join(" · ") + (row.skills.length > 12 ? ` · +${row.skills.length - 12} more` : "") : "None saved yet"}</p>
            <p><strong>GitHub projects</strong> {row.projects}</p>
            {own.length ? <ul className={styles.applications} aria-label={`${row.fullName}'s applications`}>{own.map((application) => <li key={application.id}><span>{application.jobTitle} · {displayName(application.companyName, snapshot.mode)}</span><StageBadge stage={application.stage} /></li>)}</ul>
              : <p>No applications yet.</p>}
          </div>
        </details></li>;
      })}</ul>
      <p className={styles.footnote}>Showing {rows.length} of {roster.length} students. Only students who chose to share with {snapshot.viewer.collegeName} appear here.</p>
    </>}
  </section>;
}
