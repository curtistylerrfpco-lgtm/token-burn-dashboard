import type { Status } from "../budget/policy.ts";

export type Counts = {
  people: number; records: number; queued: number; held: number;
  running: number; completed: number; failed: number;
};

// Construct a new object field by field. Never serialize the ledger, a job, a
// database row, diagnostics, or any strings from family records.
export function snapshot(status: Status | null, counts: Counts, paused: boolean, active: boolean, now: number) {
  function window(w: Status["windows"]["fiveHour"]) {
    return { used: w.used, reset: w.reset, charged: w.charged, available: w.available, recovery: w.recovery };
  }
  const valid = status && now >= status.checked && now - status.checked < 60000 &&
    status.windows.fiveHour.reset > now && status.windows.weekly.reset > now;
  return {
    version: 1 as const, synced: now,
    state: paused ? "Paused" : active ? "Occupied" : !valid ? "No reading" : status.reason ? "On hold" : "Ready",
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
