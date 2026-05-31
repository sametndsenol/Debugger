import { log } from "../utils/log.js";
import type { RunReport } from "./report-types.js";

export function printTerminalReport(report: RunReport): void {
  log.header("Flow:");
  if (report.flowResult.status === "passed") {
    log.pass(`Maestro flow completed in ${(report.flowResult.durationMs / 1000).toFixed(1)}s`);
  } else {
    log.fail(`Maestro flow failed (exit ${report.flowResult.exitCode})`);
  }

  log.header("Events:");
  for (const r of report.validation.results) {
    const label = `${r.vendor}.${r.event} [${r.expectationId}]`;
    if (r.status === "passed") {
      log.pass(label);
    } else {
      log.fail(label);
    }
    for (const c of r.checks) {
      if (c.status === "failed") {
        log.fail(`  ${c.field} ${c.rule}: ${c.message}`);
      } else if (c.status === "warning") {
        log.warn(`  ${c.field} ${c.rule}: ${c.message}`);
      } else {
        log.dim(`  ${c.field} ${c.rule}: ${c.message}`);
      }
    }
  }

  if (report.validation.unmatchedEvents.length > 0) {
    log.header("Unmatched captured events:");
    for (const e of report.validation.unmatchedEvents) {
      log.dim(`  ${e.vendor}.${e.event}  (${e.source})`);
    }
  }

  log.header("Summary:");
  log.info(`${report.summary.passed} passed`);
  log.info(`${report.summary.failed} failed`);
  if (report.summary.warnings > 0) log.info(`${report.summary.warnings} warnings`);
  log.info(`${report.summary.eventsCaptured} events captured`);
}
