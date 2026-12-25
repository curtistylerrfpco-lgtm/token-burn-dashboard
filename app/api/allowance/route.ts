import { readLimits } from "../../../lib/budget/codex";
import type { Snapshot } from "../../../lib/budget/policy";
import { transact } from "../../../lib/budget/store";
import { readMonitor, readSchedule } from "../../../lib/monitor/read";
import { allowed, headers, hidden, unavailable } from "../../../lib/local-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let cached: Snapshot | undefined;
let pending: Promise<Snapshot> | undefined;

export async function GET(request: Request) {
  if (!allowed(request)) return hidden();
  try {
    const schedule = readSchedule();
    const now = Date.now();
    if (!cached || now - cached.checked >= 10_000 || cached.checked > now ||
        Object.values(cached.windows).some(w => w.reset <= now)) {
      pending ??= readLimits().finally(() => { pending = undefined; });
      cached = await pending.catch(() => undefined);
    }
    // Gemini figures come from SQLite even when Codex cannot supply fresh limits.
    const {status, monitor} = readMonitor(cached ?? null, await schedule);
    return Response.json({ ...status, monitor, daily: monitor.worker?.daily }, { headers });
  } catch {
    cached = undefined;
    return unavailable();
  }
}

export async function POST(request: Request) {
  if (!allowed(request)) return hidden();
  const action = new URL(request.url).searchParams.get("action");
  if (action !== "pause" && action !== "resume") return new Response(null, { status: 400, headers });
  try {
    transact(ledger => { ledger.paused = action === "pause"; });
    return new Response(null, { status: 204, headers });
  } catch {
    return unavailable();
  }
}
