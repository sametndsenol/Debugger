import { writeJson } from "../utils/fs.js";
import type { RunReport } from "./report-types.js";

export async function writeJsonReport(path: string, report: RunReport): Promise<void> {
  await writeJson(path, report);
}
