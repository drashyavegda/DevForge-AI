const REPOSITORY = process.env.DEVFORGE_GITHUB_REPOSITORY || "drashyavegda/DevForge-AI";
const WORKFLOW = "devforge-worker.yml";

export function workerDispatchConfigured(): boolean {
  return !!process.env.GITHUB_ACTIONS_TOKEN;
}

/**
 * Ask GitHub Actions to process the Supabase queue. The token stays server-side.
 * Configure a fine-grained token with Actions: Read and write for this repo.
 */
export async function dispatchDevForgeWorker(): Promise<void> {
  const token = process.env.GITHUB_ACTIONS_TOKEN;
  if (!token) {
    throw new Error("Worker dispatch is not configured. Add GITHUB_ACTIONS_TOKEN to Vercel (fine-grained GitHub token with Actions: Read and write).");
  }

  const response = await fetch(
    `https://api.github.com/repos/${REPOSITORY}/actions/workflows/${WORKFLOW}/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref: "main" }),
      cache: "no-store",
    }
  );

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`Could not start GitHub Actions worker (${response.status}): ${detail}`);
  }
}
