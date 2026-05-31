import { parse as parseYaml } from "yaml";
import { ExpectationFileSchema, type EventExpectation, type ExpectationFile } from "./expectation-schema.js";
import { validateParam } from "./matchers.js";
import type { ValidationCheck, ValidationResult, ExpectationResult } from "./validation-result.js";
import type { NormalizedEvent } from "../normalizers/normalized-event.js";
import { readText } from "../utils/fs.js";
import { diffSeconds } from "../utils/time.js";

export async function readExpectationFile(path: string): Promise<ExpectationFile> {
  const raw = await readText(path);
  const parsed = parseYaml(raw);
  const result = ExpectationFileSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.errors
      .map((e) => `  - ${e.path.join(".") || "<root>"}: ${e.message}`)
      .join("\n");
    throw new Error(`Invalid expectation file ${path}:\n${issues}`);
  }
  return result.data;
}

export function validateExpectations(
  file: ExpectationFile,
  events: NormalizedEvent[],
  runStartedAt: Date
): ValidationResult {
  const matchedIds = new Set<string>();
  const results: ExpectationResult[] = [];

  for (const expectation of file.expect) {
    const result = validateOne(expectation, events, runStartedAt);
    for (const id of result.matchedEventIds) matchedIds.add(id);
    results.push(result);
  }

  let passed = 0;
  let failed = 0;
  let warnings = 0;
  for (const r of results) {
    if (r.status === "passed") passed += 1;
    else if (r.status === "failed") failed += 1;
    else warnings += 1;
  }

  const unmatched = events.filter((e) => !matchedIds.has(e.id));

  return {
    passedCount: passed,
    failedCount: failed,
    warningCount: warnings,
    results,
    unmatchedEvents: unmatched
  };
}

function validateOne(
  expectation: EventExpectation,
  events: NormalizedEvent[],
  runStartedAt: Date
): ExpectationResult {
  const candidates = events.filter((e) => isCandidate(e, expectation, runStartedAt));
  const checks: ValidationCheck[] = [];

  if (candidates.length === 0) {
    checks.push({
      status: "failed",
      field: "<event>",
      rule: "received",
      message: messageNoMatch(expectation)
    });
    return {
      expectationId: expectation.id,
      vendor: expectation.vendor,
      event: expectation.event,
      status: "failed",
      matchedEventIds: [],
      checks
    };
  }

  checks.push({
    status: "passed",
    field: "<event>",
    rule: "received",
    message: `${candidates.length} ${expectation.vendor}.${expectation.event} event(s) captured`
  });

  if (expectation.duplicate === "forbid" && candidates.length > 1) {
    checks.push({
      status: "failed",
      field: "<event>",
      rule: "duplicate",
      message: `Expected exactly 1 ${expectation.vendor}.${expectation.event}, got ${candidates.length}`
    });
  }

  const primary = candidates[0]!;

  if (expectation.params) {
    for (const [paramName, rule] of Object.entries(expectation.params)) {
      const actual = primary.params[paramName];
      const paramChecks = validateParam(`params.${paramName}`, actual, rule);
      checks.push(...paramChecks);
    }
  }

  const status: ExpectationResult["status"] = checks.some((c) => c.status === "failed")
    ? "failed"
    : "passed";

  return {
    expectationId: expectation.id,
    vendor: expectation.vendor,
    event: expectation.event,
    status,
    matchedEventIds: candidates.map((c) => c.id),
    checks
  };
}

function isCandidate(
  event: NormalizedEvent,
  expectation: EventExpectation,
  runStartedAt: Date
): boolean {
  if (event.vendor !== expectation.vendor) return false;
  if (event.event !== expectation.event) return false;

  if (expectation.token) {
    const tokenValue = event.params.token ?? event.params.event_token;
    if (tokenValue !== expectation.token.equals) return false;
  }

  if (expectation.withinSeconds !== undefined) {
    const secs = diffSeconds(runStartedAt, new Date(event.receivedAt));
    if (secs < 0 || secs > expectation.withinSeconds) return false;
  }

  if (expectation.where) {
    for (const [path, rule] of Object.entries(expectation.where)) {
      const value = resolvePath(event, path);
      const subChecks = validateParam(path, value, rule);
      if (subChecks.some((c) => c.status === "failed")) return false;
    }
  }

  return true;
}

function resolvePath(event: NormalizedEvent, path: string): unknown {
  const parts = path.split(".");
  let cur: unknown = event;
  for (const p of parts) {
    if (cur === null || cur === undefined) return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

function messageNoMatch(expectation: EventExpectation): string {
  const parts = [`${expectation.vendor}.${expectation.event} not received`];
  if (expectation.withinSeconds !== undefined) {
    parts.push(`within ${expectation.withinSeconds}s`);
  }
  if (expectation.token) {
    parts.push(`with token=${expectation.token.equals}`);
  }
  return parts.join(" ");
}
