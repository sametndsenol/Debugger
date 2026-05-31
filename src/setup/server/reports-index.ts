import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathExists } from "../../utils/fs.js";

export type ReportSummary = {
  runId: string;
  status: "passed" | "failed" | "unknown";
  platform?: string;
  finishedAt?: string;
  summary?: {
    passed: number;
    failed: number;
    warnings: number;
    eventsCaptured: number;
  };
  htmlPath?: string;
  jsonPath?: string;
};

/**
 * Walks the reports directory and surfaces every run subdirectory that
 * contains a report.json (or, in degraded cases, just a report.html).
 *
 * The wizard's own "setup-session" subdir is deliberately filtered out —
 * that's the live proxy session, not a finished test run.
 */
export async function listReports(reportsDir: string): Promise<ReportSummary[]> {
  if (!(await pathExists(reportsDir))) return [];

  const entries = await readdir(reportsDir, { withFileTypes: true });
  const out: ReportSummary[] = [];

  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    if (ent.name === "setup-session") continue;
    const dir = join(reportsDir, ent.name);
    const jsonPath = join(dir, "report.json");
    const htmlPath = join(dir, "report.html");
    const hasJson = await pathExists(jsonPath);
    const hasHtml = await pathExists(htmlPath);
    if (!hasJson && !hasHtml) continue;

    const summary: ReportSummary = {
      runId: ent.name,
      status: "unknown",
      jsonPath: hasJson ? jsonPath : undefined,
      htmlPath: hasHtml ? htmlPath : undefined
    };

    if (hasJson) {
      try {
        const raw = await readFile(jsonPath, "utf8");
        const parsed = JSON.parse(raw) as Partial<{
          status: "passed" | "failed";
          platform: string;
          finishedAt: string;
          summary: ReportSummary["summary"];
        }>;
        if (parsed.status === "passed" || parsed.status === "failed") summary.status = parsed.status;
        if (typeof parsed.platform === "string") summary.platform = parsed.platform;
        if (typeof parsed.finishedAt === "string") summary.finishedAt = parsed.finishedAt;
        if (parsed.summary) summary.summary = parsed.summary;
      } catch {
        /* leave status=unknown */
      }
    }

    out.push(summary);
  }

  // newest first — fall back to mtime if the runId isn't a timestamp.
  const withMtime = await Promise.all(
    out.map(async (r) => {
      const dir = join(reportsDir, r.runId);
      const st = await stat(dir).catch(() => null);
      return { r, mtime: st?.mtimeMs ?? 0 };
    })
  );
  withMtime.sort((a, b) => b.mtime - a.mtime);
  return withMtime.map((x) => x.r);
}

export function resolveReportFile(reportsDir: string, runId: string, file: string): string | null {
  // Defense against path traversal: runId/file must be plain segments.
  if (!/^[A-Za-z0-9._-]+$/.test(runId)) return null;
  if (file !== "report.html" && file !== "report.json") return null;
  const abs = resolve(join(reportsDir, runId, file));
  const root = resolve(reportsDir);
  if (!abs.startsWith(root)) return null;
  return abs;
}
