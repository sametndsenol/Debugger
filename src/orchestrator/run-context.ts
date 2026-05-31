import { resolve, join } from "node:path";
import { nanoid } from "nanoid";
import type { AnalyticsTestConfig } from "../config/schema.js";
import { ensureDir } from "../utils/fs.js";
import { timestampSlug } from "../utils/time.js";

export type RunInput = {
  platform: "android" | "ios";
  appPath?: string;
  flowPath: string;
  expectPath: string;
  configPath?: string;
  runIdOverride?: string;
  cwd: string;
};

export type RunPaths = {
  root: string;
  rawRequests: string;
  normalizedEvents: string;
  reportJson: string;
  reportHtml: string;
  flowLog: string;
  proxyLog: string;
};

export type RunContext = {
  runId: string;
  startedAt: Date;
  input: RunInput;
  config: AnalyticsTestConfig;
  paths: RunPaths;
};

export async function createRunContext(
  input: RunInput,
  config: AnalyticsTestConfig
): Promise<RunContext> {
  const startedAt = new Date();
  const flowName = flowSlug(input.flowPath);
  const runId =
    input.runIdOverride ??
    `${flowName}-${timestampSlug(startedAt)}-${nanoid(6)}`;
  const root = resolve(input.cwd, config.reports.outputDir, runId);
  await ensureDir(root);

  const paths: RunPaths = {
    root,
    rawRequests: join(root, "raw-requests.jsonl"),
    normalizedEvents: join(root, "normalized-events.json"),
    reportJson: join(root, "report.json"),
    reportHtml: join(root, "report.html"),
    flowLog: join(root, "flow.log"),
    proxyLog: join(root, "proxy.log")
  };

  return { runId, startedAt, input, config, paths };
}

function flowSlug(flowPath: string): string {
  const base = flowPath.split(/[\\/]/).pop() ?? "flow";
  return base.replace(/\.[ya]ml$/i, "").replace(/[^a-zA-Z0-9-_]/g, "-");
}
