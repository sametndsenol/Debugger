import { z } from "zod";
import { VendorSchema } from "../config/schema.js";

/**
 * Canonical spec — the single, app/language-agnostic shape that every
 * heterogeneous "case document" is normalized INTO by the AI ingestion step.
 *
 * Whatever the tester pastes (Swift / Kotlin / JS / GTM table / prose), the AI
 * maps it to this structure. Everything downstream (the deterministic
 * comparison engine, coverage, report) only ever reads this — so it is
 * agnostic to how the doc was written.
 *
 * Design notes that come straight from the real Defacto case doc:
 *  - The doc gives ONE example per event with SAMPLE values, so we never
 *    equality-match a value unless the field is genuinely constant. Each param
 *    is classified `match: "fixed"` (e.g. item_brand = "DeFacto", check equals)
 *    vs `match: "dynamic"` (e.g. item_id / price, check presence + type only).
 *  - Ecommerce params live inside the GA4/Firebase `items[]` array, so a param
 *    carries a `scope`: "event" (top-level) or "item" (applies to each element
 *    of items[]).
 *  - Comments encode semantic rules (price = discounted, item_initial_price =
 *    real undiscounted -> price <= item_initial_price). Those become `rules`.
 *  - Placeholders in the doc (e.g. item_list_id = "Case Dokümanında") mean
 *    "must be a real non-empty value at runtime" -> required + a `ne` rule
 *    against the placeholder literal so a leaked placeholder is flagged.
 */

export const ParamTypeSchema = z.enum([
  "string",
  "number",
  "integer",
  "boolean",
  "array",
  "object",
  "url"
]);
export type ParamType = z.infer<typeof ParamTypeSchema>;

export const ParamScopeSchema = z.enum(["event", "item"]);
export type ParamScope = z.infer<typeof ParamScopeSchema>;

export const SpecParamSchema = z
  .object({
    /** Wire key as it appears on the network, e.g. "item_id", "value". */
    key: z.string().min(1),
    type: ParamTypeSchema.optional(),
    required: z.boolean().default(true),
    /** fixed -> value should equal `equals`; dynamic -> presence + type only. */
    match: z.enum(["fixed", "dynamic"]).default("dynamic"),
    equals: z.union([z.string(), z.number(), z.boolean()]).optional(),
    /** "event" = top-level param; "item" = applies to each items[] element. */
    scope: ParamScopeSchema.default("event"),
    /** Original SDK constant / source comment, for the review screen. */
    note: z.string().optional()
  })
  .strict();
export type SpecParam = z.infer<typeof SpecParamSchema>;

export const SpecRuleSchema = z
  .object({
    op: z.enum(["lte", "gte", "lt", "gt", "eq", "ne", "nonEmpty", "matches"]),
    /** Param key the rule applies to. */
    left: z.string().min(1),
    /** Comparison operand: a literal, or another param key when rightKind=param. */
    right: z.union([z.string(), z.number()]).optional(),
    rightKind: z.enum(["literal", "param"]).default("literal"),
    scope: ParamScopeSchema.default("event"),
    note: z.string().optional()
  })
  .strict();
export type SpecRule = z.infer<typeof SpecRuleSchema>;

export const SpecEventSchema = z
  .object({
    /** Reporting/event name, e.g. "add_to_cart", "purchase". */
    event: z.string().min(1),
    vendor: VendorSchema.optional(),
    description: z.string().optional(),
    params: z.array(SpecParamSchema).default([]),
    rules: z.array(SpecRuleSchema).default([])
  })
  .strict();
export type SpecEvent = z.infer<typeof SpecEventSchema>;

export const CanonicalSpecSchema = z
  .object({
    /** App / project name if the doc names one. */
    app: z.string().optional(),
    /** Free-text notes the AI wants to surface (assumptions, ambiguities). */
    notes: z.string().optional(),
    events: z.array(SpecEventSchema).min(1)
  })
  .strict();
export type CanonicalSpec = z.infer<typeof CanonicalSpecSchema>;

/**
 * Recursively drop null values. LLMs habitually emit optional fields as
 * `null` rather than omitting them (e.g. `"app": null`, `"equals": null`),
 * which a strict `.optional()` schema rejects. Since no field in this schema
 * uses null meaningfully, stripping nulls before validation is safe and makes
 * the parser tolerant of that very common model quirk.
 */
function stripNulls<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((v) => stripNulls(v)) as unknown as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === null) continue;
      out[k] = stripNulls(v);
    }
    return out as unknown as T;
  }
  return value;
}

/** Parse + validate an untrusted object (e.g. AI output) into a CanonicalSpec. */
export function parseCanonicalSpec(raw: unknown): CanonicalSpec {
  const result = CanonicalSpecSchema.safeParse(stripNulls(raw));
  if (!result.success) {
    const issues = result.error.errors
      .map((e) => `  - ${e.path.join(".") || "<root>"}: ${e.message}`)
      .join("\n");
    throw new Error(`Spec did not match the expected shape:\n${issues}`);
  }
  return result.data;
}
