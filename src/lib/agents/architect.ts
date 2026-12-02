// ─────────────────────────────────────────────────────────────
// Software Architect Agent — stack, API spec, data model,
// directory structure, security requirements and decision log.
// Consumes the Research agent's recommendations.
// ─────────────────────────────────────────────────────────────
import { z } from "zod";
import { ARCHITECT_SYSTEM } from "../prompts";
import type { ProjectPlan } from "../types";
import { getArtifact, llmOrFallback, requirePlan, type AgentContext, type NodeHandler, type NodeResult } from "./shared";
import { ResearchSchema } from "./research";

export const ArchitectureSchema = z.object({
  stack: z.object({
    frontend: z.string().min(2).max(160),
    backend: z.string().min(2).max(160),
    database: z.string().min(2).max(160),
    infrastructure: z.string().min(2).max(160),
  }),
  apiSpec: z.array(z.object({ method: z.enum(["GET", "POST", "PATCH", "PUT", "DELETE"]), path: z.string().min(1).max(120), purpose: z.string().min(2).max(200) })).min(4).max(30),
  securityRequirements: z.array(z.string().min(4).max(240)).min(3).max(10),
  decisions: z.array(z.object({ decision: z.string().min(3).max(160), rationale: z.string().min(3).max(300) })).min(2).max(8),
});

type Architecture = z.infer<typeof ArchitectureSchema>;

export const ArchitecturePayloadSchema = ArchitectureSchema.extend({
  dataModel: z.array(z.object({ name: z.string(), plural: z.string(), fields: z.array(z.object({ name: z.string(), label: z.string(), type: z.string(), required: z.boolean(), enumValues: z.array(z.string()).optional() })) })).min(1).max(5),
  directoryStructure: z.array(z.string().max(120)).min(5).max(40),
});

type ArchitecturePayload = z.infer<typeof ArchitecturePayloadSchema>;

const DIRECTORY_TREE = [
  "package.json",
  ".env.example",
  "Dockerfile",
  "server/index.js — HTTP entry point (API + static)",
  "server/api.js — REST router with validation & limits",
  "server/store.js — JSON persistence (atomic writes)",
  "server/validate.js — schema-driven input validation",
  "server/stats.js — dashboard statistics",
  "server/schema.js — generated data model",
  "web/index.html — SPA shell",
  "web/app.css — design system",
  "web/app.js — SPA controller (DOM APIs only)",
  "tests/ — node:test suites (schema, validate, store, stats, api)",
  "docs/architecture.md, docs/api.md, README.md",
];

function apiSpecFor(plan: ProjectPlan): Architecture["apiSpec"] {
  const spec: Architecture["apiSpec"] = [
    { method: "GET", path: "/api/health", purpose: "Liveness probe used by the QA boot check" },
    { method: "GET", path: "/api/schema", purpose: "Data model exposed to the UI (schema-driven rendering)" },
    { method: "GET", path: "/api/stats", purpose: "Dashboard statistics (domain-aware aggregation)" },
  ];
  for (const e of plan.entities) {
    spec.push(
      { method: "GET", path: `/api/${e.plural}`, purpose: `List ${e.plural} with search, filters and sorting` },
      { method: "POST", path: `/api/${e.plural}`, purpose: `Create a validated ${e.name.toLowerCase()}` },
      { method: "GET", path: `/api/${e.plural}/:id`, purpose: `Read one ${e.name.toLowerCase()}` },
      { method: "PATCH", path: `/api/${e.plural}/:id`, purpose: `Partially update a ${e.name.toLowerCase()}` },
      { method: "DELETE", path: `/api/${e.plural}/:id`, purpose: `Delete a ${e.name.toLowerCase()}` }
    );
  }
  return spec;
}

const SECURITY_REQUIREMENTS = [
  "All writes pass through schema-driven validation; unknown fields are stripped (mass-assignment protection)",
  "Frontend renders user data exclusively via DOM text nodes — no innerHTML with user input",
  "Request bodies capped (1 MB); malformed JSON rejected with 400",
  "Static file serving normalizes paths and blocks directory traversal",
  "No secrets in source; configuration via environment variables only",
  "No dynamic code execution (no eval / new Function) anywhere in the runtime path",
];

const DECISIONS = [
  { decision: "Zero-dependency Node.js runtime", rationale: "Minimizes supply-chain risk, guarantees the generated project runs anywhere with Node ≥ 18, and lets QA execute tests without installs." },
  { decision: "One schema drives API, validation, UI and tests", rationale: "A single source of truth eliminates drift between layers; adding a field updates the whole stack consistently." },
  { decision: "JSON file storage behind a store interface", rationale: "Honest MVP persistence that is transparent and debuggable; the interface boundary allows swapping in Postgres/Supabase later." },
  { decision: "DOM-API-only frontend", rationale: "XSS-safe by construction — user content never passes through an HTML parser." },
];

export const architectHandler: NodeHandler = async (ctx): Promise<NodeResult> => {
  const plan = requirePlan(ctx);
  const research = getArtifact<z.infer<typeof ResearchSchema>>(ctx, "research", ResearchSchema);
  ctx.emit("agent_thinking", "Architect designing the system", `Stack selection informed by ${research ? research.techRecommendations.length : 0} research recommendations…`);

  const deterministic: ArchitecturePayload = {
    ...ArchitectureSchema.parse({
      stack: {
        frontend: "Vanilla-JS SPA (schema-driven, no build step)",
        backend: `Node.js ≥ 18 (node:http) — ${plan.domain} domain modules`,
        database: "JSON files with atomic writes behind store.js",
        infrastructure: "Single process; Dockerfile included; runs on any Node host",
      },
      apiSpec: apiSpecFor(plan),
      securityRequirements: SECURITY_REQUIREMENTS,
      decisions: DECISIONS,
    }),
    dataModel: plan.entities,
    directoryStructure: DIRECTORY_TREE,
  };

  const res = await llmOrFallback(ctx, {
    system: ARCHITECT_SYSTEM,
    user:
      `Structured plan:\n${JSON.stringify(plan).slice(0, 4500)}\n\n` +
      `Research recommendations:\n${JSON.stringify(research?.techRecommendations ?? []).slice(0, 2000)}\n\n` +
      `Research challenges:\n${JSON.stringify(research?.challenges ?? []).slice(0, 1200)}`,
    schema: ArchitectureSchema,
    fallback: () => deterministic,
    fallbackNote: "Deterministic architect deriving stack, API and security design from the validated plan.",
  });

  // Merge: the LLM designs the API/stack; the data model & tree always
  // come from the validated plan so code generation stays consistent.
  const payload: ArchitecturePayload = {
    ...(res.payload as Architecture),
    dataModel: plan.entities,
    directoryStructure: DIRECTORY_TREE,
  };

  ctx.emit("agent_message", "Architecture blueprint ready", `${payload.apiSpec.length} endpoints · stack: ${payload.stack.backend}`, {
    stack: payload.stack,
    decisions: payload.decisions,
  });

  return {
    payload,
    summary: `Architecture defined: ${payload.apiSpec.length} API endpoints, ${payload.dataModel.length} entities, ${payload.securityRequirements.length} security requirements, ${payload.decisions.length} documented decisions.`,
    mode: res.mode,
  };
};
