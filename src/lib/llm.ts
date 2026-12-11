// ─────────────────────────────────────────────────────────────
// DevForge AI — LLM access layer
//
// Server-side only. Detects a configured provider from env vars and
// exposes a single `chatJSON()` that returns schema-validated JSON.
// When no provider is configured, callers fall back to the built-in
// deterministic engine (clearly labelled in the UI — never faked as LLM).
//
// Supported (in priority order):
//   OPENAI_API_KEY   (+ OPENAI_BASE_URL / OPENAI_MODEL) — any OpenAI-compatible API
//   GROQ_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY
// ─────────────────────────────────────────────────────────────
import { z } from "zod";

export interface LlmConfig {
  provider: "openai" | "anthropic" | "gemini";
  model: string;
  name: string;
  apiKey: string;
  baseUrl?: string;
}

let cachedConfig: LlmConfig | null | undefined;

export function getLlmConfig(): LlmConfig | null {
  if (cachedConfig !== undefined) return cachedConfig;
  cachedConfig = detect();
  return cachedConfig;
}

/** Test hook: env vars are read once; call this after changing them at runtime. */
export function resetLlmConfigCache(): void {
  cachedConfig = undefined;
}

function detect(): LlmConfig | null {
  const e = process.env;
  const selected = e.DEVFORGE_LLM_PROVIDER?.toLowerCase();
  if (selected && !["openai", "groq", "openrouter", "anthropic", "gemini"].includes(selected)) {
    throw new Error("Invalid DEVFORGE_LLM_PROVIDER; use openai, groq, openrouter, anthropic, or gemini.");
  }
  const enabled = (provider: string) => !selected || selected === provider;
  if (selected && !e[`${selected.toUpperCase()}_API_KEY`]) {
    throw new Error(`Selected AI provider ${selected} has no API key configured in this runtime.`);
  }
  if (enabled("openai") && e.OPENAI_API_KEY) {
    const baseUrl = (e.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
    const model = e.OPENAI_MODEL || (baseUrl.includes("groq") ? "llama-3.3-70b-versatile" : "gpt-4o-mini");
    return { provider: "openai", name: baseUrl.includes("groq.com") ? "groq" : "openai", model, apiKey: e.OPENAI_API_KEY, baseUrl };
  }
  if (enabled("groq") && e.GROQ_API_KEY) {
    return {
      provider: "openai",
      name: "groq",
      model: e.GROQ_MODEL || e.OPENAI_MODEL || "llama-3.3-70b-versatile",
      apiKey: e.GROQ_API_KEY,
      baseUrl: "https://api.groq.com/openai/v1",
    };
  }
  if (enabled("openrouter") && e.OPENROUTER_API_KEY) {
    return {
      provider: "openai",
      name: "openrouter",
      model: e.OPENAI_MODEL || "openai/gpt-4o-mini",
      apiKey: e.OPENROUTER_API_KEY,
      baseUrl: "https://openrouter.ai/api/v1",
    };
  }
  if (enabled("anthropic") && e.ANTHROPIC_API_KEY) {
    return { provider: "anthropic", name: "anthropic", model: e.ANTHROPIC_MODEL || "claude-3-5-sonnet-latest", apiKey: e.ANTHROPIC_API_KEY };
  }
  if (enabled("gemini") && e.GEMINI_API_KEY) {
    return { provider: "gemini", name: "gemini", model: e.GEMINI_MODEL || "gemini-2.0-flash", apiKey: e.GEMINI_API_KEY };
  }
  return null;
}

export function llmModeLabel(): string {
  const cfg = getLlmConfig();
  if (!cfg) return "Deterministic engine — no LLM API key configured";
  return `Live LLM — ${cfg.provider}/${cfg.model}`;
}

export class LlmError extends Error {
  constructor(message: string, public retryable = false) {
    super(message);
    this.name = "LlmError";
  }
}

export interface LlmResult<T> {
  data: T;
  usage: { promptTokens?: number; completionTokens?: number };
  model: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function timeoutMs(): number {
  return Number(process.env.DEVFORGE_LLM_TIMEOUT_MS || 90000);
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs());
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

/**
 * Call the configured LLM and parse its reply as JSON validated by `schema`.
 * Retries transient failures (429/5xx/network) with exponential backoff.
 * Throws LlmError if the provider is unreachable or returns unusable JSON.
 */
export async function chatJSON<T>(
  systemPrompt: string,
  userPrompt: string,
  schema: z.ZodType<T>,
  opts: { maxRetries?: number; temperature?: number } = {}
): Promise<LlmResult<T>> {
  const cfg = getLlmConfig();
  if (!cfg) throw new LlmError("No LLM provider configured");

  const maxRetries = opts.maxRetries ?? 2;
  let lastErr: Error = new LlmError("unknown");

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) await sleep(1000 * Math.pow(2, attempt - 1));
    try {
      const raw =
        cfg.provider === "openai"
          ? await callOpenAICompatible(cfg, systemPrompt, userPrompt, opts)
          : cfg.provider === "anthropic"
            ? await callAnthropic(cfg, systemPrompt, userPrompt, opts)
            : await callGemini(cfg, systemPrompt, userPrompt, opts);

      const parsed = extractJson(raw.text);
      const result = schema.safeParse(parsed);
      if (!result.success) {
        throw new LlmError(
          `Schema validation failed: ${result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).slice(0, 4).join("; ")}`,
          true
        );
      }
      return { data: result.data, usage: raw.usage, model: cfg.model };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      const retryable =
        lastErr instanceof LlmError
          ? lastErr.retryable
          : /abort|ECONNRESET|ETIMEDOUT|fetch failed|429|5\d\d/i.test(lastErr.message);
      if (!retryable || attempt === maxRetries) break;
    }
  }
  throw new LlmError(`LLM call failed after retries: ${lastErr.message}`, false);
}

function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through to fenced/brace extraction */
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) {
    try {
      return JSON.parse(fenced[1]);
    } catch {
      /* ignore */
    }
  }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start !== -1 && end > start) {
    const candidate = trimmed.slice(start, end + 1);
    try {
      return JSON.parse(candidate);
    } catch {
      /* ignore */
    }
  }
  throw new LlmError("Model did not return valid JSON", true);
}

async function callOpenAICompatible(
  cfg: LlmConfig,
  system: string,
  user: string,
  opts: { temperature?: number }
): Promise<{ text: string; usage: { promptTokens?: number; completionTokens?: number } }> {
  const res = await fetchWithTimeout(`${cfg.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({
      model: cfg.model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: opts.temperature ?? 0.2,
      response_format: { type: "json_object" },
    }),
  });
  if (!res.ok) {
    throw new LlmError(`Provider ${cfg.name} HTTP ${res.status}${res.status === 401 ? ": authentication rejected; check worker provider key and account access" : ""}`, res.status === 429 || res.status >= 500);
  }
  const json = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const text = json.choices?.[0]?.message?.content;
  if (!text) throw new LlmError("Empty completion", true);
  return { text, usage: { promptTokens: json.usage?.prompt_tokens, completionTokens: json.usage?.completion_tokens } };
}

async function callAnthropic(
  cfg: LlmConfig,
  system: string,
  user: string,
  opts: { temperature?: number }
): Promise<{ text: string; usage: { promptTokens?: number; completionTokens?: number } }> {
  const res = await fetchWithTimeout("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": cfg.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: cfg.model,
      max_tokens: 4096,
      temperature: opts.temperature ?? 0.2,
      system: `${system}\n\nRespond with a single valid JSON object and nothing else.`,
      messages: [{ role: "user", content: user }],
    }),
  });
  if (!res.ok) {
    throw new LlmError(`Provider anthropic HTTP ${res.status}`, res.status === 429 || res.status >= 500);
  }
  const json = (await res.json()) as {
    content?: { type: string; text?: string }[];
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  const text = json.content?.find((c) => c.type === "text")?.text;
  if (!text) throw new LlmError("Empty completion", true);
  return { text, usage: { promptTokens: json.usage?.input_tokens, completionTokens: json.usage?.output_tokens } };
}

async function callGemini(
  cfg: LlmConfig,
  system: string,
  user: string,
  _opts: { temperature?: number }
): Promise<{ text: string; usage: { promptTokens?: number; completionTokens?: number } }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${cfg.model}:generateContent?key=${cfg.apiKey}`;
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
    }),
  });
  if (!res.ok) {
    throw new LlmError(`Provider gemini HTTP ${res.status}`, res.status === 429 || res.status >= 500);
  }
  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("");
  if (!text) throw new LlmError("Empty completion", true);
  return {
    text,
    usage: { promptTokens: json.usageMetadata?.promptTokenCount, completionTokens: json.usageMetadata?.candidatesTokenCount },
  };
}
