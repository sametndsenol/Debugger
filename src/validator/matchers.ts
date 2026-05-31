import type { ParamRule } from "./expectation-schema.js";
import type { ValidationCheck } from "./validation-result.js";

function pass(field: string, rule: string, message: string): ValidationCheck {
  return { status: "passed", field, rule, message };
}

function fail(field: string, rule: string, message: string): ValidationCheck {
  return { status: "failed", field, rule, message };
}

function actualType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

export function validateParam(
  paramName: string,
  actualValue: unknown,
  rule: ParamRule
): ValidationCheck[] {
  const checks: ValidationCheck[] = [];

  const isMissing = actualValue === undefined;
  const isNull = actualValue === null;

  if (rule.required && isMissing) {
    checks.push(fail(paramName, "required", `Param is missing`));
    return checks;
  }
  if (isMissing) {
    return [pass(paramName, "optional", `Param not present (and not required)`)];
  }

  if (isNull && !rule.allowNull) {
    checks.push(fail(paramName, "allowNull", `Value is null but allowNull is not set`));
    return checks;
  }

  if (rule.type !== undefined) {
    const t = actualType(actualValue);
    const want = rule.type;
    const ok =
      (want === "array" && Array.isArray(actualValue)) ||
      (want === "object" && t === "object" && !Array.isArray(actualValue)) ||
      (want !== "array" && want !== "object" && t === want);
    checks.push(
      ok
        ? pass(paramName, "type", `type is ${want}`)
        : fail(paramName, "type", `Expected ${want}, got ${t}`)
    );
  }

  if (rule.equals !== undefined) {
    const eq = deepEquals(actualValue, rule.equals);
    checks.push(
      eq
        ? pass(paramName, "equals", `equals ${stringify(rule.equals)}`)
        : fail(
            paramName,
            "equals",
            `Expected ${stringify(rule.equals)}, got ${stringify(actualValue)}`
          )
    );
  }

  if (rule.notEquals !== undefined) {
    const eq = deepEquals(actualValue, rule.notEquals);
    checks.push(
      eq
        ? fail(paramName, "notEquals", `Value should not equal ${stringify(rule.notEquals)}`)
        : pass(paramName, "notEquals", `value is not ${stringify(rule.notEquals)}`)
    );
  }

  if (rule.oneOf !== undefined) {
    const ok = rule.oneOf.some((c) => deepEquals(actualValue, c));
    checks.push(
      ok
        ? pass(paramName, "oneOf", `value is one of ${stringify(rule.oneOf)}`)
        : fail(
            paramName,
            "oneOf",
            `Value ${stringify(actualValue)} is not in ${stringify(rule.oneOf)}`
          )
    );
  }

  if (rule.matches !== undefined) {
    if (typeof actualValue !== "string") {
      checks.push(fail(paramName, "matches", `Cannot regex-match non-string ${actualType(actualValue)}`));
    } else {
      let regex: RegExp;
      try {
        regex = new RegExp(rule.matches);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        checks.push(fail(paramName, "matches", `Invalid regex /${rule.matches}/: ${msg}`));
        regex = /(?!)/;
      }
      checks.push(
        regex.test(actualValue)
          ? pass(paramName, "matches", `matches /${rule.matches}/`)
          : fail(paramName, "matches", `Value ${stringify(actualValue)} does not match /${rule.matches}/`)
      );
    }
  }

  if (rule.min !== undefined) {
    if (typeof actualValue !== "number") {
      checks.push(fail(paramName, "min", `min requires a number, got ${actualType(actualValue)}`));
    } else if (actualValue < rule.min) {
      checks.push(fail(paramName, "min", `Expected >= ${rule.min}, got ${actualValue}`));
    } else {
      checks.push(pass(paramName, "min", `>= ${rule.min}`));
    }
  }

  if (rule.max !== undefined) {
    if (typeof actualValue !== "number") {
      checks.push(fail(paramName, "max", `max requires a number, got ${actualType(actualValue)}`));
    } else if (actualValue > rule.max) {
      checks.push(fail(paramName, "max", `Expected <= ${rule.max}, got ${actualValue}`));
    } else {
      checks.push(pass(paramName, "max", `<= ${rule.max}`));
    }
  }

  if (rule.contains !== undefined) {
    if (typeof actualValue !== "string") {
      checks.push(
        fail(paramName, "contains", `contains requires a string, got ${actualType(actualValue)}`)
      );
    } else if (!actualValue.includes(rule.contains)) {
      checks.push(fail(paramName, "contains", `Value does not contain ${stringify(rule.contains)}`));
    } else {
      checks.push(pass(paramName, "contains", `contains ${stringify(rule.contains)}`));
    }
  }

  if (checks.length === 0) {
    checks.push(pass(paramName, "present", `present`));
  }

  return checks;
}

function deepEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => deepEquals(v, b[i]));
  }
  if (typeof a === "object" && typeof b === "object") {
    const aKeys = Object.keys(a as object).sort();
    const bKeys = Object.keys(b as object).sort();
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every(
      (k, i) =>
        k === bKeys[i] &&
        deepEquals((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])
    );
  }
  return false;
}

function stringify(v: unknown): string {
  if (typeof v === "string") return JSON.stringify(v);
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}
