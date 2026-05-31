import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { listReports, resolveReportFile } from "../../src/setup/server/reports-index.js";

describe("reports index", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "at-reports-"));
    // A real passed run (JSON + HTML).
    await mkdir(join(dir, "run-2026-01-01_010101"), { recursive: true });
    await writeFile(
      join(dir, "run-2026-01-01_010101", "report.json"),
      JSON.stringify({
        schemaVersion: 1,
        runId: "run-2026-01-01_010101",
        status: "passed",
        platform: "android",
        finishedAt: "2026-01-01T01:02:03.000Z",
        summary: { passed: 4, failed: 0, warnings: 0, eventsCaptured: 12 }
      }),
      "utf8"
    );
    await writeFile(join(dir, "run-2026-01-01_010101", "report.html"), "<html>passed</html>", "utf8");

    // A failed run with only JSON (no HTML).
    await mkdir(join(dir, "run-2026-01-02_020202"), { recursive: true });
    await writeFile(
      join(dir, "run-2026-01-02_020202", "report.json"),
      JSON.stringify({
        runId: "run-2026-01-02_020202",
        status: "failed",
        platform: "ios",
        finishedAt: "2026-01-02T02:03:04.000Z",
        summary: { passed: 1, failed: 2, warnings: 0, eventsCaptured: 5 }
      }),
      "utf8"
    );

    // The wizard's live setup-session dir should be filtered out.
    await mkdir(join(dir, "setup-session"), { recursive: true });
    await writeFile(join(dir, "setup-session", "raw-requests.jsonl"), "", "utf8");

    // An empty/orphan dir should be ignored too.
    await mkdir(join(dir, "empty-dir"), { recursive: true });
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("lists only real reports and parses status + summary", async () => {
    const list = await listReports(dir);
    const ids = list.map((r) => r.runId).sort();
    expect(ids).toEqual(["run-2026-01-01_010101", "run-2026-01-02_020202"]);

    const passed = list.find((r) => r.runId === "run-2026-01-01_010101");
    expect(passed?.status).toBe("passed");
    expect(passed?.platform).toBe("android");
    expect(passed?.summary?.eventsCaptured).toBe(12);
    expect(passed?.htmlPath).toBeDefined();

    const failed = list.find((r) => r.runId === "run-2026-01-02_020202");
    expect(failed?.status).toBe("failed");
    expect(failed?.htmlPath).toBeUndefined();
  });

  it("returns [] for a non-existent reports dir", async () => {
    const out = await listReports(join(dir, "does-not-exist"));
    expect(out).toEqual([]);
  });

  it("resolveReportFile rejects path traversal and unknown files", () => {
    expect(resolveReportFile(dir, "../../etc", "report.json")).toBeNull();
    expect(resolveReportFile(dir, "..", "report.json")).toBeNull();
    expect(resolveReportFile(dir, "run-2026-01-01_010101", "evil.sh")).toBeNull();
    const ok = resolveReportFile(dir, "run-2026-01-01_010101", "report.json");
    expect(ok).toBeTruthy();
    expect(ok!.endsWith("report.json")).toBe(true);
  });
});
