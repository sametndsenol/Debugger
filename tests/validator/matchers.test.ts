import { describe, it, expect } from "vitest";
import { validateParam } from "../../src/validator/matchers.js";

describe("validateParam", () => {
  it("fails on a missing required value", () => {
    const checks = validateParam("foo", undefined, { required: true });
    expect(checks).toHaveLength(1);
    expect(checks[0]!.status).toBe("failed");
    expect(checks[0]!.rule).toBe("required");
  });

  it("passes through when value is missing and not required", () => {
    const checks = validateParam("foo", undefined, { type: "string" });
    expect(checks.every((c) => c.status === "passed")).toBe(true);
  });

  it("checks type strictly", () => {
    expect(validateParam("v", 5, { type: "number" }).every((c) => c.status === "passed")).toBe(true);
    expect(validateParam("v", "5", { type: "number" }).some((c) => c.status === "failed")).toBe(true);
    expect(validateParam("v", [], { type: "array" }).every((c) => c.status === "passed")).toBe(true);
    expect(validateParam("v", {}, { type: "object" }).every((c) => c.status === "passed")).toBe(true);
  });

  it("equals / notEquals / oneOf with deep equality", () => {
    expect(validateParam("v", "TRY", { equals: "TRY" }).every((c) => c.status === "passed")).toBe(true);
    expect(validateParam("v", "USD", { equals: "TRY" }).some((c) => c.status === "failed")).toBe(true);
    expect(validateParam("v", "USD", { notEquals: "TRY" }).every((c) => c.status === "passed")).toBe(true);
    expect(validateParam("v", "x", { oneOf: ["a", "b", "x"] }).every((c) => c.status === "passed")).toBe(true);
    expect(validateParam("v", "z", { oneOf: ["a", "b", "x"] }).some((c) => c.status === "failed")).toBe(true);
  });

  it("regex match", () => {
    expect(validateParam("v", "ORD-123", { matches: "^ORD-[0-9]+$" }).every((c) => c.status === "passed")).toBe(true);
    expect(validateParam("v", "WRONG", { matches: "^ORD-[0-9]+$" }).some((c) => c.status === "failed")).toBe(true);
    expect(validateParam("v", 42, { matches: "^x$" }).some((c) => c.status === "failed")).toBe(true);
  });

  it("min/max bounds on numbers", () => {
    expect(validateParam("v", 10, { min: 1, max: 100 }).every((c) => c.status === "passed")).toBe(true);
    expect(validateParam("v", 0, { min: 1 }).some((c) => c.status === "failed")).toBe(true);
    expect(validateParam("v", 1000, { max: 100 }).some((c) => c.status === "failed")).toBe(true);
    expect(validateParam("v", "5", { min: 1 }).some((c) => c.status === "failed")).toBe(true);
  });

  it("contains on strings", () => {
    expect(validateParam("v", "checkout-success", { contains: "success" }).every((c) => c.status === "passed")).toBe(true);
    expect(validateParam("v", "checkout-fail", { contains: "success" }).some((c) => c.status === "failed")).toBe(true);
  });

  it("allowNull controls null handling", () => {
    expect(validateParam("v", null, { allowNull: true }).every((c) => c.status === "passed")).toBe(true);
    expect(validateParam("v", null, { allowNull: false }).some((c) => c.status === "failed")).toBe(true);
  });
});
