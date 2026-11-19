import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingRoot: process.cwd(),
  outputFileTracingIncludes: { "/api/workspace/applications/*/resume/versions/*/pdf": ["./public/fonts/resume/*.ttf", "./public/fonts/resume/OFL.txt"], "/api/workspace/cv-pdf": ["./public/fonts/resume/*.ttf", "./public/fonts/resume/OFL.txt"] },
  turbopack: { root: process.cwd() },
};

export default nextConfig;
