import { readJson, writeJson } from "../../utils/fs.js";
import { readExpectationFile, validateExpectations } from "../../validator/validate.js";
import type { NormalizedEvent } from "../../normalizers/normalized-event.js";
import { log } from "../../utils/log.js";

export type ValidateOptions = {
  events: string;
  expect: string;
  out?: string;
  runStartedAt?: string;
};

export async function runValidate(_cwd: string, options: ValidateOptions): Promise<number> {
  try {
    const events = await readJson<NormalizedEvent[]>(options.events);
    const file = await readExpectationFile(options.expect);
    const startedAt = options.runStartedAt
      ? new Date(options.runStartedAt)
      : new Date(Math.min(...events.map((e) => new Date(e.receivedAt).getTime())) || Date.now());
    const result = validateExpectations(file, events, startedAt);

    for (const r of result.results) {
      if (r.status === "passed") log.pass(`${r.vendor}.${r.event} [${r.expectationId}]`);
      else log.fail(`${r.vendor}.${r.event} [${r.expectationId}]`);
      for (const c of r.checks) {
        if (c.status === "failed") log.fail(`  ${c.field} ${c.rule}: ${c.message}`);
        else log.dim(`  ${c.field} ${c.rule}: ${c.message}`);
      }
    }

    log.info(`${result.passedCount} passed, ${result.failedCount} failed`);
    if (options.out) {
      await writeJson(options.out, result);
      log.dim(`Wrote ${options.out}`);
    }
    return result.failedCount > 0 ? 1 : 0;
  } catch (err) {
    log.error((err as Error).message);
    return 2;
  }
}
