import { z } from "zod";
import type { GithubEvidence } from "../agents/cv-generator/schemas";

const aliases: Record<string, string> = {
  react: "React", next: "Next.js", typescript: "TypeScript", express: "Express", fastapi: "FastAPI",
  django: "Django", flask: "Flask", vue: "Vue", nuxt: "Nuxt", svelte: "Svelte", vite: "Vite",
  pg: "PostgreSQL", psycopg: "PostgreSQL", "psycopg2-binary": "PostgreSQL", redis: "Redis",
  prisma: "Prisma", "@prisma/client": "Prisma", "drizzle-orm": "Drizzle ORM", tailwindcss: "Tailwind CSS",
  numpy: "NumPy", pandas: "pandas", torch: "PyTorch", tensorflow: "TensorFlow", pytest: "pytest",
  jest: "Jest", vitest: "Vitest", "@playwright/test": "Playwright", "@angular/core": "Angular",
};
function technologyLabel(value: string) {
  const key = value.trim().toLowerCase();
  return Object.hasOwn(aliases, key) ? aliases[key] : value;
}
export function canonicalTechnology(value: string) {
  return technologyLabel(value).toLowerCase().replace(/[\s._-]/g, "");
}
export const knownTechnologyNames = [...new Set([...Object.values(aliases),
  "JavaScript", "TypeScript", "Python", "Java", "C++", "C#", ".NET", "Rust", "Solidity", "Ruby", "PHP", "Swift", "Kotlin",
  "Docker", "Kubernetes", "AWS", "Azure", "Google Cloud", "PostgreSQL", "MySQL", "MongoDB", "SQLite", "Kafka", "RabbitMQ",
  "Linux", "HTML", "CSS", "GraphQL", "REST", "Node.js", "Spring Boot", "Firebase", "GitHub Actions", "Terraform", "Ansible",
])];
export function safeEvidencePath(path: string) {
  const parts = path.split("/");
  return path.length <= 500 && !/[\\:\x00-\x1f]/.test(path)
    && parts.every((part) => part !== "" && part !== "." && part !== ".." && !["node_modules", "vendor", ".git"].includes(part));
}
export function isEvidenceFile(path: string) {
  return /(?:^|\/)(?:package\.json|requirements[\w.-]*\.txt|Dockerfile(?:\.[\w-]+)?)$/.test(path)
    || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path);
}
const dependenciesSchema = z.object({
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
  peerDependencies: z.record(z.string(), z.string()).optional(),
});
export function extractTechnologies(manifests: GithubEvidence["manifests"], warnings: string[]) {
  const names = new Set<string>();
  for (const { path, content } of manifests) {
    if (path.endsWith("package.json")) {
      try {
        const parsed = dependenciesSchema.parse(JSON.parse(content));
        for (const key of Object.keys({ ...parsed.dependencies, ...parsed.devDependencies, ...parsed.peerDependencies })) names.add(technologyLabel(key));
      } catch { warnings.push(`Could not parse ${path}; no dependencies inferred from it.`); }
    } else if (/requirements[\w.-]*\.txt$/.test(path)) {
      for (const line of content.split(/\r?\n/)) {
        const name = line.trim().match(/^([a-z\d][\w.-]*)(?:\[[^\]]+\])?(?=\s|[<=>~!;@]|$)/i)?.[1];
        if (name) names.add(technologyLabel(name));
      }
    } else if (/(?:^|\/)Dockerfile/.test(path)) {
      if (/^\s*(?:FROM|RUN|COPY|ADD|ENTRYPOINT|CMD)\s/im.test(content)) names.add("Docker");
      if (/^FROM\s+(?:--platform=\S+\s+)?node(?=[:@\s]|$)/im.test(content)) names.add("Node.js");
    } else if (path.startsWith(".github/workflows/")) names.add("GitHub Actions");
  }
  return [...names].slice(0, 300);
}
