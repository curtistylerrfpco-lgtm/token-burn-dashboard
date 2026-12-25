export const policy = {
  genealogy: 65, projects: 15, reserve: 20, margin: 5, recoveryMinutes: 30,
  maxAgeMs: 60_000, reviewDelayMs: 5 * 60_000, roundingPoints: 1,
} as const;

export const keys = ["fiveHour", "weekly"] as const;
export type Key = typeof keys[number];
export type Pair<T> = Record<Key, T>;
export type Reading = { used: number; reset: number };
// Credits use integer millionths internally. They have no fixed conversion to window points.
export const units = 1_000_000;
const reservation = 20 * units;
export type Snapshot = { checked: number; windows: Pair<Reading>; restricted: boolean;
  creditUnits?: number; planExhausted?: boolean };
export type Balance = {
  reset: number; charged: number; floor: number;
  // Optional so existing SQLite ledgers can be reconciled in place.
  baseline?: number; peak?: number;
};
export type Claim = { id: string; before: Snapshot; estimate: Pair<number>; reserved?: number };
type Pool = { enabled: boolean; initial: number; charged: number; started: number };
export type Ledger = { paused: boolean; active: Claim | null; geminiClaim?: string; balances: Partial<Pair<Balance>>; settled: number; pool?: Pool };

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
    credits?: { hasCredits: boolean; unlimited: boolean; balance: string };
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
  const credits = limits.credits;
  const result: Snapshot = { checked, windows, restricted: Boolean(limits.spendControlReached || limits.rateLimitReachedType) };
  if (credits && credits.unlimited === false && typeof credits.balance === "string" &&
      /^\d{1,7}(?:\.\d{1,16})?$/.test(credits.balance)) {
    const [whole, fraction = ""] = credits.balance.split(".");
    const amount = Number(whole) * units + Number(fraction.padEnd(6, "0").slice(0, 6));
    if (credits.hasCredits === (amount > 0)) result.creditUnits = amount;
  }
  if (limits.rateLimitReachedType === "rate_limit_reached" && limits.spendControlReached === false &&
      keys.some(k => windows[k].used === 100) && result.creditUnits !== undefined) result.planExhausted = true;
  return result;
}

export function enableCredits(snapshot: Snapshot, ledger: Ledger, now: number) {
  if (!snapshot.creditUnits) throw Error("No verified purchased balance");
  const pool = { initial: snapshot.creditUnits, started: snapshot.checked, charged: 0, ...ledger.pool, enabled: true };
  const check = evaluate(snapshot, { ...structuredClone(ledger), pool }, now);
  if (check.reason && !isBudgetHold(check.reason)) throw Error(check.reason);
  ledger.pool = pool;
}

export function isBudgetHold(reason: string) {
  return ["Five-hour budget exhausted", "Weekly budget exhausted", "Purchased credit budget exhausted"].includes(reason);
}

function creditStatus(snapshot: Snapshot, ledger: Ledger) {
  const pool = ledger.pool;
  if (!pool) return;
  const share = (pct: number) => Math.floor(pool.initial * pct / 100);
  const cap = share(policy.genealogy - policy.margin);
  const pending = ledger.active?.reserved ?? 0;
  const balance = snapshot.creditUnits;
  const room = Math.max(0, Math.min(cap - pool.charged, (balance ?? 0) - (pool.initial - cap)) - pending);
  return {
    enabled: pool.enabled, fallback: pool.enabled && !!snapshot.planExhausted,
    balance: balance === undefined ? null : balance / units, initial: pool.initial / units,
    genealogy: share(policy.genealogy) / units, projects: share(policy.projects) / units,
    reserve: share(policy.reserve) / units, margin: share(policy.margin) / units,
    charged: pool.charged / units, pending: pending / units,
    available: pool.enabled ? room / units : 0, perJob: reservation / units,
  };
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
  const credits = creditStatus(snapshot, ledger);
  const conflict = keys.some(k => {
    const prior = ledger.balances[k];
    return prior && prior.reset !== snapshot.windows[k].reset && prior.reset > snapshot.checked;
  });
  let reason = "";
  if (ledger.paused) reason = "Manually paused";
  else if (ledger.active || ledger.geminiClaim) reason = "One job is running or awaiting reconciliation";
  else if (snapshot.restricted && !credits?.fallback) reason = "Codex reports an account restriction";
  else if (snapshot.checked > now || now - snapshot.checked > policy.maxAgeMs ||
           snapshot.checked < Math.max(ledger.settled, ledger.pool?.started ?? 0) || keys.some(k => snapshot.windows[k].reset <= now))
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
  if (!reason && credits?.fallback && !(credits.available >= credits.perJob)) reason = "Purchased credit budget exhausted";
  if (!reason && !windows.fiveHour.available && !(credits?.fallback && windows.fiveHour.used === 100)) reason = "Five-hour budget exhausted";
  if (!reason && !windows.weekly.available && !(credits?.fallback && windows.weekly.used === 100)) reason = "Weekly budget exhausted";
  const reviewAt = ledger.settled + policy.reviewDelayMs;
  return { windows, credits, reason, checked: snapshot.checked, paused: ledger.paused, active: !!(ledger.active || ledger.geminiClaim),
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
  const status = evaluate(snapshot, ledger, now);
  const reason = blockedBy(status, estimate);
  if (reason) return reason;
  if (status.credits?.fallback && !id.startsWith("queue:")) return "Purchased credits are limited to queued genealogy work";
  ledger.active = { id, before: snapshot, estimate };
  if (status.credits?.fallback) ledger.active.reserved = reservation;
  return "";
}

export function blockedBy({ reason, windows, credits }: Status, estimate: Pair<number>) {
  if (reason) return reason;
  if (credits?.fallback && (estimate.fiveHour > 15 || estimate.weekly > 3)) return "Too large for a purchased credit reservation";
  if (estimate.fiveHour > windows.fiveHour.available && !(credits?.fallback && windows.fiveHour.used === 100)) return "Job exceeds the five-hour budget";
  if (estimate.weekly > windows.weekly.available && !(credits?.fallback && windows.weekly.used === 100)) return "Job exceeds the weekly budget";
  return "";
}

// Hold the larger of estimated and observed spend until a later review.
export function settle(ledger: Ledger, id: string, after: Snapshot) {
  const job = ledger.active;
  if (!job || job.id !== id || after.checked < job.before.checked) throw Error("No matching job");
  if (job.reserved && (!ledger.pool || job.before.creditUnits === undefined || after.creditUnits === undefined))
    throw Error("A verified closing credit balance is required");
  const charges = { fiveHour: 0, weekly: 0 };
  ledger.balances = pair(key => {
    const start = job.before.windows[key];
    const end = after.windows[key];
    const old = ledger.balances[key];
    const crossed = start.reset !== end.reset;
    if (crossed && start.reset > after.checked) throw Error("Unexpected reset change");
    const prior = old?.reset === end.reset ? old : undefined;
    const base = crossed ? 0 : start.used;
    const cost = Math.max(job.reserved ? 0 : job.estimate[key], end.used - base);
    charges[key] = cost;
    return {
      reset: end.reset,
      charged: (prior?.charged ?? 0) + cost,
      floor: Math.max(prior?.floor ?? 0, base) + cost,
      baseline: prior?.baseline ?? base,
      peak: Math.max(prior?.peak ?? 0, base, end.used),
    };
  });
  if (ledger.pool && job.before.creditUnits !== undefined && after.creditUnits !== undefined) {
    // Include any unexpected spill from an included job. Never refund a flat or delayed reading.
    ledger.pool.charged += Math.max(job.reserved ?? 0, job.before.creditUnits - after.creditUnits);
  }
  ledger.settled = after.checked;
  ledger.active = null;
  return charges;
}
