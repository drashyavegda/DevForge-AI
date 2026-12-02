// ── Analyzer tests: deterministic plan building ──
import { describe, it, expect } from "vitest";
import { heuristicPlan, analyzeIdea } from "../src/lib/analyzer";

describe("heuristic plan builder", () => {
  it("detects the finance domain from a personal-finance idea", () => {
    const plan = heuristicPlan("Build a modern personal finance management application to track income, expenses and budgets");
    expect(plan.domain).toBe("finance");
    expect(plan.entities.map((e) => e.plural)).toContain("transactions");
    expect(plan.entities.map((e) => e.plural)).toContain("budgets");
    const tx = plan.entities.find((e) => e.plural === "transactions")!;
    const amount = tx.fields.find((f) => f.name === "amount")!;
    expect(amount.type).toBe("number");
    const type = tx.fields.find((f) => f.name === "type")!;
    expect(type.enumValues).toEqual(expect.arrayContaining(["income", "expense"]));
  });

  it("detects tasks, inventory, notes, contacts, health, recipes, bookmarks domains", () => {
    expect(heuristicPlan("a kanban todo task board with priorities").domain).toBe("tasks");
    expect(heuristicPlan("track my warehouse stock and inventory levels").domain).toBe("inventory");
    expect(heuristicPlan("a notes journal app with tags").domain).toBe("notes");
    expect(heuristicPlan("manage my customers and sales leads crm").domain).toBe("contacts");
    expect(heuristicPlan("log my workouts and gym sessions").domain).toBe("health");
    expect(heuristicPlan("save my favorite recipes and meal ideas").domain).toBe("recipes");
    expect(heuristicPlan("a bookmark manager for reading lists").domain).toBe("bookmarks");
  });

  it("falls back to a generic CRUD plan for unknown ideas", () => {
    const plan = heuristicPlan("something completely novel about quantum widget telemetry");
    expect(plan.domain).toBe("generic");
    expect(plan.entities.length).toBe(1);
    expect(plan.features.length).toBeGreaterThanOrEqual(3);
  });

  it("produces schema-valid plans (2+ entities fields, enums have values)", () => {
    for (const idea of [
      "personal finance tracker with budgets",
      "todo list app",
      "inventory stock manager",
      "quantum widget telemetry platform",
    ]) {
      const plan = heuristicPlan(idea);
      for (const e of plan.entities) {
        expect(e.fields.length).toBeGreaterThanOrEqual(2);
        for (const f of e.fields) {
          if (f.type === "enum") expect((f.enumValues ?? []).length).toBeGreaterThanOrEqual(2);
        }
      }
      expect(plan.tagline.length).toBeLessThanOrEqual(140);
    }
  });

  it("analyzeIdea runs the deterministic engine when no LLM key is configured", async () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    const res = await analyzeIdea("Build a personal finance management application with budgets");
    expect(res.mode).toBe("deterministic");
    expect(res.plan.domain).toBe("finance");
    expect(res.rationale.join(" ")).toMatch(/No LLM API key|analyzer matched/i);
  });
});
