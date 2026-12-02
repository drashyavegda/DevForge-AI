// ─────────────────────────────────────────────────────────────
// Agent registry: maps workflow nodes to specialized handlers.
// ─────────────────────────────────────────────────────────────
import type { WorkflowNodeId } from "../types";
import type { NodeHandler } from "./shared";
import { intakeHandler, reviewHandler } from "./ceo";
import { planningHandler } from "./pm";
import { researchHandler } from "./research";
import { architectHandler } from "./architect";
import { designerHandler } from "./designer";
import { developHandler, fixHandler } from "./developer";
import { qaHandler } from "./qa";
import { securityHandler } from "./security";
import { devopsHandler, deliverHandler } from "./devops";

const REGISTRY: Record<WorkflowNodeId, NodeHandler> = {
  intake: intakeHandler,
  planning: planningHandler,
  research: researchHandler,
  architecture: architectHandler,
  design: designerHandler,
  develop: developHandler,
  qa: qaHandler,
  fix: fixHandler,
  security: securityHandler,
  devops: devopsHandler,
  review: reviewHandler,
  deliver: deliverHandler,
};

export function getAgentHandler(nodeId: WorkflowNodeId): NodeHandler {
  const handler = REGISTRY[nodeId];
  if (!handler) throw new Error(`No agent registered for node "${nodeId}"`);
  return handler;
}
