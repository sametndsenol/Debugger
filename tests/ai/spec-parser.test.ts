import { describe, it, expect } from "vitest";
import { buildSpecMessages, parseSpecResponse, parseSpecWithClaude, parseSpecWithProvider } from "../../src/ai/spec-parser.js";

const SAMPLE_SPEC = {
  app: "Defacto",
  events: [
    {
      event: "add_to_cart",
      vendor: "firebase",
      params: [
        { key: "item_id", type: "string", required: true, match: "dynamic", scope: "item" },
        { key: "item_brand", type: "string", required: true, match: "fixed", equals: "DeFacto", scope: "item" }
      ],
      rules: [{ op: "lte", left: "price", right: "item_initial_price", rightKind: "param", scope: "item" }]
    }
  ]
};

describe("buildSpecMessages", () => {
  it("includes the SDK-constant mapping and fixed/dynamic guidance", () => {
    const { system, user } = buildSpecMessages("let x = AnalyticsParameterItemID");
    expect(system).toMatch(/AnalyticsParameterItemID/);
    expect(system).toMatch(/match="fixed"/);
    expect(system).toMatch(/items\[\]/);
    expect(user).toContain("AnalyticsParameterItemID");
  });
});

describe("parseSpecResponse", () => {
  it("parses a bare JSON object", () => {
    const spec = parseSpecResponse(JSON.stringify(SAMPLE_SPEC));
    expect(spec.events[0]!.event).toBe("add_to_cart");
  });

  it("parses JSON wrapped in a ```json fence with surrounding prose", () => {
    const text = "Here is your spec:\n\n```json\n" + JSON.stringify(SAMPLE_SPEC) + "\n```\nLet me know!";
    const spec = parseSpecResponse(text);
    expect(spec.app).toBe("Defacto");
    expect(spec.events[0]!.params).toHaveLength(2);
  });

  it("throws when no JSON object is present", () => {
    expect(() => parseSpecResponse("sorry, I could not parse that")).toThrow(/JSON object/i);
  });

  it("throws a schema error when the JSON does not match", () => {
    expect(() => parseSpecResponse(JSON.stringify({ events: [] }))).toThrow(/shape/i);
  });
});

describe("parseSpecWithClaude", () => {
  function fakeFetch(status: number, payload: unknown): typeof fetch {
    return (async () =>
      ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => payload,
        text: async () => (typeof payload === "string" ? payload : JSON.stringify(payload))
      }) as unknown as Response) as unknown as typeof fetch;
  }

  it("returns ok with a validated spec on a good Claude response", async () => {
    const res = await parseSpecWithClaude({
      apiKey: "sk-test",
      model: "claude-haiku-4-5-20251001",
      doc: "AnalyticsParameterItemID ...",
      fetchImpl: fakeFetch(200, { content: [{ type: "text", text: JSON.stringify(SAMPLE_SPEC) }] })
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.spec.events[0]!.event).toBe("add_to_cart");
  });

  it("returns an error on a non-2xx API response", async () => {
    const res = await parseSpecWithClaude({
      apiKey: "bad",
      model: "claude-haiku-4-5-20251001",
      doc: "x",
      fetchImpl: fakeFetch(401, { error: { message: "invalid x-api-key" } })
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/401/);
  });

  it("returns an error when the model output is not valid spec JSON", async () => {
    const res = await parseSpecWithClaude({
      apiKey: "sk-test",
      model: "claude-haiku-4-5-20251001",
      doc: "x",
      fetchImpl: fakeFetch(200, { content: [{ type: "text", text: "no json here" }] })
    });
    expect(res.ok).toBe(false);
  });

  it("parses a Gemini (generateContent) response shape", async () => {
    let calledUrl = "";
    const fetchImpl = (async (url: string) => {
      calledUrl = url;
      return {
        ok: true, status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(SAMPLE_SPEC) }] } }] }),
        text: async () => ""
      } as unknown as Response;
    }) as unknown as typeof fetch;
    const res = await parseSpecWithProvider({
      provider: "gemini", apiKey: "AIza-x", model: "gemini-2.5-flash", doc: "x", fetchImpl
    });
    expect(res.ok).toBe(true);
    expect(calledUrl).toContain("generativelanguage.googleapis.com");
    expect(calledUrl).toContain("gemini-2.5-flash");
  });

  it("parses an OpenAI-compatible response and honors the base URL", async () => {
    let calledUrl = "";
    const fetchImpl = (async (url: string) => {
      calledUrl = url;
      return {
        ok: true, status: 200,
        json: async () => ({ choices: [{ message: { content: JSON.stringify(SAMPLE_SPEC) } }] }),
        text: async () => ""
      } as unknown as Response;
    }) as unknown as typeof fetch;
    const res = await parseSpecWithProvider({
      provider: "openai", apiKey: "sk-x", model: "google/gemini-2.5-flash",
      baseUrl: "https://openrouter.ai/api/v1", doc: "x", fetchImpl
    });
    expect(res.ok).toBe(true);
    expect(calledUrl).toBe("https://openrouter.ai/api/v1/chat/completions");
  });
});
