import { describe, it, expect } from "vitest";
import { ExpectationFileSchema } from "../../src/validator/expectation-schema.js";

describe("ExpectationFileSchema", () => {
  it("accepts a well-formed expectation file", () => {
    const ok = ExpectationFileSchema.safeParse({
      flow: "login",
      expect: [
        {
          id: "login-fb",
          vendor: "firebase",
          event: "login_success",
          withinSeconds: 20,
          params: {
            method: { required: true, equals: "email" }
          }
        }
      ]
    });
    expect(ok.success).toBe(true);
  });

  it("rejects typo'd rule names instead of silently passing", () => {
    const bad = ExpectationFileSchema.safeParse({
      flow: "x",
      expect: [
        {
          id: "x",
          vendor: "firebase",
          event: "x",
          params: { method: { required: true, equal: "email" } }
        }
      ]
    });
    expect(bad.success).toBe(false);
  });

  it("requires at least one expectation", () => {
    const bad = ExpectationFileSchema.safeParse({ flow: "x", expect: [] });
    expect(bad.success).toBe(false);
  });
});
