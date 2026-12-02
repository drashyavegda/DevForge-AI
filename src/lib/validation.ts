// ─────────────────────────────────────────────────────────────
// Input validation for all API endpoints (zod).
// ─────────────────────────────────────────────────────────────
import { z } from "zod";

export const CreateProjectSchema = z.object({
  idea: z.string().min(10, "Describe your idea in at least 10 characters").max(6000, "Idea too long (max 6000 chars)"),
  name: z.string().max(80).optional(),
  description: z.string().max(2000).optional(),
  audience: z.string().max(500).optional(),
  stack: z.string().max(300).optional(),
  projectType: z.string().max(80).optional(),
  requirements: z.string().max(4000).optional(),
  requireApproval: z.boolean().optional(),
  autoStart: z.boolean().optional(),
});
export type CreateProjectInput = z.infer<typeof CreateProjectSchema>;

export const PublishSchema = z.object({
  repoName: z.string().min(1).max(100).regex(/^[A-Za-z0-9._-]+$/, "Repo name may contain letters, numbers, dots, dashes, underscores"),
  isPrivate: z.boolean().optional(),
});

export const ControlSchema = z.object({
  action: z.enum(["pause", "resume", "cancel", "approve", "request_changes"]),
  feedback: z.string().max(2000).optional(),
});

export function jsonError(message: string, status = 400, extra?: Record<string, unknown>): Response {
  return Response.json({ error: message, ...(extra ?? {}) }, { status });
}

export function formatZodError(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
}
