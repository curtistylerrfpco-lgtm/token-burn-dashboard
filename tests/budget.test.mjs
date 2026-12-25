import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { admit, emptyLedger, evaluate, parseLimits, settle } from "../lib/budget/policy.ts";
import { databaseFolder, transact } from "../lib/budget/store.ts";

test("configured private storage requires both databases and fails closed if the drive is missing",t=>{
  const profile=mkdtempSync(join(tmpdir(),"storage-test-"));
  t.after(()=>rmSync(profile,{recursive:true,force:true}));
  assert.equal(databaseFolder(profile),profile);
  const pointer=join(profile,"storage-root.txt");
  writeFileSync(pointer,"relative");
  assert.throws(()=>databaseFolder(profile));
  const root=join(profile,"Family Records");
  writeFileSync(pointer,"\uFEFF"+root+"\r\n");
  assert.throws(()=>databaseFolder(profile));
  const folder=join(root,"Dashboard");
  mkdirSync(folder,{recursive:true});
  transact(()=>{},folder);
  assert.throws(()=>databaseFolder(profile));
  transact((_,db)=>db.exec("CREATE TABLE family.example (id INTEGER)"),folder,true);
  assert.equal(databaseFolder(profile),folder);
  rmSync(join(folder,"budget.sqlite"));
  assert.throws(()=>databaseFolder(profile));
});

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

test("delayed review bounds old estimates by account use, preserving a rounding point", () => {
  const ledger = emptyLedger();
  const start = sample(14, 2);
  const estimate = { fiveHour: 15, weekly: 3 };
  for (const [i, percent] of [16,19,23].entries()) {
    assert.equal(admit(start, ledger, now, estimate, "q"), "");
    start.windows.fiveHour.used = percent;
    start.windows.weekly.used = i === 2 ? 4 : 3;
    settle(ledger, "q", start);
  }
  const at = now + 5 * minute;
  assert.equal(evaluate(start, ledger, now).reviewAt, at);
  assert.equal(evaluate({ ...start, checked: at - 1 }, ledger, at).windows.fiveHour.charged, 45);
  const fresh = { ...sample(26,4), checked: at };
  const s = evaluate(fresh, ledger, at);
  assert.equal(s.windows.fiveHour.charged, 27);
  assert.equal(s.windows.weekly.charged, 5);
  assert.equal(s.windows.fiveHour.available, 33);
  assert.equal(s.windows.weekly.available, 55);
  assert.equal(s.reviewAt, undefined);
  assert.equal(admit(fresh,ledger,at,estimate,"next"), "");
  settle(ledger,"next",fresh);
  assert.equal(ledger.balances.fiveHour.charged, 42);
  // A completely flat meter cannot repeatedly release the same reservation.
  const later = at + 6 * minute;
  assert.equal(evaluate({...fresh,checked:later},ledger,later).windows.fiveHour.charged,42);
  const changed = evaluate({...sample(28,4),checked:later},ledger,later);
  assert.equal(changed.windows.fiveHour.charged,29);
  assert.equal(changed.windows.weekly.charged,8);
});

test("only fresh, consistent, idle readings can release estimates in the current window", () => {
  const l = emptyLedger();
  assert.equal(admit(sample(5,1),l,now,{fiveHour:15,weekly:3},"q"),"");
  settle(l,"q",sample(8,2));
  const at = now + 6 * minute;
  const s = {...sample(8,2),checked:at};
  for (const [reading,patch] of [
    [s,{paused:true}], [s,{active:{id:"busy"}}], [{...s,restricted:true},{}],
    [{...s,checked:at-60001},{}], [{...s,checked:at+1},{}],
    [{...sample(9,3,101),checked:at},{}]
  ]) {
    const copy = {...structuredClone(l), ...patch};
    assert.ok(evaluate(reading,copy,at).reason);
    assert.deepEqual(copy.balances,l.balances);
  }
  assert.equal(evaluate({...sample(7,2),checked:at},l,at).windows.fiveHour.charged,15);
  assert.equal(evaluate(s,l,at).windows.fiveHour.charged,9);
  assert.equal(evaluate({...sample(72,2),checked:at},l,at).windows.fiveHour.available,3);
  assert.equal(evaluate({...sample(72,2),checked:at},l,at).windows.fiveHour.charged,9);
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
