import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { admit, emptyLedger, evaluate, parseLimits, settle } from "../lib/budget/policy.ts";
import { transact } from "../lib/budget/store.ts";

const now = 1800000000000;
const minute = 60_000;
const window = (used, minutes) => ({ used, reset: now + minutes * minute });
const sample = (hour = 0, week = 0, mins = 100, days = 4000) => ({
  checked: now, restricted: false, windows: { fiveHour: window(hour, mins), weekly: window(week, days) }
});
const cost = { fiveHour: 2, weekly: 0.25 };
const ready = (s, l = emptyLedger(), t = now) => admit(s, l, t, cost, "abc");

test("only usable, complete Plus readings are accepted", () => {
  const limits = {
    limitId: "codex", planType: "plus",
    primary: { usedPercent: 4, windowDurationMins: 300, resetsAt: now / 1000 + 6000 },
    secondary: { usedPercent: 2, windowDurationMins: 10080, resetsAt: now / 1000 + 240000 }
  };
  assert.deepEqual(parseLimits(limits, now), sample(4, 2));
  for (const patch of [{ primary: null }, { secondary: undefined }, { planType: "pro" },
    { limitId: "other" }, ...[{ usedPercent: -1 }, { usedPercent: 101 }, { resetsAt: now / 1000 },
      { usedPercent: NaN }, { windowDurationMins: 60 }, { resetsAt: null }].map(fields => ({
        primary: { ...limits.primary, ...fields }
      }))]) assert.throws(() => parseLimits({ ...limits, ...patch }, now));
  assert.ok(ready(parseLimits({ ...limits, spendControlReached: true }, now)));
});

test("stale, expired, future and manually paused readings block work", () => {
  assert.ok(ready(sample(), emptyLedger(), now + 60001));
  assert.ok(ready(sample(), emptyLedger(), now - 1));
  assert.ok(ready(sample(0, 0, 0)));
  assert.ok(ready(sample(), { ...emptyLedger(), paused: true }));
  for (const value of [0, -1, Infinity, NaN, 76])
    assert.throws(() => admit(sample(), emptyLedger(), now, { ...cost, weekly: value }, "x"));
});

test("project share and buffer protected, even if other projects overspend", () => {
  const ledger = emptyLedger();
  const room = (used) => evaluate(sample(used), ledger, now).windows.fiveHour.available;
  assert.equal(room(0), 60);
  assert.equal(room(10), 60);
  assert.equal(room(15), 60);
  assert.equal(room(25), 50);
  assert.equal(room(80), 0);
  assert.equal(ready(sample(73)), "");
  assert.ok(ready(sample(74)));
  assert.ok(ready(sample(0, 75)));
});

test("recovery opens only in the last 30 minutes of that window", () => {
  const ledger = emptyLedger();
  ready(sample(), ledger);
  settle(ledger, "abc", sample(60, 60));
  for (const [hour, week, allowed] of [[31,31,false], [30,31,false], [31,30,false], [30,30,true]]) {
    const s = sample(60,60,hour,week);
    const copy = structuredClone(ledger);
    for (const k of ["fiveHour","weekly"]) copy.balances[k].reset = s.windows[k].reset;
    assert.equal(ready(s,copy) === "", allowed);
  }
  assert.ok(ready(sample(0, 75, 1, 1)));
});

test("a claim blocks overlap and charges the larger of estimate and observed spend", () => {
  const ledger = emptyLedger();
  assert.equal(ready(sample(5,1), ledger), "");
  assert.ok(ready(sample(), ledger));
  assert.throws(() => settle(ledger, "other", sample()));
  settle(ledger, "abc", sample(9,1));
  assert.equal(ledger.balances.fiveHour.charged, 4);
  assert.equal(ledger.balances.weekly.charged, 0.25);
  assert.equal(ledger.balances.weekly.floor, 1.25);
  assert.equal(ready(sample(9,1), ledger), "");
  settle(ledger, "abc", sample(9,1));
  assert.equal(ledger.balances.weekly.floor, 1.5);
  assert.equal(ledger.balances.fiveHour.floor, 11);
});

test("a confirmed reset clears only that budget and rejects unexpected changes", () => {
  const ledger = emptyLedger();
  ready(sample(0,0,1), ledger);
  settle(ledger, "abc", sample(10,3,1));
  const next = sample(0,3,301);
  assert.ok(ready(next, ledger));
  next.checked = now + minute;
  const { windows } = evaluate(next,ledger,next.checked);
  assert.equal(windows.fiveHour.charged, 0);
  assert.equal(windows.weekly.charged, 3);
  assert.equal(ready(next,ledger,next.checked), "");
});

test("jobs spanning a reset keep their estimate in the new window", () => {
  const ledger = emptyLedger();
  ready(sample(60, 40, 1), ledger);
  const after = sample(1, 41, 301);
  after.checked += minute;
  settle(ledger, "abc", after);
  assert.equal(ledger.balances.fiveHour.floor, 2);
  assert.equal(ledger.balances.weekly.floor, 41);
});

test("SQLite persists a crash lock, rolls back errors and preserves manual pause", t => {
  const dir = mkdtempSync(join(tmpdir(), "budget-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = fn => transact(fn, dir);
  assert.equal(db(l => ready(sample(),l)), "");
  assert.ok(db(l => ready(sample(),l)));
  assert.throws(() => db(l => { l.active = null; throw Error("abort"); }));
  db(l => { l.paused = true; });
  db(l => settle(l,"abc",sample(3)));
  assert.ok(db(l => l.paused && !l.active && l.balances.fiveHour.charged === 3));
});
