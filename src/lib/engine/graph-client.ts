// Client-safe copy of the workflow node list (no server imports).
// Kept in sync with engine/graph.ts NODES definitions.
export interface ClientNode {
  id: string;
  agent: string;
  label: string;
  description: string;
}

export const NODES: ClientNode[] = [
  { id: "intake", agent: "ceo", label: "CEO Intake", description: "Analyzes the idea and produces the structured plan." },
  { id: "planning", agent: "pm", label: "Planning", description: "Milestones, tasks and dependency graph." },
  { id: "research", agent: "research", label: "Research", description: "Requirements and recommendations." },
  { id: "architecture", agent: "architect", label: "Architecture", description: "Stack, API, data model, security." },
  { id: "design", agent: "designer", label: "Design", description: "Design system, pages, components." },
  { id: "develop", agent: "developer", label: "Development", description: "Real code generation." },
  { id: "qa", agent: "qa", label: "QA", description: "Real syntax/unit/boot checks." },
  { id: "fix", agent: "developer", label: "Repair", description: "Targeted patches for QA failures." },
  { id: "security", agent: "security", label: "Security", description: "Static analysis scan." },
  { id: "devops", agent: "devops", label: "DevOps", description: "Readiness & deployment docs." },
  { id: "review", agent: "ceo", label: "CEO Review", description: "Delivery verdict." },
  { id: "deliver", agent: "devops", label: "Delivery", description: "ZIP packaging." },
];
