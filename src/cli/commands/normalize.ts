import { readCapturedRequests } from "../../orchestrator/read-captured.js";
import { normalizeRequests } from "../../normalizers/normalize.js";
import { writeJson } from "../../utils/fs.js";
import { log } from "../../utils/log.js";

export type NormalizeOptions = {
  raw: string;
  out: string;
  includeUnknown?: boolean;
};

export async function runNormalize(_cwd: string, options: NormalizeOptions): Promise<number> {
  try {
    const reqs = await readCapturedRequests(options.raw);
    const events = normalizeRequests(reqs, { includeUnknown: options.includeUnknown });
    await writeJson(options.out, events);
    log.pass(`Normalized ${events.length} event(s) from ${reqs.length} request(s) → ${options.out}`);
    return 0;
  } catch (err) {
    log.error((err as Error).message);
    return 1;
  }
}
