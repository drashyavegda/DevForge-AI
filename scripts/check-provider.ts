import { z } from "zod";
import { chatJSON, getLlmConfig } from "../src/lib/llm";

async function main() {
  const cfg = getLlmConfig();
  if (!cfg) throw new Error("No AI provider configured in this runtime.");
  console.log(`Checking provider=${cfg.name} model=${cfg.model} (key never printed).`);
  const result = await chatJSON('Return a JSON object with one boolean field named ok.', 'Return {"ok":true}.', z.object({ ok: z.literal(true) }), { maxRetries: 0 });
  console.log(`Provider authentication and JSON response succeeded; model=${result.model}.`);
}
main().catch((error: unknown) => {
  console.error(`Provider check failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exitCode = 1;
});
