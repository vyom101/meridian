import type { GithubEvidence } from "./schemas";
import { CvGenerationError } from "./errors";

const budget = 8000;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value), "utf8");
function prefix(text: string, limit: number) {
  const part = text.slice(0, limit);
  return /[\uD800-\uDBFF]$/.test(part) ? part.slice(0, -1) : part;
}
function excerpt(text: string, keywords: string[], limit: number) {
  if (text.length <= limit) return text;
  const initial = Math.min(100, Math.floor(limit / 3));
  const parts = [prefix(text, initial)];
  const ranges = [[0, parts[0].length]];
  let remaining = limit - parts[0].length;
  for (const keyword of keywords) {
    const index = text.toLowerCase().indexOf(keyword.toLowerCase());
    if (index < 0 || remaining <= 1 || ranges.some(([start, end]) => index >= start && index < end)) continue;
    const start = Math.max(0, index - 70);
    const part = prefix(text.slice(start), remaining - 1);
    parts.push(part); ranges.push([start, start + part.length]); remaining -= part.length + 1;
  }
  if (remaining > 1) parts.push(prefix(text.slice(initial), remaining - 1));
  return parts.join("\n");
}

/** Model-only projection. Full fetched/cache evidence remains authoritative for grounding. */
export function resumeEvidencePacket(repositories: GithubEvidence[], keywords: string[]): GithubEvidence[] {
  if (bytes(repositories) <= budget) return repositories;
  const score = (repo: GithubEvidence) => keywords.reduce((total, keyword) => {
    const key = keyword.toLowerCase();
    return total + (repo.languages.some((value) => value.toLowerCase() === key) ? 20 : 0)
      + (repo.dependency_frameworks.some((value) => value.toLowerCase() === key) ? 20 : 0)
      + (`${repo.description} ${repo.readme_summary}`.toLowerCase().includes(key) ? 3 : 0)
      + (repo.readme_content.toLowerCase().includes(key) ? 1 : 0);
  }, 0);
  const selected = [...repositories].sort((left, right) => score(right) - score(left)).slice(0, 4);
  const project = (repo: GithubEvidence, textLimit: number): GithubEvidence => ({ ...repo,
    description: prefix(repo.description, 160), readme_summary: excerpt(repo.readme_summary, keywords, 160),
    readme_content: excerpt(repo.readme_content, keywords, textLimit),
    languages: repo.languages.filter((value) => value.length <= 100).slice(0, 10),
    dependency_frameworks: [...repo.dependency_frameworks].filter((value) => value.length <= 100)
      .sort((left, right) => Number(keywords.some((keyword) => keyword.toLowerCase() === right.toLowerCase())) - Number(keywords.some((keyword) => keyword.toLowerCase() === left.toLowerCase()))).slice(0, 15),
    dependency_files: repo.dependency_files.filter((value) => value.length <= 200).slice(0, 4),
    manifests: repo.manifests.filter((file) => file.path.length <= 200).slice(0, 2).map((file) => ({ ...file, content: excerpt(file.content, keywords, Math.floor(textLimit / 2)) })),
    deployed_url: repo.deployed_url && repo.deployed_url.length > 300 ? null : repo.deployed_url,
    evidence_warnings: ["Model evidence contains excerpts. Omitted text is not evidence of absence; the server validates against the complete saved sources."],
  });
  let textLimit = 600;
  let packet = selected.map((repo) => project(repo, textLimit));
  while (bytes(packet) > budget && textLimit > 75) { textLimit = Math.floor(textLimit / 2); packet = selected.map((repo) => project(repo, textLimit)); }
  const minimum = Math.min(3, repositories.length);
  if (bytes(packet) > budget) packet = packet.map((repo) => ({ ...repo, description: prefix(repo.description, 80), readme_summary: prefix(repo.readme_summary, 80), languages: repo.languages.slice(0, 3), dependency_frameworks: repo.dependency_frameworks.slice(0, 4), dependency_files: repo.dependency_files.slice(0, 1), manifests: repo.manifests.slice(0, 1), deployed_url: null }));
  while (bytes(packet) > budget && packet.length > minimum) packet.pop();
  if (bytes(packet) > budget) packet = packet.map((repo) => ({ ...repo, languages: repo.languages.slice(0, 1), dependency_frameworks: repo.dependency_frameworks.slice(0, 2), dependency_files: [], manifests: repo.manifests.slice(0, 1) }));
  if (bytes(packet) > budget) throw new CvGenerationError("MODEL_INPUT_TOO_LARGE", "The repository metadata exceeds the resume evidence budget. Shorten unusually long repository descriptions or dependency labels before retrying.");
  return packet;
}
