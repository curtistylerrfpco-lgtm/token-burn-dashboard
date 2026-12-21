import { readLimits } from "../../../lib/budget/codex";
import { evaluate, type Snapshot } from "../../../lib/budget/policy";
import { transact } from "../../../lib/budget/store";
import { family } from "../../../lib/genealogy/database";
import { workerDays } from "../../../lib/monitor/worker";
import { allowed, headers, hidden, unavailable } from "../../../lib/local-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let cached: Snapshot | undefined;
let pending: Promise<Snapshot> | undefined;

export async function GET(request: Request) {
  if (!allowed(request)) return hidden();
  try {
    const now = Date.now();
    if (!cached || now - cached.checked >= 10_000 || cached.checked > now ||
        Object.values(cached.windows).some(w => w.reset <= now)) {
      pending ??= readLimits().finally(() => { pending = undefined; });
      cached = await pending;
    }
    const snapshot = cached;
    const status = family((db,ledger) => ({...evaluate(snapshot, ledger, Date.now()),daily:workerDays(db,Date.now())}));
    return Response.json(status, { headers });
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
