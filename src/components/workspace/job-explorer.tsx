"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, Search } from "lucide-react";
import type { DashboardJob } from "@/lib/dashboard/types";
import type { JobMatch, MatchingLevel } from "@/lib/matching/types";
import type { AskAssistant } from "@/components/dashboard/shared";
import { SaveJobButton } from "./application-controls";
import styles from "./job-explorer.module.css";
import { assessJob, fitLabelText } from "@/lib/preferences/evaluate";
import { hasPreferences, type CareerPreferences } from "@/lib/preferences/schema";

type SearchJob = Pick<DashboardJob, "id" | "title" | "companyName" | "location" | "workPolicy" | "description" | "keywords" | "applyUrl" | "sourceUrl" | "source" | "lastVerifiedAt" | "isOpen" | "needsRecheck"> & { match?: JobMatch };
type Filters = { query: string; location: string; level: MatchingLevel; showIneligible: boolean };
type Attempt = { filters: Filters; refresh: boolean };
const levelLabels = { internship: "Internship", entry_level: "Entry level", experienced: "Experienced", unknown: "Level not stated" };
const PAGE_SIZE = 6;
// Re-search in the background when the newest verified opening is older than this.
const STALE_AFTER_MS = 12 * 60 * 60_000;
const LAST_SEARCH_KEY = "placement:last-job-search";
function readLastSearch(): { query: string; location: string } | null {
  try { const value = JSON.parse(window.localStorage.getItem(LAST_SEARCH_KEY) ?? "null"); return value && typeof value.query === "string" && value.query.trim() && typeof value.location === "string" ? { query: value.query.slice(0, 200), location: value.location.slice(0, 120) } : null; } catch { return null; }
}
export type SuggestedSearch = { query: string; location: string };
/** Searches built from what the student said they want, then from their strongest skills. */
export function suggestedSearches(preferences: CareerPreferences | undefined, skills: string[]): SuggestedSearch[] {
  const city = preferences?.locations[0] ?? "";
  const fromRoles = (preferences?.roles ?? []).map((role) => ({ query: role, location: city }));
  const fromSkills = skills.slice(0, 3).map((skill) => ({ query: skill, location: city }));
  return [...new Map([...fromRoles, ...fromSkills].map((row) => [`${row.query.toLowerCase()}|${row.location.toLowerCase()}`, row])).values()].slice(0, 4);
}
// What a provider search adds for a chosen career level, so external results suit a student.
const levelHint: Partial<Record<MatchingLevel, { word: string; present: RegExp }>> = {
  internship: { word: "intern", present: /\b(?:intern(?:ship)?|trainee|apprentice)\b/i },
  entry_level: { word: "fresher", present: /\b(?:fresher|entry[- ]level|graduate|junior|new grad)\b/i },
};
function rememberSearch(value: { query: string; location: string }) {
  try { if (value.query) window.localStorage.setItem(LAST_SEARCH_KEY, JSON.stringify({ query: value.query, location: value.location })); } catch { /* Storage can be unavailable. */ }
}
const eligibilityLabels = { meets_checked: "Checked criteria met", does_not_meet: "Required criterion unmet", needs_review: "Criteria need review" };

export function JobExplorer({ initialJobs, savedJobIds, onAsk, preferences, suggestions = [] }: { initialJobs: DashboardJob[]; savedJobIds: string[]; onAsk: AskAssistant; preferences?: CareerPreferences; suggestions?: SuggestedSearch[] }) {
  const [searchedJobs, setJobs] = useState<SearchJob[] | null>(null);
  const allJobs: SearchJob[] = searchedJobs ?? initialJobs.filter((job) => job.match?.level !== "experienced" && job.match?.eligibility !== "does_not_meet");
  // Listings that could not be re-verified as open are not shown as openings.
  const sameRole = (job: SearchJob) => `${job.companyName.trim().toLowerCase()}|${job.title.trim().toLowerCase()}`;
  const verified = allJobs.filter((job) => !job.needsRecheck && job.isOpen !== false)
    .filter((job, index, list) => list.findIndex((other) => sameRole(other) === sameRole(job)) === index);
  const hiddenStale = allJobs.length - verified.length;
  // Dealbreakers set a role aside with its reason; nothing is dropped silently.
  const prefs = hasPreferences(preferences) ? preferences : null;
  const assessed = verified.map((job) => ({ job, assessment: assessJob({ ...job, description: job.description ?? "" }, prefs) }));
  const setAside = assessed.filter((row) => row.assessment.setAside.length);
  // Roles that meet the student's preferences come first; the server's relevance order holds within each group.
  const labelRank = { strong_fit: 0, fit: 1, stretch: 2 } as const;
  const kept = assessed.filter((row) => !row.assessment.setAside.length)
    .map((row, index) => ({ row, index })).sort((a, b) => labelRank[a.row.assessment.label] - labelRank[b.row.assessment.label] || a.index - b.index).map(({ row }) => row);
  const jobs = kept.map((row) => row.job);
  const assessmentOf = new Map(kept.map((row) => [row.job.id, row.assessment]));
  const [shown, setShown] = useState(PAGE_SIZE);
  const [filters, setFilters] = useState<Filters>({ query: "", location: "", level: "student", showIneligible: false });
  const [pending, setPending] = useState<"refresh" | "matches" | null>(null);
  const [error, setError] = useState("");
  const [notes, setNotes] = useState<string[]>([]);
  const [searched, setSearched] = useState(false);
  const [stale, setStale] = useState(false);
  const [scope, setScope] = useState<{ scanned: number; limited: boolean } | null>(null);
  const active = useRef<{ sequence: number; controller: AbortController | null }>({ sequence: 0, controller: null });
  const [lastAttempt, setLastAttempt] = useState<Attempt | null>(null);
  useEffect(() => () => { active.current.sequence++; active.current.controller?.abort(); }, []);
  // Keep openings current without a click: re-run the student's last search when results are old.
  const autoRefreshed = useRef(false);
  useEffect(() => {
    if (autoRefreshed.current) return;
    autoRefreshed.current = true;
    const remembered = readLastSearch();
    // First visit: start once from what the student wants instead of the unfiltered catalog.
    const firstVisit = !remembered && suggestions[0];
    const last = remembered ?? (firstVisit ? suggestions[0] : null);
    const newest = Math.max(0, ...initialJobs.map((job) => (job.lastVerifiedAt ? Date.parse(job.lastVerifiedAt) : 0)).filter(Number.isFinite));
    if (!last || (!firstVisit && Date.now() - newest < STALE_AFTER_MS)) return;
    if (firstVisit) rememberSearch(last);
    const next = { query: last.query, location: last.location, level: "student" as MatchingLevel, showIneligible: false };
    const timer = window.setTimeout(() => { setFilters(next); void loadMatches(next, true, true); }, 0);
    return () => window.clearTimeout(timer);
    // Runs once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadMatches(value: Filters, refresh: boolean, background = false) {
    active.current.controller?.abort();
    const controller = new AbortController();
    const sequence = ++active.current.sequence;
    active.current.controller = controller;
    const current = () => sequence === active.current.sequence && !controller.signal.aborted;
    const next = { ...value, query: value.query.trim(), location: value.location.trim() };
    setLastAttempt({ filters: next, refresh });
    if (refresh && !background) rememberSearch(next);
    setPending(refresh ? "refresh" : "matches"); setError(""); setStale(true);
    if (refresh) setNotes([]);
    try {
      if (refresh) {
        const hint = levelHint[next.level];
        const providerQuery = hint && next.query && !hint.present.test(next.query) ? `${next.query} ${hint.word}`.slice(0, 200) : next.query;
        const response = await fetch("/api/jobs/refresh", { method: "POST", credentials: "same-origin", signal: controller.signal,
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: providerQuery, location: next.location }) });
        const data = await response.json();
        if (!current()) return;
        if (!background) setNotes(Array.isArray(data.errors) ? data.errors.filter((note: unknown): note is string => typeof note === "string") : []);
        if (!response.ok || !Array.isArray(data.jobs)) throw new Error(responseError(data, "Job discovery could not finish. Please retry."));
        setLastAttempt({ filters: next, refresh: false });
        setPending("matches");
      }
      const params = new URLSearchParams({ q: next.query, location: next.location, level: next.level, showIneligible: String(next.showIneligible) });
      const response = await fetch(`/api/jobs/matches?${params}`, { credentials: "same-origin", cache: "no-store", signal: controller.signal });
      const data = await response.json();
      if (!current()) return;
      if (!response.ok || !Array.isArray(data.jobs)) throw new Error(responseError(data, "Saved matches could not be loaded. Please retry."));
      setJobs(data.jobs); setSearched(true); setStale(false); setShown(PAGE_SIZE);
      setScope({ scanned: typeof data.scanned === "number" ? data.scanned : 0, limited: data.limited === true });
    } catch (failure) {
      // A background refresh that fails (e.g. the daily search limit) keeps the saved openings quietly.
      if (current() && background) { setStale(false); return; }
      if (current()) setError(failure instanceof Error ? failure.message : "Matches could not be loaded. Please retry.");
    } finally {
      if (current()) { setPending(null); active.current.controller = null; }
    }
  }

  function editSearch(field: "query" | "location", value: string) {
    active.current.sequence++; active.current.controller?.abort(); active.current.controller = null;
    setPending(null); setError(""); setStale(true); setLastAttempt(null);
    setFilters((previous) => ({ ...previous, [field]: value }));
  }
  function changeMatchFilters(next: Filters) { setFilters(next); void loadMatches(next, false); }
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // An empty search starts from the student's own target instead of the whole catalog.
    const next = !filters.query.trim() && suggestions[0] ? { ...filters, query: suggestions[0].query, location: filters.location || suggestions[0].location } : filters;
    if (next !== filters) setFilters(next);
    void loadMatches(next, true);
  }
  function runSuggestion(value: SuggestedSearch) {
    const next = { ...filters, query: value.query, location: value.location };
    setFilters(next);
    void loadMatches(next, true);
  }

  return <div className={`job-explorer ${styles.explorer}`}>
    <form onSubmit={search} className="job-search-form" aria-busy={pending !== null}>
      <label>Role or skill<input name="query" maxLength={200} value={filters.query} onChange={(event) => editSearch("query", event.target.value)} placeholder="Frontend developer, React, data…" /></label>
      <label>Location<input name="location" maxLength={120} value={filters.location} onChange={(event) => editSearch("location", event.target.value)} placeholder="Mumbai, Bengaluru, remote…" /></label>
      <button type="submit" className="primary-button" disabled={pending === "refresh"}><Search aria-hidden="true" />{pending === "refresh" ? "Finding openings…" : "Find real openings"}</button>
    </form>
    {suggestions.length > 0 && <div className={styles.suggestions} aria-label="Suggested searches"><span>For you:</span>{suggestions.map((value) => <button key={`${value.query}|${value.location}`} type="button" className={styles.suggestion} disabled={pending === "refresh"} onClick={() => runSuggestion(value)}>{value.query}{value.location ? ` · ${value.location}` : ""}</button>)}</div>}
    <div className={styles.filters}>
      <label className={styles.level}>Career level<select value={filters.level} onChange={(event) => changeMatchFilters({ ...filters, level: event.target.value as MatchingLevel })} aria-describedby="matching-filter-help">
        <option value="student">Student friendly</option><option value="internship">Internships</option><option value="entry_level">Entry level</option><option value="all">All levels</option>
      </select></label>
      <label className={styles.toggle}><input type="checkbox" checked={filters.showIneligible} onChange={(event) => changeMatchFilters({ ...filters, showIneligible: event.target.checked })} />Include unmet required criteria</label>
      <button type="button" className="subtle-button" onClick={() => void loadMatches(filters, false)} disabled={pending === "matches"}>{pending === "matches" ? "Checking saved matches…" : "Update saved matches"}</button>
    </div>
    <p id="matching-filter-help" className={styles.help}>Student friendly: internships, entry-level and unstated levels. Only openings verified as still open are shown; they are rechecked daily.</p>
    {error && <div className={styles.error} role="alert"><p>{error}</p>{lastAttempt && <button type="button" className="text-action" onClick={() => void loadMatches(lastAttempt.filters, lastAttempt.refresh)}>Retry {lastAttempt.refresh ? "discovery" : "saved matches"}<ArrowUpRight aria-hidden="true" /></button>}</div>}
    {notes.length > 0 && <div className="form-notice" role="status">{notes.map((note, index) => <p key={index}>{note}</p>)}</div>}
    <p className={styles.resultStatus} role="status" aria-live="polite">{pending ? (pending === "refresh" ? "Finding and saving current openings. " : "Checking your saved profile against the catalog. ") : ""}
      {stale ? (jobs.length ? "Previous results remain below; update matches for the current filters." : "Update matches for the current filters.")
        : searched ? `${jobs.length} ${jobs.length === 1 ? "opening" : "openings"} from ${scope?.scanned ?? 0} saved candidates checked.` : "Matches use your saved profile and cached GitHub evidence."}
      {scope?.limited && !stale && " Scan capped at 100 saved openings; narrow the role or location to explore another set."}
      {hiddenStale > 0 && !pending && ` ${hiddenStale} older ${hiddenStale === 1 ? "listing" : "listings"} hidden until rechecked.`}
    </p>
    <div className="opportunity-grid" aria-busy={pending !== null}>{jobs.slice(0, shown).map((job) => {
      const href = safeApplyUrl(job.applyUrl ?? job.sourceUrl);
      const assessment = assessmentOf.get(job.id);
      return <article className="opportunity" key={job.id}>
        {assessment && (prefs || job.match) && <p className={styles.fit} data-label={assessment.label}>{fitLabelText[assessment.label]}{assessment.fits[0] ? <span> · {assessment.fits[0]}</span> : null}</p>}
        <div className="opportunity-company"><div><span>{job.companyName}</span><small>{job.source ?? "Saved role"}{job.lastVerifiedAt ? ` · checked ${new Date(job.lastVerifiedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}` : ""}</small></div></div>
        <h3>{job.title}</h3><p className="job-location">{[job.location, job.workPolicy].filter(Boolean).join(" · ") || "Location not stated"}</p>
        {job.match ? <MatchExplanation match={job.match} /> : <p className={styles.unchecked}>Personal match not checked. Update saved matches to compare your evidence.</p>}
        {!!assessment?.openQuestions.length && <div className={styles.checkFirst}><strong>Check before applying</strong><ul>{assessment.openQuestions.slice(0, 3).map((question) => <li key={question}>{question}</li>)}</ul></div>}
        {job.keywords.length > 0 && <div className="skill-list">{job.keywords.slice(0, 4).map((skill) => <span key={skill}>{skill}</span>)}</div>}
        <details className="job-details"><summary>Read job description<ArrowUpRight aria-hidden="true" /></summary><div><p>{job.description}</p></div></details>
        <div className="job-live-actions">
          <SaveJobButton jobId={job.id} saved={savedJobIds.includes(job.id)} />
          <button className="text-action" type="button" onClick={() => onAsk("Tailor my CV for " + job.title, job.id)}>Tailor my CV<ArrowUpRight aria-hidden="true" /></button>
          {href && <a href={href} className="text-action" target="_blank" rel="noopener noreferrer" title="After applying, update the stage in your tracker.">Apply<ArrowUpRight aria-hidden="true" /></a>}
        </div>
      </article>;
    })}</div>
    {setAside.length > 0 && <details className={styles.setAside}>
      <summary>Set aside {setAside.length} {setAside.length === 1 ? "role" : "roles"} that cross your preferences</summary>
      <ul>{setAside.map(({ job, assessment }) => <li key={job.id}><strong>{job.title}</strong> · {job.companyName}<span>{assessment.setAside.join("; ")}</span></li>)}</ul>
      <p>Change your preferences above if one of these should come back.</p>
    </details>}
    {jobs.length > shown && <div className={styles.more}><button type="button" className="subtle-button" onClick={() => setShown((count) => count + PAGE_SIZE)}>Show {Math.min(PAGE_SIZE, jobs.length - shown)} more</button><span>{shown} of {jobs.length} shown</span></div>}
    {!jobs.length && !pending && <div className="workspace-empty"><h3>{searched && !stale ? "No saved openings match these filters" : "Find your first opening"}</h3><p>{searched && !stale ? "Broaden the role or location, choose all levels, or include unmet criteria. Find real openings can refresh the saved catalog." : "Search by role and location, or update saved matches to check the catalog. You can also add an application you found elsewhere."}</p></div>}
  </div>;
}

function MatchExplanation({ match }: { match: JobMatch }) {
  return <div className={styles.match}>
    <p className={styles.matchLine}><span>{levelLabels[match.level]}</span><strong>{eligibilityLabels[match.eligibility]}</strong></p>
    <details className={styles.evidence}>
      <summary>Why this match <span>Fit ordering {match.fitScore}/100</span></summary>
      <div className={styles.explanation}>
        <p>Saved evidence for {match.matchedSkills.length} skills; {match.missingSkills.length} without saved evidence.</p>
        {match.matchedSkills.length > 0 && <><h4>Skill evidence</h4><ul className={styles.skills}>{match.matchedSkills.map(({ skill, sources }) => <li key={skill}><strong>{skill}</strong><span>{sources.map((source, index) => {
          const url = source.kind === "github" ? safeRepositoryUrl(source.url) : undefined;
          return <span key={`${source.kind}-${source.url ?? index}`}>{source.kind === "profile" ? "Saved profile declaration" : url ? <a href={url} target="_blank" rel="noopener noreferrer">GitHub: {source.label}<ArrowUpRight aria-hidden="true" /></a> : "Repository link unavailable"}</span>;
        })}</span></li>)}</ul></>}
        {match.missingSkills.length > 0 && <p><strong>No saved evidence for:</strong> {match.missingSkills.join(", ")}. Add genuine skills and projects to your profile to improve this comparison.</p>}
        <h4>Explicit job criteria</h4>
        {match.checks.length === 0 ? <p>No experience or graduation criteria could be checked. Read the full description before applying.</p> : <ul className={styles.checks}>{match.checks.map((check, index) => <li key={`${check.criterion}-${index}`}>
          <div><strong>{check.mandatory ? "Required" : "Preferred"} · {check.criterion === "experience" ? "Experience" : "Graduation"}</strong><span>{check.status === "met" ? "Evidence matches" : check.status === "unmet" ? "Evidence does not meet this" : "Unknown — review needed"}</span></div>
          <blockquote>{check.quote}</blockquote><p>{check.evidence}</p>
        </li>)}</ul>}
        <ul className={styles.warnings}>{match.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
      </div>
    </details>
  </div>;
}

function responseError(data: { error?: string | { message?: string }; message?: string }, fallback: string) {
  return typeof data.error === "string" ? data.error : data.error?.message ?? data.message ?? fallback;
}
function safeApplyUrl(value: string | null | undefined) {
  if (!value) return undefined;
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined; } catch { return undefined; }
}
function safeRepositoryUrl(value: string | null) {
  const href = safeApplyUrl(value);
  if (!href) return undefined;
  const url = new URL(href);
  return url.hostname === "github.com" && !url.port && /^\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/?$/.test(url.pathname) ? href : undefined;
}
