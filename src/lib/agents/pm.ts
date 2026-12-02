// ─────────────────────────────────────────────────────────────
// Project Manager Agent — converts the structured plan into
// milestones, a prioritized task list and a dependency graph.
// ─────────────────────────────────────────────────────────────
import { z } from "zod";
import { PM_PLANNING_SYSTEM } from "../prompts";
import type { ProjectPlan } from "../types";
import { llmOrFallback, requirePlan, type AgentContext, type NodeHandler, type NodeResult } from "./shared";

export const PlanningSchema = z.object({
  milestones: z.array(z.object({ id: z.string().min(1).max(8), name: z.string().min(2).max(80), target: z.string().min(2).max(160) })).min(2).max(8),
  tasks: z
    .array(
      z.object({
        id: z.string().min(1).max(10),
        title: z.string().min(3).max(160),
        assignee: z.enum(["ceo", "pm", "research", "architect", "designer", "developer", "qa", "security", "devops"]),
        dependsOn: z.array(z.string().max(10)).max(10),
        priority: z.enum(["p0", "p1", "p2"]),
        milestone: z.string().min(1).max(8),
        nodeId: z.string().max(20).nullable().optional(),
      })
    )
    .min(4)
    .max(30),
});

export type Planning = z.infer<typeof PlanningSchema>;

const VALID_NODES = new Set(["intake", "planning", "research", "architecture", "design", "develop", "qa", "fix", "security", "devops", "review", "deliver"]);

export function deterministicPlanning(plan: ProjectPlan): Planning {
  const milestones: Planning["milestones"] = [
    { id: "M1", name: "Discovery & Plan", target: "Requirements, recommendations and execution plan agreed" },
    { id: "M2", name: "Blueprint", target: "Architecture and UI specification frozen" },
    { id: "M3", name: "Build", target: "Application code, tests and docs generated" },
    { id: "M4", name: "Verify", target: "QA green and security scan clean" },
    { id: "M5", name: "Ship", target: "Delivery review passed, package produced" },
  ];

  const tasks: Planning["tasks"] = [
    { id: "T1", title: "Analyze idea & produce structured plan", assignee: "ceo", dependsOn: [], priority: "p0", milestone: "M1", nodeId: "intake" },
    { id: "T2", title: "Build milestones, task list & dependency graph", assignee: "pm", dependsOn: ["T1"], priority: "p0", milestone: "M1", nodeId: "planning" },
    { id: "T3", title: "Define requirements & technical recommendations", assignee: "research", dependsOn: ["T2"], priority: "p0", milestone: "M1", nodeId: "research" },
    { id: "T4", title: "Design architecture, API spec & data model", assignee: "architect", dependsOn: ["T3"], priority: "p0", milestone: "M2", nodeId: "architecture" },
    { id: "T5", title: "Produce UI spec, design system & a11y plan", assignee: "designer", dependsOn: ["T4"], priority: "p0", milestone: "M2", nodeId: "design" },
  ];

  let n = 6;
  const tid = () => `T${n++}`;
  const designTask = "T5";

  for (const entity of plan.entities) {
    tasks.push({
      id: tid(),
      title: `Implement ${entity.name} model, validation & REST API`,
      assignee: "developer",
      dependsOn: [designTask],
      priority: "p0",
      milestone: "M3",
      nodeId: "develop",
    });
  }
  tasks.push({ id: tid(), title: "Build schema-driven web UI (list, create, edit, filter, dashboard)", assignee: "developer", dependsOn: [designTask], priority: "p0", milestone: "M3", nodeId: "develop" });
  tasks.push({ id: tid(), title: "Write automated test suite (validation, store, stats, API contract)", assignee: "developer", dependsOn: [designTask], priority: "p0", milestone: "M3", nodeId: "develop" });
  tasks.push({ id: tid(), title: "Generate README, API docs & deployment config", assignee: "developer", dependsOn: [designTask], priority: "p2", milestone: "M3", nodeId: "develop" });

  const verifyBase = tasks[tasks.length - 3].id; // first dev task? use all M3 dev tasks
  const devTasks = tasks.filter((t) => t.nodeId === "develop").map((t) => t.id);
  const qaTask = tid();
  tasks.push({ id: qaTask, title: "Execute syntax checks, unit tests & live boot/CRUD verification", assignee: "qa", dependsOn: devTasks, priority: "p0", milestone: "M4", nodeId: "qa" });
  const fixTask = tid();
  tasks.push({ id: fixTask, title: "Repair cycle: apply targeted patches for QA failures (if any)", assignee: "developer", dependsOn: [qaTask], priority: "p1", milestone: "M4", nodeId: "fix" });
  const secTask = tid();
  tasks.push({ id: secTask, title: "Static security analysis & severity scoring", assignee: "security", dependsOn: [qaTask], priority: "p0", milestone: "M4", nodeId: "security" });
  const devopsTask = tid();
  tasks.push({ id: devopsTask, title: "Deployment readiness audit & runbook", assignee: "devops", dependsOn: [secTask], priority: "p1", milestone: "M5", nodeId: "devops" });
  const reviewTask = tid();
  tasks.push({ id: reviewTask, title: "CEO delivery review & verdict", assignee: "ceo", dependsOn: [devopsTask], priority: "p0", milestone: "M5", nodeId: "review" });
  const deliverTask = tid();
  tasks.push({ id: deliverTask, title: "Package deliverables (ZIP) & close project", assignee: "devops", dependsOn: [reviewTask], priority: "p0", milestone: "M5", nodeId: "deliver" });

  void verifyBase;
  return { milestones, tasks };
}

function validatePlanning(p: Planning): Planning {
  const ids = new Set(p.tasks.map((t) => t.id));
  const milestones = new Set(p.milestones.map((m) => m.id));
  // Drop tasks with dangling references instead of failing the whole stage.
  const tasks = p.tasks
    .filter((t) => t.dependsOn.every((d) => ids.has(d)) && milestones.has(t.milestone))
    .map((t) => ({ ...t, nodeId: t.nodeId && VALID_NODES.has(t.nodeId) ? t.nodeId : null }));
  return { milestones: p.milestones, tasks };
}

export const planningHandler: NodeHandler = async (ctx): Promise<NodeResult> => {
  const plan = requirePlan(ctx);
  ctx.emit("agent_thinking", "PM building the execution plan", `Scheduling work for ${plan.entities.length} entities across 5 milestones…`);

  const res = await llmOrFallback(ctx, {
    system: PM_PLANNING_SYSTEM,
    user: `Structured plan:\n${JSON.stringify(plan).slice(0, 5000)}`,
    schema: PlanningSchema,
    fallback: () => deterministicPlanning(plan),
    fallbackNote: "Deterministic planner generating the standard milestone/task graph for this domain.",
  });

  const planning = validatePlanning(res.payload as Planning);
  const p0 = planning.tasks.filter((t) => t.priority === "p0").length;

  ctx.emit("tasks_created", `${planning.tasks.length} tasks across ${planning.milestones.length} milestones`, `${p0} P0 tasks. Dependency graph resolved.`, {
    milestones: planning.milestones,
    tasks: planning.tasks,
  });

  return {
    payload: planning,
    summary: `Plan ready: ${planning.milestones.length} milestones, ${planning.tasks.length} tasks (${p0} P0), dependency graph resolved.`,
    mode: res.mode,
  };
};
