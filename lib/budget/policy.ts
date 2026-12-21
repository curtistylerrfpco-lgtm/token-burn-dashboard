export const policy = {
  genealogy: 65, projects: 15, reserve: 20, margin: 5, recoveryMinutes: 30,
  maxAgeMs: 60_000, reviewDelayMs: 5 * 60_000, roundingPoints: 1,
} as const;

export const keys = ["fiveHour", "weekly"] as const;
export type Key = typeof keys[number];
export type Pair<T> = Record<Key, T>;
export type Reading = { used: number; reset: number };
export type Snapshot = { checked: number; windows: Pair<Reading>; restricted: boolean };
export type Balance = {
  reset: number; charged: number; floor: number;
  // Optional so existing SQLite ledgers can be reconciled in place.
  baseline?: number; peak?: number;
};
export type Claim = { id: string; before: Snapshot; estimate: Pair<number> };
export type Ledger = { paused: boolean; active: Claim | null; geminiClaim?: string; balances: Partial<Pair<Balance>>; settled: number };

export function emptyLedger(): Ledger {
  return { paused: false, active: null, balances: {}, settled: 0 };
}

export function pair<T>(fn: (key: Key) => T): Pair<T> {
  return { fiveHour: fn("fiveHour"), weekly: fn("weekly") };
}

const durations = { fiveHour: 300, weekly: 10080 };

export function parseLimits(value: unknown, checked: number): Snapshot {
  const limits = value as {
    limitId: string; planType: string; rateLimitReachedType?: string; spendControlReached?: boolean;
    primary: { windowDurationMins: number; resetsAt: number; usedPercent: number };
    secondary: typeof limits.primary;
  };
  if (limits?.limitId !== "codex" || limits.planType !== "plus") throw Error("Expected Codex Plus limits");
  const windows = pair(key => {
    const source = key === "fiveHour" ? limits.primary : limits.secondary;
    if (source?.windowDurationMins !== durations[key] || !Number.isSafeInteger(source.resetsAt) ||
        !Number.isFinite(source.usedPercent) || source.usedPercent < 0 || source.usedPercent > 100 ||
        source.resetsAt * 1000 <= checked || source.resetsAt * 1000 > checked + (durations[key] + 1) * 60000) {
      throw Error("Missing or invalid allowance window");
    }
    return { used: source.usedPercent, reset: source.resetsAt * 1000 };
  });
  return { checked, windows, restricted: Boolean(limits.spendControlReached || limits.rateLimitReachedType) };
}

// Called inside the same SQLite transaction as admission. Once reporting has
// had time to catch up, genealogy cannot have consumed more than the account
// total, plus a point for rounding. Never refund against a flat or falling
// counter. Save the adjustment so later unrelated usage cannot undo it.
function review(snapshot: Snapshot, ledger: Ledger) {
  if (!ledger.settled) return;
  for (const key of keys) {
    const balance = ledger.balances[key];
    const { used, reset } = snapshot.windows[key];
    if (!balance || balance.reset !== reset) continue;
    balance.peak = Math.max(balance.peak ?? 0, used);
    if (snapshot.checked - ledger.settled < policy.reviewDelayMs ||
        used < balance.peak || used <= (balance.baseline ?? 0)) continue;
    const ceiling = used + policy.roundingPoints;
    balance.charged = Math.min(balance.charged, ceiling);
    balance.floor = Math.min(balance.floor, ceiling);
    balance.baseline = used;
  }
}

// Allowance is measured in percentage points of each window, never raw tokens.
export function evaluate(snapshot: Snapshot, ledger: Ledger, now: number) {
  const conflict = keys.some(k => {
    const prior = ledger.balances[k];
    return prior && prior.reset !== snapshot.windows[k].reset && prior.reset > snapshot.checked;
  });
  let reason = "";
  if (ledger.paused) reason = "Manually paused";
  else if (ledger.active || ledger.geminiClaim) reason = "One job is running or awaiting reconciliation";
  else if (snapshot.restricted) reason = "Codex reports an account restriction";
  else if (snapshot.checked > now || now - snapshot.checked > policy.maxAgeMs ||
           snapshot.checked < ledger.settled || keys.some(k => snapshot.windows[k].reset <= now))
    reason = "Waiting for fresh limits";
  else if (conflict) reason = "Reset time changed unexpectedly";
  if (!reason) review(snapshot, ledger);
  const windows = pair(key => {
    const reading = snapshot.windows[key];
    const prior = ledger.balances[key];
    const same = prior?.reset === reading.reset;
    const charged = same ? prior.charged : 0;
    const effective = Math.max(reading.used, same ? prior.floor : 0);
    const recovery = reading.reset > now && reading.reset - now <= policy.recoveryMinutes * 60_000;
    const allocation = policy.genealogy + (recovery ? policy.projects : 0);
    const available = Math.max(0, Math.min(allocation - charged, 100 - policy.reserve - effective) - policy.margin);
    return { ...reading, charged, effective, recovery, available: Math.floor(available * 100) / 100 };
  });
  if (!reason && !windows.fiveHour.available) reason = "Five-hour budget exhausted";
  if (!reason && !windows.weekly.available) reason = "Weekly budget exhausted";
  const reviewAt = ledger.settled + policy.reviewDelayMs;
  return { windows, reason, checked: snapshot.checked, paused: ledger.paused, active: !!(ledger.active || ledger.geminiClaim),
    reviewAt: ledger.settled && snapshot.checked < reviewAt ? reviewAt : undefined };
}

export type Status = ReturnType<typeof evaluate>;

export function checkEstimate(estimate: Pair<number>) {
  const max = 100 - policy.reserve - policy.margin;
  if (keys.some(k => !Number.isFinite(estimate[k]) || estimate[k] < 0.01 || estimate[k] > max))
    throw Error("Each estimate must be between 0.01 and " + max + " percentage points");
}

export function admit(snapshot: Snapshot, ledger: Ledger, now: number, estimate: Pair<number>, id: string) {
  checkEstimate(estimate);
  const reason = blockedBy(evaluate(snapshot, ledger, now), estimate);
  if (reason) return reason;
  ledger.active = { id, before: snapshot, estimate };
  return "";
}

export function blockedBy({ reason, windows }: Status, estimate: Pair<number>) {
  if (reason) return reason;
  if (estimate.fiveHour > windows.fiveHour.available) return "Job exceeds the five-hour budget";
  if (estimate.weekly > windows.weekly.available) return "Job exceeds the weekly budget";
  return "";
}

// Hold the larger of estimated and observed spend until a later review.
export function settle(ledger: Ledger, id: string, after: Snapshot) {
  const job = ledger.active;
  if (!job || job.id !== id || after.checked < job.before.checked) throw Error("No matching job");
  const charges = { fiveHour: 0, weekly: 0 };
  ledger.balances = pair(key => {
    const start = job.before.windows[key];
    const end = after.windows[key];
    const old = ledger.balances[key];
    const crossed = start.reset !== end.reset;
    if (crossed && start.reset > after.checked) throw Error("Unexpected reset change");
    const prior = old?.reset === end.reset ? old : undefined;
    const base = crossed ? 0 : start.used;
    const cost = Math.max(job.estimate[key], end.used - base);
    charges[key] = cost;
    return {
      reset: end.reset,
      charged: (prior?.charged ?? 0) + cost,
      floor: Math.max(prior?.floor ?? 0, base) + cost,
      baseline: prior?.baseline ?? base,
      peak: Math.max(prior?.peak ?? 0, base, end.used),
    };
  });
  ledger.settled = after.checked;
  ledger.active = null;
  return charges;
}
