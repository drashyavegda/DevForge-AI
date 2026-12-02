// ── Client-side helpers: API calls + formatting ──

export async function apiGet<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error((body as { error?: string })?.error ?? `Request failed (${res.status})`);
  return body as T;
}

export async function apiPost<T>(url: string, payload?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload),
    cache: "no-store",
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error((body as { error?: string })?.error ?? `Request failed (${res.status})`);
  return body as T;
}

export async function apiDelete<T>(url: string): Promise<T> {
  const res = await fetch(url, { method: "DELETE", cache: "no-store" });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error((body as { error?: string })?.error ?? `Request failed (${res.status})`);
  return body as T;
}

export function timeAgo(iso?: string): string {
  if (!iso) return "—";
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function fmtDuration(ms?: number): string {
  if (ms === undefined || ms === null) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m}m ${rem}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function fmtBytes(bytes?: number): string {
  if (!bytes && bytes !== 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function fmtClock(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export const DEMO_IDEAS = [
  {
    label: "💰 Personal finance",
    idea: "Build a modern personal finance management application. I want to track income and expenses by category, set monthly budgets per category, and see a dashboard with my balance, total income, total expenses and spending breakdown by category. It should be fast, mobile-friendly and private — my data stays on my machine.",
  },
  {
    label: "✅ Task board",
    idea: "Build a lightweight task management web app — a personal kanban board where I can create tasks with priority and due dates, move them between todo, in progress and done, filter by priority, and see how many tasks are overdue on a dashboard.",
  },
  {
    label: "📦 Inventory tracker",
    idea: "Build an inventory management app for a small shop. Track items with SKU, quantity and unit price, alert me when stock runs low, and show total stock value and units per supplier on a dashboard.",
  },
  {
    label: "📝 Notes vault",
    idea: "Build a notes app where I can write notes with tags, pin important ones, search across titles and content quickly, and see recent + pinned notes on a dashboard.",
  },
  {
    label: "🤝 Mini CRM",
    idea: "Build a simple CRM to manage my contacts: name, email, company and a pipeline stage (lead, prospect, customer). I want a dashboard showing how many contacts are in each stage and quick search by name or company.",
  },
  {
    label: "🏋️ Fitness log",
    idea: "Build a fitness tracker to log workouts with duration, intensity and calories, track habits with weekly targets and streaks, and show a weekly summary dashboard.",
  },
];
