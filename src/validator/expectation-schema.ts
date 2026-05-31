import { z } from "zod";
import { VendorSchema } from "../config/schema.js";

const ParamRuleSchema = z
  .object({
    required: z.boolean().optional(),
    type: z.enum(["string", "number", "boolean", "object", "array"]).optional(),
    equals: z.unknown().optional(),
    notEquals: z.unknown().optional(),
    oneOf: z.array(z.unknown()).optional(),
    matches: z.string().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    contains: z.string().optional(),
    allowNull: z.boolean().optional()
  })
  .strict();

export type ParamRule = z.infer<typeof ParamRuleSchema>;

const WhereRuleSchema = ParamRuleSchema;

const TokenRuleSchema = z
  .object({
    required: z.boolean().optional(),
    equals: z.string()
  })
  .strict();

export const EventExpectationSchema = z
  .object({
    id: z.string().min(1),
    vendor: VendorSchema,
    event: z.string().min(1),
    token: TokenRuleSchema.optional(),
    withinSeconds: z.number().int().min(1).optional(),
    duplicate: z.enum(["allow", "forbid"]).default("allow"),
    where: z.record(z.string(), WhereRuleSchema).optional(),
    params: z.record(z.string(), ParamRuleSchema).optional()
  })
  .strict();

export type EventExpectation = z.infer<typeof EventExpectationSchema>;

export const ExpectationFileSchema = z
  .object({
    flow: z.string().min(1),
    timeoutSeconds: z.number().int().min(1).default(60),
    expect: z.array(EventExpectationSchema).min(1)
  })
  .strict();

export type ExpectationFile = z.infer<typeof ExpectationFileSchema>;
