// ─────────────────────────────────────────────────────────────
// Workflow graph: nodes (agent stages) + conditional edges.
// The scheduler resolves READY nodes generically (dependencies +
// edge conditions), so parallel branches are supported by design.
// ─────────────────────────────────────────────────────────────
import type { AgentArtifact, AgentId, RunState, WorkflowNodeId } from "../types";
import { getLlmConfig } from "../llm";

export interface NodeDef {
  id: WorkflowNodeId;
  agent: AgentId | "system";
  label: string;
  description: string;
  dependsOn: WorkflowNodeId[];
  /** Max execution attempts (1 = no retry). */
  maxAttempts: number;
  timeoutMs: number;
}

const t = (base: number) => Number(process.env.DEVFORGE_NODE_TIMEOUT_MS || base);

export const NODES: NodeDef[] = [
  { id: "intake", agent: "ceo", label: "Executive Intake", description: "CEO analyses the idea, sets objectives and produces the structured project plan.", dependsOn: [], maxAttempts: 2, timeoutMs: t(150000) },
  { id: "planning", agent: "pm", label: "Project Planning", description: "PM converts the plan into milestones, tasks and a dependency graph.", dependsOn: ["intake"], maxAttempts: 2, timeoutMs: t(150000) },
  { id: "research", agent: "research", label: "Research & Requirements", description: "Research produces requirements, recommendations and honest market notes.", dependsOn: ["planning"], maxAttempts: 2, timeoutMs: t(150000) },
  { id: "architecture", agent: "architect", label: "System Architecture", description: "Architect designs stack, API spec, data model and security requirements.", dependsOn: ["research"], maxAttempts: 2, timeoutMs: t(180000) },
  { id: "design", agent: "designer", label: "UI/UX Design", description: "Designer produces the design system, pages, components and a11y spec.", dependsOn: ["architecture"], maxAttempts: 2, timeoutMs: t(150000) },
  { id: "develop", agent: "developer", label: "Software Generation", description: "Developer materializes the real project: source, tests, docs, config.", dependsOn: ["design"], maxAttempts: 2, timeoutMs: t(180000) },
  { id: "qa", agent: "qa", label: "Quality Assurance", description: "QA executes real syntax checks, unit tests and a live boot/CRUD check.", dependsOn: ["develop"], maxAttempts: 1, timeoutMs: t(240000) },
  { id: "fix", agent: "developer", label: "Autonomous Repair", description: "Developer receives real QA failures and applies targeted patches.", dependsOn: ["qa"], maxAttempts: 1, timeoutMs: t(180000) },
  { id: "security", agent: "security", label: "Security Review", description: "Security static-analyzes the generated code and scores it.", dependsOn: ["qa"], maxAttempts: 1, timeoutMs: t(120000) },
  { id: "devops", agent: "devops", label: "DevOps Readiness", description: "DevOps validates structure/config and writes deployment documentation.", dependsOn: ["security"], maxAttempts: 1, timeoutMs: t(120000) },
  { id: "review", agent: "ceo", label: "CEO Delivery Review", description: "CEO reviews all department outputs and issues the delivery verdict.", dependsOn: ["devops"], maxAttempts: 2, timeoutMs: t(150000) },
  { id: "deliver", agent: "devops", label: "Package & Deliver", description: "Packages the project into a downloadable ZIP and finalizes delivery.", dependsOn: ["review"], maxAttempts: 1, timeoutMs: t(120000) },
];

export const NODE_BY_ID = new Map(NODES.map((n) => [n.id, n]));

export interface Edge {
  from: WorkflowNodeId;
  to: WorkflowNodeId;
  when?: (artifacts: Record<string, AgentArtifact>, run: RunState) => boolean;
  label?: string;
}

export const EDGES: Edge[] = [
  { from: "intake", to: "planning" },
  { from: "planning", to: "research" },
  { from: "research", to: "architecture" },
  { from: "architecture", to: "design" },
  { from: "design", to: "develop" },
  { from: "develop", to: "qa" },
  {
    from: "qa", to: "fix",
    when: (artifacts, run) => {
      const qa = artifacts.qa?.payload as { verdict?: string } | undefined;
      return qa?.verdict === "fail" && run.debugCycles < run.maxDebugCycles && llmAvailable();
    },
    label: "QA failed → repair cycle",
  },
  { from: "fix", to: "qa", label: "Re-run QA after patch" },
  {
    from: "qa", to: "security",
    when: (artifacts) => (artifacts.qa?.payload as { verdict?: string } | undefined)?.verdict === "pass",
    label: "QA passed",
  },
  { from: "security", to: "devops" },
  { from: "devops", to: "review" },
  {
    from: "review", to: "deliver",
    when: (artifacts) => (artifacts.review?.payload as { verdict?: string } | undefined)?.verdict === "pass",
    label: "Delivery approved",
  },
];

function llmAvailable(): boolean {
  return !!getLlmConfig();
}

export function outgoingEdges(node: WorkflowNodeId): Edge[] {
  return EDGES.filter((e) => e.from === node);
}

export function incomingEdges(node: WorkflowNodeId): Edge[] {
  return EDGES.filter((e) => e.to === node);
}

/**
 * Is `node` ready to execute?
 * All dependencies must be completed/skipped, and at least one incoming
 * edge from a completed dependency must satisfy its condition (default: pass).
 */
export function isReady(node: NodeDef, run: RunState): boolean {
  if (run.nodes[node.id]?.status !== "pending") return false;
  for (const dep of node.dependsOn) {
    const st = run.nodes[dep]?.status;
    if (st !== "completed" && st !== "skipped") return false;
  }
  if (node.dependsOn.length === 0) return true;
  return incomingEdges(node.id).some((e) => {
    if (run.nodes[e.from]?.status !== "completed") return false;
    if (!e.when) return true;
    try {
      return e.when(run.artifacts, run);
    } catch {
      return false;
    }
  });
}

/** Should `node` be marked skipped? (all incoming paths are closed) */
export function isSkippable(node: NodeDef, run: RunState): boolean {
  if (run.nodes[node.id]?.status !== "pending") return false;
  if (node.dependsOn.length === 0) return false;
  const depsSettled = node.dependsOn.every((d) => {
    const st = run.nodes[d]?.status;
    return st === "completed" || st === "skipped" || st === "failed";
  });
  if (!depsSettled) return false;
  // If any dependency is still able to produce a live edge, don't skip.
  const canStillFire = incomingEdges(node.id).some((e) => {
    const st = run.nodes[e.from]?.status;
    if (st === "completed") return false; // handled by isReady
    return st === "pending" || st === "running" || st === "failed";
  });
  if (canStillFire) return false;
  // Every incoming edge from completed deps evaluated false → dead end.
  return incomingEdges(node.id).every((e) => {
    if (run.nodes[e.from]?.status !== "completed") return true;
    if (!e.when) return false;
    try {
      return !e.when(run.artifacts, run);
    } catch {
      return true;
    }
  });
}
