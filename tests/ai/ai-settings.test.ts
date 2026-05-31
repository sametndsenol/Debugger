import { describe, it, expect, afterEach } from "vitest";
import { readAiSettings, publicAiSettings, DEFAULT_MODELS } from "../../src/ai/ai-settings.js";

// We avoid testing the file-write path because it targets the real ~/.analytics-test
// directory; instead we exercise the env override (used by CI/power users) and the
// browser-safe projection, which are the security-relevant bits.
describe("ai-settings", () => {
  const original = process.env.GEMINI_API_KEY;
  afterEach(() => {
    if (original === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = original;
  });

  it("reads the key for the active provider from env with source=env (gemini default)", async () => {
    process.env.GEMINI_API_KEY = "AIza-env-123";
    const s = await readAiSettings();
    expect(s.provider).toBe("gemini");
    expect(s.apiKey).toBe("AIza-env-123");
    expect(s.source).toBe("env");
    expect(s.model).toBe(DEFAULT_MODELS.gemini);
  });

  it("publicAiSettings never leaks the raw key", () => {
    const pub = publicAiSettings({ provider: "gemini", apiKey: "AIza-secret", model: DEFAULT_MODELS.gemini, source: "file" });
    expect(pub).toEqual({ provider: "gemini", hasKey: true, model: DEFAULT_MODELS.gemini, baseUrl: undefined, source: "file" });
    expect(JSON.stringify(pub)).not.toContain("AIza-secret");
  });

  it("publicAiSettings reports hasKey=false when no key", () => {
    const pub = publicAiSettings({ provider: "openai", apiKey: undefined, model: "x", baseUrl: "https://openrouter.ai/api/v1", source: "default" });
    expect(pub.hasKey).toBe(false);
    expect(pub.baseUrl).toBe("https://openrouter.ai/api/v1");
  });
});
