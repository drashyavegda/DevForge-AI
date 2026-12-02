// ─────────────────────────────────────────────────────────────
// DevForge AI — core domain types
// ─────────────────────────────────────────────────────────────

export type AgentId =
  | "ceo"
  | "pm"
  | "research"
  | "architect"
  | "designer"
  | "developer"
  | "qa"
  | "security"
  | "devops";

export type AgentFloorStatus = "idle" | "working" | "waiting" | "completed" | "failed";

export interface AgentInfo {
  id: AgentId;
  name: string;
  department: string;
  title: string;
  emoji: string;
  responsibilities: string[];
}

export type RunStatus =
  | "queued"
  | "running"
  | "paused"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "cancelled";

export type NodeStatus = "pending" | "running" | "completed" | "failed" | "skipped";

export type ExecutionMode = "live-llm" | "deterministic";

export interface Task {
  id: string;
  title: string;
  assignee: AgentId;
  dependsOn: string[];
  priority: "p0" | "p1" | "p2";
  status: "todo" | "in_progress" | "done" | "blocked";
  milestone: string;
}

export interface Milestone {
  id: string;
  name: string;
  target: string;
}

export interface ProjectPlan {
  appName: string;
  tagline: string;
  domain: string; // finance | tasks | inventory | notes | contacts | health | recipes | bookmarks | generic
  entities: PlanEntity[];
  features: string[];
  targetUsers: string[];
  extraRequirements: string[];
}

export interface PlanEntity {
  name: string; // PascalCase singular, e.g. Transaction
  plural: string; // e.g. transactions
  fields: PlanField[];
}

export interface PlanField {
  name: string; // camelCase
  label: string;
  type: "string" | "number" | "date" | "enum" | "boolean";
  required: boolean;
  enumValues?: string[];
  description?: string;
}

export interface Project {
  id: string;
  name: string;
  idea: string;
  description: string;
  audience: string;
  stack: string;
  projectType: string;
  requirements: string;
  status: "draft" | "building" | "completed" | "failed" | "cancelled";
  createdAt: string;
  updatedAt: string;
  latestRunId?: string;
  sample?: boolean;
  /** Human-in-the-loop: pause for approval after the architecture stage. */
  requireApproval?: boolean;
}

export interface RunEvent {
  id: string;
  runId: string;
  at: string;
  type:
    | "run_started"
    | "run_mode"
    | "run_paused"
    | "run_resumed"
    | "run_cancelled"
    | "run_completed"
    | "run_failed"
    | "node_started"
    | "node_completed"
    | "node_failed"
    | "node_retry"
    | "agent_thinking"
    | "agent_message"
    | "tasks_created"
    | "files_generated"
    | "test_report"
    | "security_report"
    | "debug_cycle"
    | "approval_requested"
    | "approval_resolved"
    | "artifact_ready"
    | "error";
  agent?: AgentId | "system";
  nodeId?: string;
  title: string;
  detail?: string;
  data?: Record<string, unknown>;
}

export interface ApprovalRequest {
  id: string;
  nodeId: string;
  title: string;
  details: string;
  options: { id: string; label: string }[];
  requestedAt: string;
}

export interface NodeState {
  nodeId: string;
  status: NodeStatus;
  attempts: number;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  error?: string;
}

export interface LlmUsage {
  llmCalls: number;
  llmErrors: number;
  promptTokens?: number;
  completionTokens?: number;
}

export interface RunState {
  id: string;
  projectId: string;
  status: RunStatus;
  mode: ExecutionMode;
  llmProvider?: string;
  llmModel?: string;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  nodes: Record<string, NodeState>;
  currentNodes: string[];
  debugCycles: number;
  maxDebugCycles: number;
  approval?: ApprovalRequest;
  approvalResolvedFor?: string[];
  architectureFeedback?: string;
  usage: LlmUsage;
  artifacts: Record<string, AgentArtifact>;
  agentStatus: Record<AgentId, AgentFloorStatus>;
  agentLastAction: Record<AgentId, string>;
  cancelRequested?: boolean;
  pauseRequested?: boolean;
}

export interface AgentArtifact {
  agent: AgentId | "system";
  nodeId: string;
  mode: ExecutionMode;
  finishedAt: string;
  durationMs: number;
  summary: string;
  payload: unknown; // zod-validated structured output
}

export interface GeneratedFile {
  path: string; // relative to generated root
  bytes: number;
  kind: "source" | "test" | "doc" | "config" | "asset";
}

/** Generated file with its content (loaded from Supabase Storage). */
export interface GeneratedFileContent extends GeneratedFile {
  content: string;
}

/** Run projection without nodes/artifacts (list endpoints, dashboard). */
export type RunSummary = Pick<
  RunState,
  "id" | "projectId" | "status" | "mode" | "startedAt" | "finishedAt" | "durationMs" | "debugCycles" | "usage"
>;

// ── Workflow graph ──

export type WorkflowNodeId =
  | "intake"
  | "planning"
  | "research"
  | "architecture"
  | "design"
  | "develop"
  | "qa"
  | "fix"
  | "security"
  | "devops"
  | "review"
  | "deliver";

export interface WorkflowEdge {
  from: WorkflowNodeId;
  to: WorkflowNodeId;
  /** Optional condition evaluated after `from` completes; default = proceed. */
  when?: (artifacts: Record<string, AgentArtifact>, run: RunState) => boolean;
  label?: string;
}

// ── QA ──

export interface QaCheck {
  name: string;
  type: "syntax" | "unit-test" | "boot" | "structure";
  passed: boolean;
  detail: string;
  durationMs?: number;
  failures?: { file: string; message: string }[];
}

export interface QaReport {
  verdict: "pass" | "fail";
  checks: QaCheck[];
  tests: { passed: number; failed: number; total: number };
  failures: { file: string; message: string; snippet?: string }[];
  generatedDir: string;
  notes: string[];
}

// ── Security ──

export interface SecurityFinding {
  id: string;
  rule: string;
  severity: "critical" | "high" | "medium" | "low" | "info";
  file: string;
  line?: number;
  description: string;
  remediation: string;
}

export interface SecurityReport {
  score: number; // 0-100
  summary: string;
  findings: SecurityFinding[];
  stats: { filesScanned: number; bySeverity: Record<string, number> };
}

// ── DevOps ──

export interface DevOpsReport {
  readiness: { item: string; ok: boolean; note: string }[];
  envVars: { name: string; required: boolean; description: string }[];
  deployment: { platform: string; instructions: string[] };
  runbook: string[];
}

// ── GitHub ──

export interface PublishResult {
  ok: boolean;
  repoUrl?: string;
  message: string;
  filesCommitted?: number;
}

export const AGENT_REGISTRY: AgentInfo[] = [
  {
    id: "ceo",
    name: "Aria CEO",
    department: "Executive Office",
    title: "Chief Executive Officer",
    emoji: "🧭",
    responsibilities: [
      "Understands business & technical objectives",
      "Breaks the project into departments",
      "Coordinates dependencies & monitors progress",
      "Reviews deliverables, requests human approval",
    ],
  },
  {
    id: "pm",
    name: "Morgan PM",
    department: "Project Management",
    title: "Project Manager",
    emoji: "🗂️",
    responsibilities: [
      "Converts requirements into development tasks",
      "Creates & prioritizes milestones",
      "Assigns tasks, tracks completion, flags blockers",
    ],
  },
  {
    id: "research",
    name: "Dr. Riley",
    department: "Research Department",
    title: "Research Analyst",
    emoji: "🔬",
    responsibilities: [
      "Analyzes the idea & target users",
      "Produces requirements & technical recommendations",
      "Identifies challenges (no fabricated sources)",
    ],
  },
  {
    id: "architect",
    name: "Atlas",
    department: "Architecture Department",
    title: "Software Architect",
    emoji: "🏛️",
    responsibilities: [
      "Designs application architecture & stack",
      "Defines API endpoints & data model",
      "Plans directory structure & security requirements",
    ],
  },
  {
    id: "designer",
    name: "Iris",
    department: "Design Department",
    title: "UI/UX Designer",
    emoji: "🎨",
    responsibilities: [
      "Designs UX flows & page layouts",
      "Defines design system & tokens",
      "Specifies accessible, responsive components",
    ],
  },
  {
    id: "developer",
    name: "Devon",
    department: "Engineering Department",
    title: "Senior Full-Stack Engineer",
    emoji: "⚙️",
    responsibilities: [
      "Writes the actual application source files",
      "Implements backend, frontend & integrations",
      "Applies corrections during repair cycles",
    ],
  },
  {
    id: "qa",
    name: "Quinn",
    department: "Quality Assurance",
    title: "QA Automation Engineer",
    emoji: "🧪",
    responsibilities: [
      "Runs real syntax checks, unit tests & boot checks",
      "Reports genuine pass/fail results",
      "Triggers controlled repair cycles",
    ],
  },
  {
    id: "security",
    name: "Sentinel",
    department: "Security Department",
    title: "Application Security Engineer",
    emoji: "🛡️",
    responsibilities: [
      "Static-analyzes generated code for vulnerabilities",
      "Detects exposed secrets & unsafe input handling",
      "Reports findings with severity levels",
    ],
  },
  {
    id: "devops",
    name: "Pipeline",
    department: "DevOps Department",
    title: "DevOps Engineer",
    emoji: "🚀",
    responsibilities: [
      "Validates project structure & build config",
      "Documents environment variables & deployment",
      "Checks deployment readiness honestly",
    ],
  },
];

export function agentInfo(id: AgentId | "system"): AgentInfo | undefined {
  if (id === "system") return undefined;
  return AGENT_REGISTRY.find((a) => a.id === id);
}
