import type { Status } from "../budget/policy.ts";
import type { workerStats } from "./worker.ts";

export type Counts = {
  people: number; records: number; queued: number; held: number;
  running: number; completed: number; failed: number;
};

// Only a rounded summary goes to the owner-only monitor. No individual jobs or raw balances.
function creditSummary(c: Status["credits"]) {
  if (!c) return;
  const amounts = [c.balance, c.initial, c.genealogy, c.projects, c.reserve, c.margin,
    c.charged, c.pending, c.available, c.perJob];
  if (!amounts.every(n => typeof n === "number" && Number.isFinite(n) && n >= 0)) return;
  const round = (n: number) => Number(n.toFixed(2));
  return {
    enabled: c.enabled === true, fallback: c.fallback === true,
    balance: round(c.balance!), available: round(c.available), initial: round(c.initial),
    genealogy: round(c.genealogy), projects: round(c.projects), reserve: round(c.reserve),
    margin: round(c.margin), charged: round(c.charged), pending: round(c.pending), perJob: round(c.perJob),
  };
}

// Construct a new object field by field. Never serialize the ledger, a job, a
// database row, diagnostics, or any strings from family records.
export function snapshot(status: Status | null, counts: Counts, paused: boolean, active: boolean, now: number,
  worker?: ReturnType<typeof workerStats>) {
  function window(w: Status["windows"]["fiveHour"]) {
    return { used: w.used, reset: w.reset, charged: w.charged, available: w.available, recovery: w.recovery };
  }
  const valid = status && now >= status.checked && now - status.checked < 60000 &&
    status.windows.fiveHour.reset > now && status.windows.weekly.reset > now;
  return {
    version: 1 as const, synced: now,
    credits: valid ? creditSummary(status.credits) : undefined,
    state: paused ? "Paused" : active ? "Occupied" : !valid ? "No reading" : status.reason || worker?.waiting ? "On hold" : "Ready",
    worker: worker && {
      state: worker.state, last:worker.last, next:worker.next,
      daily:Object.fromEntries(Object.entries(worker.daily).filter(([d,v])=>/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isSafeInteger(v))),
      searches:worker.searches, completed:worker.completed, failed:worker.failed,
      pending:worker.pending, drafts:worker.drafts, tokens:worker.tokens,
      micros:worker.micros, limit:worker.limit, reservation:worker.reservation, waiting:worker.waiting,
    },
    windows: valid ? { fiveHour: window(status.windows.fiveHour), weekly: window(status.windows.weekly) } : null,
    counts: {
      people: counts.people, records: counts.records, queued: counts.queued, held: counts.held,
      running: counts.running, completed: counts.completed, failed: counts.failed,
    },
  };
}

export type Snapshot = ReturnType<typeof snapshot>;
export function isStale(data: Snapshot, now: number) {
  return now < data.synced - 60000 || now - data.synced > 5 * 60000 ||
    !!(data.windows && Math.min(data.windows.fiveHour.reset, data.windows.weekly.reset) <= now);
}
