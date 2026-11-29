export function Brand({ inverted = false, compact = false }: { inverted?: boolean; compact?: boolean }) {
  return <span className={`brand${inverted ? " brand-inverted" : ""}${compact ? " brand-compact" : ""}`}>
    <span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M12 3.5v17M4.5 8c2.3 1.7 4.9 2.6 7.5 2.6s5.2-.9 7.5-2.6M4.5 16c2.3-1.7 4.9-2.6 7.5-2.6s5.2.9 7.5 2.6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg></span>
    {!compact && <span className="brand-word">meridian<span>.</span></span>}
  </span>;
}
