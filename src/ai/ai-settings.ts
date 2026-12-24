import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { homedir } from "node:os";

/**
 * BYOK (bring-your-own-key) AI settings for the desktop app.
 *
 * The AI is used in exactly ONE place — turning a pasted case document into a
 * CanonicalSpec — and only ONCE per document. The heavy, repeated work
 * (comparing hundreds of captured events) is a local deterministic engine that
 * never calls the AI. So spend is tiny and bounded; with the user's own key it
 * is also entirely on their account (the app carries no AI cost).
 *
 * Provider-flexible: the user may have a Google Gemini key, an OpenAI-compatible
 * gateway key (OpenRouter / resellers that serve Gemini models behind an
 * sk-... key + base URL), or an Anthropic key. They pick the provider in the
 * UI. Key lives at `~/.analytics-test/ai-settings.json`, plain text and local,
 * and is never sent to the browser.
 */

export type AiProvider = "gemini" | "openai" | "anthropic";

export const DEFAULT_AI_PROVIDER: AiProvider = "gemini";

export const DEFAULT_MODELS: Record<AiProvider, string> = {
  gemini: "gemini-2.5-flash",
  openai: "gemini-2.5-flash",
  anthropic: "claude-haiku-4-5-20251001"
};

const ENV_KEYS: Record<AiProvider, string[]> = {
  gemini: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"]
};

export type AiSettings = {
  provider: AiProvider;
  apiKey?: string;
  model: string;
  /** Only used by the openai-compatible provider; e.g. https://openrouter.ai/api/v1 */
  baseUrl?: string;
  source: "file" | "env" | "default";
};

export function aiSettingsFile(): string {
  return join(homedir(), ".analytics-test", "ai-settings.json");
}

function normalizeProvider(raw: unknown): AiProvider {
  return raw === "openai" || raw === "anthropic" || raw === "gemini" ? raw : DEFAULT_AI_PROVIDER;
}

export async function readAiSettings(): Promise<AiSettings> {
  let file: Partial<{ provider: string; apiKey: string; model: string; baseUrl: string }> = {};
  try {
    file = JSON.parse(await readFile(aiSettingsFile(), "utf8")) as typeof file;
  } catch {
    /* no file yet */
  }
  const provider = normalizeProvider(file.provider);
  const model = typeof file.model === "string" && file.model.length > 0 ? file.model : DEFAULT_MODELS[provider];
  const baseUrl = typeof file.baseUrl === "string" && file.baseUrl.length > 0 ? file.baseUrl : undefined;
  const fileKey = typeof file.apiKey === "string" && file.apiKey.length > 0 ? file.apiKey : undefined;

  // Env override matching the active provider takes precedence (CI / power users).
  for (const name of ENV_KEYS[provider]) {
    const v = process.env[name];
    if (v && v.length > 0) return { provider, apiKey: v, model, baseUrl, source: "env" };
  }
  if (fileKey) return { provider, apiKey: fileKey, model, baseUrl, source: "file" };
  return { provider, apiKey: undefined, model, baseUrl, source: "default" };
}

export async function writeAiSettings(patch: {
  provider?: string;
  apiKey?: string;
  model?: string;
  baseUrl?: string;
}): Promise<void> {
  let current: {
    provider?: string;
    apiKey?: string;
    apiKeys?: Record<string, string | undefined>;
    model?: string;
    baseUrl?: string;
  } = {};
  try {
    current = JSON.parse(await readFile(aiSettingsFile(), "utf8")) as typeof current;
  } catch {
    /* fresh */
  }
  const provider = patch.provider !== undefined ? normalizeProvider(patch.provider) : normalizeProvider(current.provider);
  // When the provider changes and no explicit model is given, reset to that
  // provider's default rather than keeping the previous provider's model.
  const providerChanged = patch.provider !== undefined && normalizeProvider(patch.provider) !== normalizeProvider(current.provider);
  const model =
    patch.model !== undefined && patch.model.length > 0
      ? patch.model
      : providerChanged
        ? DEFAULT_MODELS[provider]
        : current.model ?? DEFAULT_MODELS[provider];

  // Remember one key per provider, so switching never sends provider A's key
  // to provider B and switching back does not lose it.
  const apiKeys = { ...current.apiKeys };
  if (current.apiKey) apiKeys[normalizeProvider(current.provider)] = current.apiKey;
  if (patch.apiKey !== undefined) apiKeys[provider] = patch.apiKey;

  const next = {
    provider,
    apiKey: apiKeys[provider],
    apiKeys,
    model,
    baseUrl: patch.baseUrl !== undefined ? patch.baseUrl : current.baseUrl
  };
  await mkdir(dirname(aiSettingsFile()), { recursive: true });
  await writeFile(aiSettingsFile(), JSON.stringify(next, null, 2) + "\n", "utf8");
}

/** Browser-safe view: never expose the raw key. */
export function publicAiSettings(s: AiSettings): {
  provider: AiProvider;
  hasKey: boolean;
  model: string;
  baseUrl?: string;
  source: string;
} {
  return { provider: s.provider, hasKey: Boolean(s.apiKey), model: s.model, baseUrl: s.baseUrl, source: s.source };
}
