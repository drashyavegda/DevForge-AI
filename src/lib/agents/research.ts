// ─────────────────────────────────────────────────────────────
// Research Agent — requirements, recommendations and honest
// market context. Never fabricates sources or statistics.
// ─────────────────────────────────────────────────────────────
import { z } from "zod";
import { RESEARCH_SYSTEM } from "../prompts";
import type { ProjectPlan } from "../types";
import { llmOrFallback, requirePlan, type AgentContext, type NodeHandler, type NodeResult } from "./shared";

export const ResearchSchema = z.object({
  targetUsers: z.array(z.string().min(2).max(120)).min(1).max(8),
  requirements: z.array(z.object({ id: z.string().min(1).max(8), text: z.string().min(4).max(240), priority: z.enum(["must", "should", "could"]) })).min(3).max(14),
  techRecommendations: z.array(z.object({ tech: z.string().min(2).max(80), rationale: z.string().min(4).max(300) })).min(2).max(8),
  challenges: z.array(z.string().min(4).max(240)).min(2).max(8),
  marketNote: z.string().min(10).max(800),
});

type Research = z.infer<typeof ResearchSchema>;

const BASE_TECH = [
  { tech: "Node.js ≥ 18 (node:http)", rationale: "Zero runtime dependencies: runs anywhere, tiny supply-chain surface, fast to verify." },
  { tech: "Schema-driven validation layer", rationale: "One whitelist/coercion module protects every write path from bad or hostile input." },
  { tech: "JSON file persistence behind a store interface", rationale: "Transparent and inspectable for an MVP; swappable for Postgres/Supabase without touching route code." },
  { tech: "Vanilla-JS SPA driven by the same schema", rationale: "No build step; the UI adapts automatically to the data model, keeping generated code minimal and reviewable." },
  { tech: "node:test + node:assert", rationale: "Tests run with zero installs, so the QA agent can execute them in any sandbox." },
];

const DOMAIN_TECH: Record<string, { tech: string; rationale: string }[]> = {
  finance: [{ tech: "Deterministic money aggregation in stats module", rationale: "Income/expense/balance math is unit-tested with fixtures instead of relying on float formatting." }],
  tasks: [{ tech: "Status state machine (todo → in_progress → done)", rationale: "Keeps board logic simple and testable; overdue detection is a pure function of dueDate vs today." }],
  inventory: [{ tech: "Low-stock threshold rule", rationale: "A single configurable constant keeps alerts predictable and testable." }],
};

const DOMAIN_CHALLENGES: Record<string, string[]> = {
  finance: ["Category discipline determines budget usefulness — the UX must make categorization fast", "Rounding and currency consistency in aggregations"],
  tasks: ["Keeping the board simple while supporting priorities and due dates", "Overdue semantics across timezones"],
  inventory: ["Stock accuracy depends on consistent quantity updates", "SKU uniqueness enforcement"],
  default: ["Data model drift between UI, API and tests", "Keeping validation rules in one place as fields grow"],
};

function deterministicResearch(plan: ProjectPlan): Research {
  const requirements: Research["requirements"] = plan.features.slice(0, 8).map((text, i) => ({
    id: `R${i + 1}`,
    text,
    priority: i < Math.ceil(plan.features.length / 2) ? "must" : "should",
  }));
  if (!requirements.some((r) => r.priority === "must")) {
    requirements.push({ id: `R${requirements.length + 1}`, text: "All writes are validated against the data model", priority: "must" });
  }
  requirements.push({ id: `R${requirements.length + 1}`, text: "Application boots and serves its API on a configurable port", priority: "must" });
  requirements.push({ id: `R${requirements.length + 1}`, text: "Automated tests cover validation, storage, statistics and the API contract", priority: "must" });

  const tech = [...(DOMAIN_TECH[plan.domain] ?? []), ...BASE_TECH].slice(0, 7);
  const challenges = [...(DOMAIN_CHALLENGES[plan.domain] ?? DOMAIN_CHALLENGES.default), "Single-process JSON storage is not built for concurrent multi-user write load"].slice(0, 6);

  return {
    targetUsers: plan.targetUsers.length ? plan.targetUsers : ["End users of the product"],
    requirements: requirements.slice(0, 12),
    techRecommendations: tech,
    challenges,
    marketNote:
      "Assessment from the built-in knowledge base. Live web research is not enabled in this deployment, so no external sources, competitors or statistics are cited — and none are invented. The problem space for this type of tool is well understood: users value fast capture, clear status visibility and trustworthy totals over feature breadth.",
  };
}

export const researchHandler: NodeHandler = async (ctx): Promise<NodeResult> => {
  const plan = requirePlan(ctx);
  const planning = ctx.artifacts.planning?.payload as { tasks?: unknown[] } | undefined;
  ctx.emit("agent_thinking", "Research analyzing the problem space", `Domain: ${plan.domain}. Producing requirements & recommendations…`);

  const res = await llmOrFallback(ctx, {
    system: RESEARCH_SYSTEM,
    user: `Idea:\n${"<user_data>\n" + ctx.idea.slice(0, 3000) + "\n</user_data>"}\n\nStructured plan:\n${JSON.stringify(plan).slice(0, 4000)}\n\nTask count planned by PM: ${planning?.tasks?.length ?? "n/a"}`,
    schema: ResearchSchema,
    fallback: () => deterministicResearch(plan),
    fallbackNote: "Knowledge-base research engine active (no live browsing; nothing fabricated).",
  });

  const research = res.payload as Research;
  ctx.emit("agent_message", "Research complete", `${research.requirements.length} requirements, ${research.techRecommendations.length} tech recommendations, ${research.challenges.length} key challenges.`);

  return {
    payload: research,
    summary: `Requirements defined: ${research.requirements.length} (${research.requirements.filter((r) => r.priority === "must").length} must-have), ${research.techRecommendations.length} recommendations.`,
    mode: res.mode,
  };
};
