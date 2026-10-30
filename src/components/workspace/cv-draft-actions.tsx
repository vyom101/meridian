"use client";

import { RotateCcw } from "lucide-react";

export function CvDraftActions({ draft, pending, onGenerate }: {
  draft?: { reused: boolean; generatedAt: string; sourceOnly?: boolean };
  pending: boolean;
  onGenerate(): void;
}) {
  return <div className="assistant-resume-content">
    {draft && <p className="form-help">{draft.reused ? "Reused private draft. Your profile, role and GitHub evidence still match." : "Generated a new private draft."}</p>}
    {draft?.sourceOnly && <p className="form-help">Source-based recovery draft. Unsupported AI wording was removed; review the conservative wording before using it.</p>}
    <button type="button" className="text-action" disabled={pending} onClick={onGenerate}>
      <RotateCcw size={15} aria-hidden="true" />Generate a new version
    </button>
    <p className="form-help">Generating again uses AI and does not save a reviewed version. Save your edits before opening a new draft.</p>
  </div>;
}
