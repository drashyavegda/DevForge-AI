// ─────────────────────────────────────────────────────────────
// Shared agent harness: context type, LLM-or-fallback executor,
// artifact access helpers. Every agent returns STRUCTURED, validated
// output that downstream agents consume — that is the real
// agent-to-agent communication contract.
// ─────────────────────────────────────────────────────────────
import type { z } from "zod";
import { chatJSON, getLlmConfig } from "../llm";
import type { FileKind } from "../generator";
import type {
  AgentArtifact,
  AgentId,
  ExecutionMode,
  GeneratedFileContent,
  LlmUsage,
  Project,
  ProjectPlan,
  RunEvent,
} from "../types";

export interface AgentContext {
  runId: string;
  projectId: string;
  project: Project;
  idea: string;
  audience: string;
  /** Structured outputs of completed upstream agents (the hand-off contract). */
  artifacts: Record<string, AgentArtifact>;
  /** Structured project plan produced at intake (null only before intake runs). */
  plan: ProjectPlan | null;
  /** User feedback when re-running after "request changes". */
  feedback?: string;
  signal: AbortSignal;
  /**
   * Persistent generated-project files (Supabase Storage + metadata).
   * `loadFiles()` reads the current set; `saveFiles()` persists a set.
   */
  loadFiles: () => Promise<GeneratedFileContent[]>;
  saveFiles: (files: { path: string; content: string; kind: FileKind }[]) => Promise<void>;
  /**
   * Ephemeral scratch directory holding the current files — for REAL
   * child-process execution (node --check / node --test / boot smoke).
   * Serverless-safe: the OS temp dir, recreated per invocation, never
   * the durable store.
   */
  scratchDir: () => Promise<string>;
  emit: (type: RunEvent["type"], title: string, detail?: string, data?: Record<string, unknown>, agent?: AgentId) => void;
  trackUsage: (delta: Partial<LlmUsage>) => void;
}

export interface NodeResult {
  payload: unknown;
  summary: string;
  mode: ExecutionMode;
}

export type NodeHandler = (ctx: AgentContext) => Promise<NodeResult>;

export interface LlmOrFallbackOpts<T> {
  system: string;
  user: string;
  schema: z.ZodType<T>;
  fallback: () => T | Promise<T>;
  /** Emitted when running deterministic (false = stay quiet). */
  fallbackNote?: string | false;
}

/**
 * Runs the LLM path when a provider is configured, validates the reply
 * against `schema`, and falls back to the deterministic engine on error
 * or absence. Every branch is honest: the caller learns which mode ran.
 */
export async function llmOrFallback<T>(
  ctx: AgentContext,
  opts: LlmOrFallbackOpts<T>
): Promise<{ payload: T; mode: ExecutionMode }> {
  const cfg = getLlmConfig();
  if (!cfg) {
    if (opts.fallbackNote !== false) {
      ctx.emit("agent_message", "Deterministic engine active", opts.fallbackNote ?? "No LLM API key configured — built-in engine handling this step.");
    }
    const payload = await opts.fallback();
    return { payload, mode: "deterministic" };
  }
  if (ctx.signal.aborted) throw new Error("Aborted");
  try {
    const res = await chatJSON(opts.system, opts.user, opts.schema);
    ctx.trackUsage({ llmCalls: 1, promptTokens: res.usage.promptTokens, completionTokens: res.usage.completionTokens });
    ctx.emit("agent_message", "LLM response validated", `Model ${res.model} returned schema-valid JSON.`);
    return { payload: res.data, mode: "live-llm" };
  } catch (err) {
    ctx.trackUsage({ llmErrors: 1 });
    const msg = err instanceof Error ? err.message : String(err);
    ctx.emit("agent_message", "LLM call failed — deterministic fallback", `${msg.slice(0, 220)}. The built-in engine is completing this step instead.`);
    const payload = await opts.fallback();
    return { payload, mode: "deterministic" };
  }
}

export function getArtifact<T>(ctx: AgentContext, nodeId: string, schema?: z.ZodType<T>): T | null {
  const art = ctx.artifacts[nodeId];
  if (!art) return null;
  if (!schema) return art.payload as T;
  const parsed = schema.safeParse(art.payload);
  return parsed.success ? parsed.data : null;
}

export function requirePlan(ctx: AgentContext): ProjectPlan {
  if (!ctx.plan) throw new Error("Project plan missing — intake artifact not found. This indicates an upstream failure.");
  return ctx.plan;
}

export function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

/** Wrap untrusted/user-derived content so models treat it strictly as data. */
export function userData(content: string): string {
  return `<user_data>\n${content.slice(0, 6000)}\n</user_data>`;
}
