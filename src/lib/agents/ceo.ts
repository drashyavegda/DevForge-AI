// ─────────────────────────────────────────────────────────────
// CEO Agent — Executive Intake + Final Delivery Review.
// Intake produces the structured project plan that the whole
// pipeline consumes; review issues the honest delivery verdict.
// ─────────────────────────────────────────────────────────────
import { z } from "zod";
import { analyzeIdea } from "../analyzer";
import { CEO_INTAKE_SYSTEM, CEO_REVIEW_SYSTEM } from "../prompts";
import type { ProjectPlan } from "../types";
import { llmOrFallback, requirePlan, truncate, userData, type AgentContext, type NodeHandler, type NodeResult } from "./shared";

// ── Intake ──

const IntakeBriefSchema = z.object({
  objective: z.string().min(5).max(400),
  businessGoals: z.array(z.string().min(3).max(200)).min(2).max(6),
  successCriteria: z.array(z.string().min(3).max(200)).min(2).max(6),
  risks: z.array(z.string().min(3).max(240)).min(1).max(6),
  departments: z
    .array(z.object({ department: z.string().min(2).max(60), agentId: z.string().min(2).max(20), mission: z.string().min(3).max(240) }))
    .min(3)
    .max(10),
});

type IntakeBrief = z.infer<typeof IntakeBriefSchema>;

const IntakePayloadSchema = IntakeBriefSchema.extend({
  plan: z.any(), // validated separately by analyzeIdea's own schema
  rationale: z.array(z.string()).default([]),
});

const DEPARTMENTS_FALLBACK = [
  { department: "Executive Office", agentId: "ceo", mission: "Own objectives, coordinate departments and sign off delivery." },
  { department: "Project Management", agentId: "pm", mission: "Turn the plan into milestones, tasks and a dependency graph." },
  { department: "Research Department", agentId: "research", mission: "Define requirements, recommendations and honest market context." },
  { department: "Architecture Department", agentId: "architect", mission: "Design the stack, API surface, data model and security requirements." },
  { department: "Design Department", agentId: "designer", mission: "Produce the design system, pages, components and accessibility spec." },
  { department: "Engineering Department", agentId: "developer", mission: "Generate the real application code, tests and documentation." },
  { department: "Quality Assurance", agentId: "qa", mission: "Execute real syntax, unit and boot checks; report genuine results." },
  { department: "Security Department", agentId: "security", mission: "Static-analyze the codebase and score security posture." },
  { department: "DevOps Department", agentId: "devops", mission: "Validate readiness and write deployment documentation; package deliverables." },
];

function briefFromDomain(plan: ProjectPlan): IntakeBrief {
  const domainGoals: Record<string, { goals: string[]; criteria: string[]; risks: string[] }> = {
    finance: {
      goals: [
        "Give users a clear, trustworthy view of cash flow",
        "Make budgeting actionable with per-category limits",
        "Keep data entry fast enough that users actually stay consistent",
      ],
      criteria: [
        "Income/expense/balance statistics compute correctly (verified by tests)",
        "Transactions and budgets survive create → read → update → delete",
        "Validation rejects invalid amounts, types and dates",
      ],
      risks: [
        "Category discipline affects budget accuracy — UX must make categorization easy",
        "Floating-point money math needs consistent rounding in stats",
      ],
    },
    tasks: {
      goals: ["Reduce friction between capturing a task and finishing it", "Make priorities and due dates visible at a glance"],
      criteria: ["Status transitions work end-to-end", "Overdue detection is correct", "Search and filters return accurate results"],
      risks: ["Feature creep toward full PM suites — keep the core loop tight"],
    },
    default: {
      goals: [`Deliver a working ${plan.appName} that users can run immediately`, "Prove the idea with real, tested functionality"],
      criteria: ["Generated test suite passes", "Application boots and serves its API", "Security scan shows no critical findings"],
      risks: ["Scope growth beyond the MVP", "Data model changes late in the build"],
    },
  };
  const d = domainGoals[plan.domain] ?? domainGoals.default;
  return {
    objective: `Build "${plan.appName}" — ${plan.tagline.replace(/\.$/, "")}. The company will plan, design, generate, test and package a runnable full-stack application from this idea.`,
    businessGoals: d.goals,
    successCriteria: d.criteria,
    risks: d.risks,
    departments: DEPARTMENTS_FALLBACK,
  };
}

export const intakeHandler: NodeHandler = async (ctx): Promise<NodeResult> => {
  ctx.emit("agent_thinking", "CEO analyzing the idea", "Reading objectives, scoping departments, preparing the structured plan…");
  const analysis = await analyzeIdea(ctx.idea, { audience: ctx.audience, name: ctx.project.name });
  const plan = analysis.plan;

  ctx.emit("agent_message", "Requirement analysis complete", analysis.rationale.join(" "), {
    domain: plan.domain,
    entities: plan.entities.map((e) => e.plural),
    mode: analysis.mode,
  });

  let brief: IntakeBrief;
  let mode: "live-llm" | "deterministic";

  if (analysis.mode === "live-llm") {
    // Plan came from the LLM; ask the CEO to frame objectives/risks around it.
    const res = await llmOrFallback(ctx, {
      system: CEO_INTAKE_SYSTEM,
      user: `Idea:\n${userData(ctx.idea)}\n\nStructured plan (already validated):\n${JSON.stringify(plan).slice(0, 4000)}`,
      schema: IntakeBriefSchema,
      fallback: () => briefFromDomain(plan),
      fallbackNote: false,
    });
    brief = res.payload;
    mode = res.mode;
  } else {
    brief = briefFromDomain(plan);
    mode = "deterministic";
  }

  const payload = { ...brief, plan, rationale: analysis.rationale };
  const summary = `Intake complete: "${plan.appName}" (${plan.domain} domain, ${plan.entities.length} ${plan.entities.length === 1 ? "entity" : "entities"}, ${plan.features.length} features). ${brief.departments.length} departments engaged.`;

  return {
    payload,
    summary,
    mode,
  };
};

// ── Final review ──

const ReviewSchema = z.object({
  deliverables: z.array(z.string().min(2).max(200)).min(2).max(10),
  qualityAssessment: z.string().min(10).max(1200),
  recommendations: z.array(z.string().min(2).max(240)).min(1).max(8),
  verdict: z.enum(["pass", "fail"]),
  verdictReason: z.string().min(5).max(400),
});

type Review = z.infer<typeof ReviewSchema>;

function deterministicReview(ctx: AgentContext): Review {
  const qa = ctx.artifacts.qa?.payload as { verdict?: string; tests?: { passed: number; failed: number; total: number }; checks?: { name: string; passed: boolean }[] } | undefined;
  const sec = ctx.artifacts.security?.payload as { score?: number; findings?: { severity: string }[]; stats?: { filesScanned: number } } | undefined;
  const dev = ctx.artifacts.devops?.payload as { readiness?: { item: string; ok: boolean }[] } | undefined;
  const devArt = ctx.artifacts.develop?.payload as { files?: unknown[]; totalBytes?: number } | undefined;

  const qaPassed = qa?.verdict === "pass";
  const criticalHigh = (sec?.findings ?? []).filter((f) => f.severity === "critical" || f.severity === "high").length;
  const readinessFails = (dev?.readiness ?? []).filter((r) => !r.ok).length;
  const verdict: Review["verdict"] = qaPassed && criticalHigh === 0 && readinessFails === 0 ? "pass" : "fail";

  const reasons: string[] = [];
  if (!qaPassed) reasons.push("QA did not pass");
  if (criticalHigh > 0) reasons.push(`${criticalHigh} critical/high security finding(s)`);
  if (readinessFails > 0) reasons.push(`${readinessFails} deployment readiness check(s) failed`);
  if (verdict === "pass") reasons.push("all quality gates passed");

  const deliverables = [
    `Runnable full-stack source code (${devArt?.files?.length ?? 0} files, ${((devArt?.totalBytes ?? 0) / 1024).toFixed(0)} KB)`,
    `Automated test suite — ${qa?.tests?.passed ?? 0}/${qa?.tests?.total ?? 0} passing`,
    "API + architecture documentation (docs/)",
    "Deployment instructions & environment template (.env.example, Dockerfile)",
    "Downloadable ZIP archive of the entire project",
  ];

  const qualityAssessment =
    `QA verdict: ${qa?.verdict ?? "n/a"} (${qa?.tests?.passed ?? 0}/${qa?.tests?.total ?? 0} unit tests; syntax, boot and CRUD checks ${qaPassed ? "all green" : "reported failures"}). ` +
    `Security static scan: ${sec?.score ?? "n/a"}/100 across ${sec?.stats?.filesScanned ?? 0} files, ${criticalHigh} critical/high finding(s). ` +
    `DevOps readiness: ${readinessFails === 0 ? "all checks passed" : readinessFails + " check(s) need attention"}.`;

  const recommendations = [
    ...(criticalHigh > 0 ? ["Resolve critical/high security findings before any production use"] : []),
    "Add authentication before exposing the app beyond localhost",
    "Replace the JSON file store with a managed database for multi-user production",
    "Connect an LLM API key to upgrade future builds to live-LLM planning and semantic repair",
  ];

  return {
    deliverables,
    qualityAssessment,
    recommendations,
    verdict,
    verdictReason:
      verdict === "pass"
        ? "All quality gates passed on real executions: QA green, no critical/high security findings, deployment checks complete."
        : `Delivery blocked: ${reasons.join("; ")}.`,
  };
}

export const reviewHandler: NodeHandler = async (ctx): Promise<NodeResult> => {
  const plan = requirePlan(ctx);
  ctx.emit("agent_thinking", "CEO reviewing deliverables", "Checking QA results, security scan, DevOps readiness against the quality bar…");

  const det = deterministicReview(ctx);
  const res = await llmOrFallback(ctx, {
    system: CEO_REVIEW_SYSTEM,
    user:
      `Project: ${plan.appName} (${plan.domain})\n` +
      `QA: ${JSON.stringify(ctx.artifacts.qa?.payload ?? {}).slice(0, 2500)}\n` +
      `Security: ${JSON.stringify({ score: (ctx.artifacts.security?.payload as { score?: number })?.score, findings: ((ctx.artifacts.security?.payload as { findings?: unknown[] })?.findings ?? []).slice(0, 10) }).slice(0, 2500)}\n` +
      `DevOps readiness: ${JSON.stringify(ctx.artifacts.devops?.payload ?? {}).slice(0, 1500)}\n` +
      `Generated files: ${JSON.stringify({ count: (ctx.artifacts.develop?.payload as { files?: unknown[] })?.files?.length, bytes: (ctx.artifacts.develop?.payload as { totalBytes?: number })?.totalBytes })}`,
    schema: ReviewSchema,
    fallback: () => det,
    fallbackNote: "Deterministic verdict computed directly from QA/security/DevOps artifacts.",
  });

  const review = res.payload as Review;
  // Honesty guard: an LLM verdict of "pass" is OVERRIDDEN when the real
  // quality gates failed. The model can be wrong; the artifacts can't.
  if (review.verdict === "pass" && det.verdict === "fail") {
    ctx.emit("agent_message", "Verdict overridden by quality gates", `LLM suggested "pass" but real QA/security results say "${det.verdictReason}". Overriding to FAIL.`);
    review.verdict = "fail";
    review.verdictReason = det.verdictReason;
  }

  ctx.emit("agent_message", "CEO review complete", review.verdictReason, { verdict: review.verdict });
  return {
    payload: review,
    summary: `Verdict: ${review.verdict.toUpperCase()} — ${truncate(review.verdictReason, 160)}`,
    mode: res.mode,
  };
};
