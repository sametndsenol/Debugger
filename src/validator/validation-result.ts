import type { NormalizedEvent } from "../normalizers/normalized-event.js";

export type CheckStatus = "passed" | "failed" | "warning";

export type ValidationCheck = {
  status: CheckStatus;
  field: string;
  rule: string;
  message: string;
};

export type ExpectationResult = {
  expectationId: string;
  vendor: string;
  event: string;
  status: CheckStatus;
  matchedEventIds: string[];
  checks: ValidationCheck[];
};

export type ValidationResult = {
  passedCount: number;
  failedCount: number;
  warningCount: number;
  results: ExpectationResult[];
  unmatchedEvents: NormalizedEvent[];
};
