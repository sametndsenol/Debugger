import { parseCanonicalSpec, type CanonicalSpec } from "./canonical-spec.js";
import type { AiProvider } from "./ai-settings.js";

/**
 * AI ingestion: turn a heterogeneous, free-form "case document" into a
 * CanonicalSpec. This is the ONLY place the app calls an LLM, and it runs once
 * per document. The prompt is deterministic; the only non-determinism is the
 * model response, which we then validate hard against the zod schema.
 */

const SYSTEM_PROMPT = `You convert a mobile-analytics "tracking spec" / "case document" into a strict JSON spec.

The document can be in ANY form: Swift/Kotlin/JS code, a GTM/dataLayer snippet, a table, or prose. It describes which analytics events should fire and which parameters each should carry. Your job is to extract that into the JSON schema below — NOT to copy example values literally.

CRITICAL RULES:
1. Map SDK constant names to the real wire/parameter key. Examples:
   - AnalyticsParameterItemID / FirebaseAnalytics.Param.ITEM_ID -> "item_id"
   - AnalyticsParameterPrice -> "price", AnalyticsParameterQuantity -> "quantity"
   - AnalyticsParameterItemCategory -> "item_category", ...Category2 -> "item_category2", etc.
   - AnalyticsParameterItemListID -> "item_list_id", AnalyticsParameterItemBrand -> "item_brand"
   Keep already-snake_case custom keys (e.g. "item_url", "item_persona") as-is.
2. The doc usually gives ONE example with SAMPLE values. Do NOT hard-code those values. Classify each param:
   - match="fixed" ONLY when the value is genuinely constant for the app (e.g. item_brand always "DeFacto"); then set "equals".
   - match="dynamic" for anything that varies per item/user (item_id, price, names, categories): check presence + type only, NO value match.
3. Ecommerce item fields belong INSIDE the items[] array -> set scope="item". Top-level fields (currency, value, transaction_id) -> scope="event".
4. Read comments to derive semantic "rules". Examples:
   - "price = price the user sees", "item_initial_price = real undiscounted price" => rule { op:"lte", left:"price", right:"item_initial_price", rightKind:"param", scope:"item" }.
   - A placeholder value like "Case Dokümanında" / "TBD" / "fill from list" means the field must be a REAL non-empty value at runtime: set required=true, match="dynamic", and add rule { op:"ne", left:"<key>", right:"<placeholder text>", scope:<its scope> } so a leaked placeholder is flagged.
5. Infer types: prices/value -> "number", quantity -> "integer", *_url -> "url", ids/names/categories -> "string".
6. Infer the vendor when obvious (Firebase/GA4 ecommerce constants -> "firebase"); otherwise omit it.
7. Use the standard reporting event name. Map Firebase SDK event constants to their wire name:
   AnalyticsEventViewItemList->view_item_list, AnalyticsEventSelectItem->select_item, AnalyticsEventViewItem->view_item,
   AnalyticsEventAddToCart->add_to_cart, AnalyticsEventRemoveFromCart->remove_from_cart, AnalyticsEventViewCart->view_cart,
   AnalyticsEventBeginCheckout->begin_checkout, AnalyticsEventAddShippingInfo->add_shipping_info,
   AnalyticsEventAddPaymentInfo->add_payment_info, AnalyticsEventPurchase->purchase,
   AnalyticsEventViewPromotion->view_promotion, AnalyticsEventSelectPromotion->select_promotion,
   AnalyticsEventViewSearchResults->view_search_results, AnalyticsEventLogin->login, AnalyticsEventSignUp->sign_up,
   AnalyticsEventScreenView->screen_view. A string literal event name (e.g. "menu_click", "view_listing_result") is used as-is.
8. Extract EVERY event defined in the document — there may be MANY (ecommerce + engagement + membership). Do NOT stop early, do NOT summarize, do NOT omit any event. Output them all in the events array.
9. If an item structure is defined once (a "standard item" block, often referenced as {{items}}) and reused across events, apply those item-scope params to EVERY event whose parameters include an items array.
10. setUserProperty(...) calls are user properties, not events — ignore them (do not emit events for them).

OUTPUT: a single JSON object, no markdown fence, no commentary, matching exactly:
{
  "app": string?,                // app/project name if stated
  "notes": string?,              // your assumptions / ambiguities, short
  "events": [
    {
      "event": string,
      "vendor": "firebase"|"ga4"|"adjust"|"appsflyer"|"facebook"|"tiktok"|"insider"|"amplitude"|"dataroid"?,
      "description": string?,
      "params": [
        { "key": string, "type": "string"|"number"|"integer"|"boolean"|"array"|"object"|"url"?,
          "required": boolean, "match": "fixed"|"dynamic", "equals": (string|number|boolean)?,
          "scope": "event"|"item", "note": string? }
      ],
      "rules": [
        { "op":"lte"|"gte"|"lt"|"gt"|"eq"|"ne"|"nonEmpty"|"matches",
          "left": string, "right": (string|number)?, "rightKind":"literal"|"param",
          "scope":"event"|"item", "note": string? }
      ]
    }
  ]
}`;

export function buildSpecMessages(doc: string): { system: string; user: string } {
  return {
    system: SYSTEM_PROMPT,
    user: `Convert this case document into the JSON spec. Output ONLY the JSON object.\n\n---\n${doc}\n---`
  };
}

/**
 * Extract and validate a CanonicalSpec from raw model text. Tolerates a
 * ```json fence or leading prose by grabbing the first balanced JSON object.
 */
export function parseSpecResponse(text: string): CanonicalSpec {
  const json = extractJsonObject(text);
  if (!json) {
    throw new Error("AI response did not contain a JSON object.");
  }
  let obj: unknown;
  try {
    obj = JSON.parse(json);
  } catch (err) {
    throw new Error(`AI returned invalid JSON: ${(err as Error).message}`);
  }
  return parseCanonicalSpec(obj);
}

function extractJsonObject(text: string): string | null {
  // Strip a ```json ... ``` fence if present.
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1]! : text;
  const start = body.indexOf("{");
  if (start === -1) return null;
  // Walk to the matching closing brace, respecting strings/escapes.
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < body.length; i++) {
    const c = body[i]!;
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return body.slice(start, i + 1);
    }
  }
  return null;
}

export type ParseSpecResult =
  | { ok: true; spec: CanonicalSpec }
  | { ok: false; error: string };

export type ParseSpecArgs = {
  provider: AiProvider;
  apiKey: string;
  model: string;
  /** Only for the openai-compatible provider. Defaults to OpenAI's endpoint. */
  baseUrl?: string;
  doc: string;
  fetchImpl?: typeof fetch;
};

/**
 * Full pipeline: call the configured provider (BYOK) and validate the response.
 * All providers are called over plain REST via fetch so the desktop bundle
 * needs no extra SDK dependency.
 */
export async function parseSpecWithProvider(args: ParseSpecArgs): Promise<ParseSpecResult> {
  const { system, user } = buildSpecMessages(args.doc);
  const doFetch = args.fetchImpl ?? fetch;
  let textResult: { ok: true; text: string } | { ok: false; error: string };
  try {
    if (args.provider === "gemini") {
      textResult = await callGemini(doFetch, args.apiKey, args.model, system, user);
    } else if (args.provider === "openai") {
      textResult = await callOpenAi(doFetch, args.apiKey, args.model, args.baseUrl, system, user);
    } else {
      textResult = await callAnthropic(doFetch, args.apiKey, args.model, system, user);
    }
  } catch (err) {
    return { ok: false, error: `Network error: ${(err as Error).message}` };
  }
  if (!textResult.ok) return textResult;
  if (!textResult.text.trim()) return { ok: false, error: "The model returned an empty response." };
  try {
    return { ok: true, spec: parseSpecResponse(textResult.text) };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** Back-compat thin wrapper (Anthropic). */
export async function parseSpecWithClaude(args: {
  apiKey: string;
  model: string;
  doc: string;
  fetchImpl?: typeof fetch;
}): Promise<ParseSpecResult> {
  return parseSpecWithProvider({ provider: "anthropic", ...args });
}

type TextResult = { ok: true; text: string } | { ok: false; error: string };

async function callAnthropic(
  doFetch: typeof fetch,
  apiKey: string,
  model: string,
  system: string,
  user: string
): Promise<TextResult> {
  const res = await doFetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model, max_tokens: 16000, system, messages: [{ role: "user", content: user }] })
  });
  if (!res.ok) return { ok: false, error: `Anthropic API ${res.status}: ${(await safeText(res)).slice(0, 300)}` };
  const payload = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
  const text = (payload.content ?? [])
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("\n");
  return { ok: true, text };
}

async function callGemini(
  doFetch: typeof fetch,
  apiKey: string,
  model: string,
  system: string,
  user: string
): Promise<TextResult> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const res = await doFetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      // Force a JSON body so extraction is reliable. Large docs define 20+
      // events, so allow a big output budget (billed per token actually used).
      generationConfig: { responseMimeType: "application/json", maxOutputTokens: 65536, temperature: 0 }
    })
  });
  if (!res.ok) return { ok: false, error: `Gemini API ${res.status}: ${(await safeText(res)).slice(0, 300)}` };
  const payload = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = (payload.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? "")
    .join("\n");
  return { ok: true, text };
}

async function callOpenAi(
  doFetch: typeof fetch,
  apiKey: string,
  model: string,
  baseUrl: string | undefined,
  system: string,
  user: string
): Promise<TextResult> {
  const base = (baseUrl && baseUrl.length > 0 ? baseUrl : "https://api.openai.com/v1").replace(/\/+$/, "");
  const res = await doFetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user }
      ],
      response_format: { type: "json_object" },
      max_tokens: 16384,
      temperature: 0
    })
  });
  if (!res.ok) return { ok: false, error: `OpenAI-compatible API ${res.status}: ${(await safeText(res)).slice(0, 300)}` };
  const payload = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return { ok: true, text: payload.choices?.[0]?.message?.content ?? "" };
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}
