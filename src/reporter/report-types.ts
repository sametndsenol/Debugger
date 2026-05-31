import type { ValidationResult } from "../validator/validation-result.js";
import type { FlowResult } from "../runner/app-runner.js";
import type { NormalizedEvent } from "../normalizers/normalized-event.js";

export type RunReport = {
  schemaVersion: 1;
  runId: string;
  status: "passed" | "failed";
  platform: "android" | "ios";
  app?: string;
  flow: string;
  expectation: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  summary: {
    passed: number;
    failed: number;
    warnings: number;
    eventsCaptured: number;
  };
  flowResult: FlowResult;
  validation: ValidationResult;
  events: NormalizedEvent[];
};
