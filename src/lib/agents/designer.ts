// ─────────────────────────────────────────────────────────────
// UI/UX Designer Agent — design system, pages, components and
// accessibility spec. Consumes architecture + research output.
// ─────────────────────────────────────────────────────────────
import { z } from "zod";
import { DESIGNER_SYSTEM } from "../prompts";
import type { ProjectPlan } from "../types";
import { getArtifact, llmOrFallback, requirePlan, type AgentContext, type NodeHandler, type NodeResult } from "./shared";

export const DesignSchema = z.object({
  designSystem: z.object({
    palette: z.array(z.string().min(2).max(60)).min(3).max(10),
    typography: z.string().min(4).max(240),
    spacing: z.string().min(2).max(120),
    radius: z.string().min(1).max(60),
    style: z.string().min(4).max(240),
  }),
  pages: z.array(z.object({ name: z.string().min(2).max(60), route: z.string().min(1).max(60), purpose: z.string().min(4).max(240) })).min(2).max(8),
  components: z.array(z.object({ name: z.string().min(2).max(60), role: z.string().min(4).max(240), states: z.array(z.string().min(1).max(40)).min(1).max(8) })).min(4).max(12),
  accessibility: z.array(z.string().min(4).max(240)).min(3).max(10),
  responsiveness: z.string().min(10).max(400),
});

export type Design = z.infer<typeof DesignSchema>;

export const DesignPayloadSchema = DesignSchema.extend({
  audience: z.array(z.string()).default([]),
});
export type DesignPayload = z.infer<typeof DesignPayloadSchema>;

function deterministicDesign(plan: ProjectPlan, audience: string[]): DesignPayload {
  const pages: Design["pages"] = [
    { name: "Dashboard", route: "#/dashboard", purpose: "At-a-glance stats: headline cards + domain breakdowns + latest records" },
    ...plan.entities.map((e) => ({
      name: `${e.name}s`,
      route: `#/${e.plural}`,
      purpose: `Browse, search, filter, create, edit and delete ${e.plural.toLowerCase()} in a dense, readable table`,
    })),
  ];
  return {
    designSystem: {
      palette: ["#0b0e16 (background)", "#131828 (panels)", "#4f7cff (electric blue)", "#8b5cf6 (violet accent)", "#34d399 (positive)", "#f87171 (negative)", "#e8ecf6 (text)"],
      typography: "System UI stack, 15px base, 750-weight headings with tight letter-spacing; tabular numerals for data",
      spacing: "4px base scale; 14–22px card padding; generous whitespace around data tables",
      radius: "10–16px (cards 14px, controls 10px, pills 99px)",
      style: "Dark glassmorphism: translucent panels over layered radial gradients, subtle borders, soft shadows — restrained, premium, zero clutter",
    },
    pages,
    components: [
      { name: "StatCard", role: "Headline metric on the dashboard", states: ["default", "positive tone", "negative tone"] },
      { name: "DataTable", role: "Primary list view with column-per-field rendering", states: ["loading", "empty", "populated"] },
      { name: "FormModal", role: "Schema-generated create/edit form", states: ["open", "submitting", "validation error"] },
      { name: "FilterBar", role: "Search + enum filters + new-record action", states: ["idle", "filtering"] },
      { name: "Badge", role: "Enum/status chips with semantic tones", states: ["neutral", "positive", "negative"] },
      { name: "Toast", role: "Non-blocking success/error feedback", states: ["success", "error"] },
      { name: "EmptyState", role: "Guides first-run users", states: ["no data", "no search matches"] },
    ],
    accessibility: [
      "Visible :focus-visible outlines on every interactive element",
      "aria-label on search inputs and filter selects",
      "Modal dialogs: role=dialog, aria-modal, Esc to close, initial focus moved inside",
      "Color contrast ≥ 4.5:1 for body text on dark panels",
      "Semantic table markup (thead/tbody) for screen readers",
      "Status communicated by badge text + tone, never color alone",
    ],
    responsiveness: "Desktop: fixed sidebar + dense tables. ≤880px: sidebar collapses to a horizontal scrollable nav, tables scroll horizontally, cards reflow to a single column. Touch targets ≥ 36px.",
    audience,
  };
}

export const designerHandler: NodeHandler = async (ctx): Promise<NodeResult> => {
  const plan = requirePlan(ctx);
  const audience = ctx.project.audience?.trim() || plan.targetUsers.join(", ");
  ctx.emit("agent_thinking", "Designer drafting the UX", `Audience: ${audience}. Pages for ${plan.entities.length} entities + dashboard…`);

  const res = await llmOrFallback(ctx, {
    system: DESIGNER_SYSTEM,
    user: `Plan: ${JSON.stringify(plan).slice(0, 3500)}\n\nTarget audience: ${audience}`,
    schema: DesignSchema,
    fallback: () => deterministicDesign(plan, plan.targetUsers),
    fallbackNote: "Design system derived from the platform's dark-glassmorphism component library.",
  });

  const design: DesignPayload = { ...(res.payload as Design), audience: plan.targetUsers };
  ctx.emit("agent_message", "UI specification ready", `${design.pages.length} pages, ${design.components.length} components, ${design.accessibility.length} accessibility measures.`);

  return {
    payload: design,
    summary: `Design spec complete: ${design.pages.length} pages, ${design.components.length} components, design tokens + ${design.accessibility.length} a11y requirements.`,
    mode: res.mode,
  };
};
