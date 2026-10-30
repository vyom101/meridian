export function Brand({ inverted = false, compact = false }: { inverted?: boolean; compact?: boolean }) {
  return <span className={`brand${inverted ? " brand-inverted" : ""}${compact ? " brand-compact" : ""}`}>
    <span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M5 19 19 5M5 5h14v14" stroke="currentColor" strokeWidth="3.5" /></svg></span>
    {!compact && <span className="brand-word">placement<span>.</span></span>}
  </span>;
}
