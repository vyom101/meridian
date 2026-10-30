// Database JSON payload types. Agent 1 validates runtime payloads with the Zod
// contracts in src/lib/agents/cv-generator/schemas.ts.
export type Experience = {
  company: string;
  title: string;
  start_date: string;
  end_date: string | null;
  bullets: string[];
};

export type Education = {
  institution: string;
  degree: string;
  graduation_year: number;
  cgpa?: number;
};

export type Certificate = {
  name: string;
  issuer: string;
  issued_at: string;
  credential_url?: string;
};

export type StaticProfile = {
  past_experience: Experience[];
  education: Education[];
  certificates: Certificate[];
  skills: string[];
};

export type GithubRepository = {
  name: string;
  html_url: string;
  description: string;
  readme_summary: string;
  languages: string[];
  dependency_frameworks: string[];
  dependency_files: string[];
  commit_count: number;
  deployed_url: string | null;
  readme_content?: string;
  manifests?: { path: string; content: string }[];
  fetched_at?: string;
  evidence_warnings?: string[];
};

export type TailoredCv = {
  target_role: string;
  ats_match_score: number;
  matched_keywords: string[];
  summary: string;
  skills_categorized: Record<string, string[]>;
  experience: Experience[];
  selected_github_projects: { name: string; url: string; technologies: string[]; bullets: string[] }[];
  education: Education[];
  certifications: Certificate[];
};
