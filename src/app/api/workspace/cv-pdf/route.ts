import { cvPdfHandler } from "@/lib/resumes/cv-pdf-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = cvPdfHandler;
