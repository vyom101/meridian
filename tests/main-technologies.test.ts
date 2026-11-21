import { expect, it } from "vitest";
import { mainTechnologies } from "../src/lib/dashboard/presentation";

// Real dependency lists from public repositories, as GitHub evidence stores them.
const aegis = ["TypeScript", "Solidity", "CSS", "Dockerfile", "JavaScript", "Docker", "Node.js", "@auth/prisma-adapter", "@libsql/client", "@metamask/providers", "@prisma/adapter-libsql", "Prisma", "@radix-ui/react-dialog", "@types/leaflet", "class-variance-authority", "clsx", "ethers", "firebase", "framer-motion", "leaflet", "lucide-react", "Next.js", "next-auth", "razorpay", "React", "react-dom", "react-leaflet", "@nomicfoundation/hardhat-toolbox", "@openzeppelin/contracts", "@types/node", "chai", "cross-env", "eslint", "eslint-config-next", "hardhat", "hardhat-gas-reporter", "postcss", "solidity-coverage", "Tailwind CSS", "ts-node", "tsx", "typechain", "GitHub Actions"];

it("shows a project's languages and main frameworks, not every dependency", () => {
  const { shown, more } = mainTechnologies(aegis);
  expect(shown).toEqual(["TypeScript", "Solidity", "CSS", "Dockerfile", "JavaScript", "Docker", "Node.js", "Prisma"]);
  expect(shown.some((name) => name.startsWith("@") || /eslint|types|hardhat-|coverage/.test(name))).toBe(false);
  expect(more).toBeGreaterThan(0);
});

it("keeps short lists whole and skips duplicates", () => {
  expect(mainTechnologies(["Python", "python", "FastAPI", "@types/node"])).toEqual({ shown: ["Python", "FastAPI"], more: 0 });
  expect(mainTechnologies([])).toEqual({ shown: [], more: 0 });
});
