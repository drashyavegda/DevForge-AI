import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { chatJSON, getLlmConfig, resetLlmConfigCache } from "../src/lib/llm";
import { llmOrFallback, type AgentContext } from "../src/lib/agents/shared";

const vars = ["DEVFORGE_LLM_PROVIDER", "OPENAI_API_KEY", "OPENAI_BASE_URL", "GROQ_API_KEY", "GROQ_MODEL"];
const saved = Object.fromEntries(vars.map((v) => [v, process.env[v]]));
afterEach(() => {
  for (const v of vars) { if (saved[v] === undefined) delete process.env[v]; else process.env[v] = saved[v]; }
  resetLlmConfigCache(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("worker AI provider configuration", () => {
  it("explicit Groq selection overrides OpenAI and uses Groq endpoint and bearer header", async () => {
    process.env.DEVFORGE_LLM_PROVIDER = "groq"; process.env.GROQ_API_KEY = "test-groq-key";
    process.env.OPENAI_API_KEY = "other-test-key"; process.env.GROQ_MODEL = "chosen-model"; resetLlmConfigCache();
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(getLlmConfig()?.name).toBe("groq");
    expect((await chatJSON("system", "user", z.object({ ok: z.boolean() }))).data.ok).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.groq.com/openai/v1/chat/completions");
    const request = fetchMock.mock.calls[0][1] as RequestInit;
    expect((request.headers as Record<string, string>).Authorization).toBe("Bearer test-groq-key");
    expect(JSON.parse(String(request.body)).model).toBe("chosen-model");
  });
  it("fails visibly on a 401 without falling back or exposing provider response", async () => {
    process.env.DEVFORGE_LLM_PROVIDER = "groq"; process.env.GROQ_API_KEY = "test-groq-key"; resetLlmConfigCache();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('secret-response-body', { status: 401 })));
    const fallback = vi.fn(() => ({ ok: false }));
    const ctx = { signal: new AbortController().signal, emit: vi.fn(), trackUsage: vi.fn() } as unknown as AgentContext;
    await expect(llmOrFallback(ctx, { system: "s", user: "u", schema: z.object({ ok: z.boolean() }), fallback })).rejects.toThrow(/groq HTTP 401/);
    expect(fallback).not.toHaveBeenCalled();
    expect(ctx.trackUsage).toHaveBeenCalledWith({ llmErrors: 1 });
  });
  it("rejects a selected provider with no key", () => {
    process.env.DEVFORGE_LLM_PROVIDER = "groq"; delete process.env.GROQ_API_KEY; resetLlmConfigCache();
    expect(() => getLlmConfig()).toThrow(/no API key/);
  });
});
