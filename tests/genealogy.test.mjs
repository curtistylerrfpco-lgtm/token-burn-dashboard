import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { change, family, workspace } from "../lib/genealogy/database.ts";
import { takeNext, recordResult, finishTask } from "../lib/genealogy/queue.ts";
import { transact } from "../lib/budget/store.ts";
import { admit } from "../lib/budget/policy.ts";

const now = 1800000000000;
const reading = (hour = 5, week = 10) => ({
  checked: now, restricted: false, windows: {
    fiveHour: { used: hour, reset: now + 3600000 }, weekly: { used: week, reset: now + 90000000 }
  }
});

function setup(t) {
  const folder = mkdtempSync(join(tmpdir(), "family-test-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const save = input => family(db => change(db, input), folder);
  const load = () => family(workspace, folder);
  const take = (s = reading()) => takeNext(s, now, folder);
  const task = (question, overrides = {}) => save({ action: "task", person: 1, priority: "Normal",
    fiveHour: 1, weekly: 0.1, question, ...overrides });
  save({ action: "person", name: "Test One" });
  return { folder, load, save, task, take };
}

test("people, sourced events, links, updates and notes survive reopen", t => {
  const { save, load } = setup(t);
  save({ action: "person", name: "Test Two" });
  const fact = { action: "evidence", kind: "Parent of", person: 1, relative: 2,
    confidence: "Possible", citation: "Fictional register, p. 1" };
  assert.throws(() => save({ ...fact, relative: 1 }));
  assert.throws(() => save({ ...fact, relative: 3 }));
  assert.throws(() => save({ ...fact, confidence: "Certain" }));
  assert.throws(() => save({ ...fact, citation: " " }));
  save(fact);
  save({ ...fact, id: 1, confidence: "Disputed" });
  save({ ...fact, kind: "Birth", date: "c. 1900" });
  save({ action: "note", person: 1, summary: "No match" });
  assert.equal(load().evidence[0].relative, null);
  assert.equal(load().evidence[1].confidence, "Disputed");
  assert.equal(load().journal[0].summary, "No match");
});

test("normalizes duplicate questions per person and validates estimates", t => {
  const { save, task, load } = setup(t);
  task("When was the birth?");
  assert.throws(() => task(" WHEN   was the BIRTH "), /already exists/);
  save({ action: "person", name: "Test Two" });
  task("When was the birth?", { person: 2 });
  for (const weekly of [0, 76, NaN, "2"]) assert.throws(() => task("bad", { weekly }));
  assert.equal(load().tasks.length, 2);
});

test("picks the highest priority fitting both windows, then oldest, excluding held and cancelled", t => {
  const { task, save, take } = setup(t);
  task("Big", { priority: "High", weekly: 5 });
  task("Hold", { priority: "High" });
  task("Cancel", { priority: "High" });
  task("Older low", { priority: "Low" });
  task("First normal");
  task("Second normal");
  save({ action: "state", id: 2, state: "held" });
  save({ action: "state", id: 3, state: "cancelled" });
  const picked = take(reading(5,74));
  assert.equal(picked.payload.question, "First normal");
  assert.throws(() => save({ action: "state", id: 5, state: "cancelled" }));
  assert.throws(() => task("Edited", { id: 5 }));
});

test("manual pause, stale readings and generic budget claims prevent dispatch", t => {
  const { folder, task, take, load } = setup(t);
  task("Pending");
  transact(l => { l.paused = true; }, folder);
  assert.match(take().reason, /paused/);
  transact(l => { l.paused = false; }, folder);
  assert.match(take({ ...reading(), checked: now - 61000 }).reason, /fresh/);
  assert.ok(take(reading(75)).reason);
  assert.ok(take(reading(5,75)).reason);
  transact(l => admit(reading(),l,now,{ fiveHour:1, weekly:1 },"other"), folder);
  assert.ok(take().reason);
  assert.equal(load().tasks[0].state, "queued");
});

test("worker gets scoped context, claim and settlement are atomic, pending result is recoverable", t => {
  const { folder, save, task, take, load } = setup(t);
  save({ action: "person", name: "Unrelated" });
  save({ action: "note", person: 2, summary: "Private note" });
  task("Pending");
  task("Another");
  const { id, payload } = take();
  assert.doesNotMatch(JSON.stringify(payload), /Unrelated|Private note/);
  assert.equal(transact(l => l.active.id,folder),id);
  assert.ok(take().reason);
  assert.doesNotMatch(JSON.stringify(transact(l => l,folder)),/Pending|Test One/);
  recordResult(id,true,"Possible lead",folder);
  assert.throws(() => finishTask(id,{...reading(),checked:now - 1000},folder));
  assert.equal(load().tasks[0].state,"running");
  assert.equal(load().journal[0].fiveHour,null);
  finishTask(id,reading(8,10),folder);
  assert.equal(load().tasks[0].state,"completed");
  assert.equal(load().journal[0].summary,"Possible lead");
  assert.equal(load().journal[0].fiveHour,3);
  assert.equal(load().journal[0].weekly,0.1);
  assert.equal(load().evidence.length,0);
  assert.equal(transact(l => l.balances.fiveHour.charged,folder),3);
  assert.throws(() => finishTask(id,reading(),folder));
  assert.equal(take().payload.question,"Another");
});

test("a crash records a failed attempt, requires explicit retry and retains the original question", t => {
  const { folder, task, take, save, load } = setup(t);
  task("Old question");
  finishTask(take().id,reading(),folder);
  assert.equal(load().tasks[0].state,"failed");
  assert.equal(take().empty,true);
  save({action:"state",id:1,state:"queued"});
  task("New question",{ id:1 });
  const { id } = take();
  recordResult(id,false,"Failed worker",folder);
  finishTask(id,reading(),folder);
  assert.equal(load().journal[1].question,"Old question");
  assert.equal(load().journal[0].question,"New question");
  assert.equal(load().tasks[0].state,"failed");
});

test("a near-reset job must still fit the other window and a rollover records the same cost as the ledger", t => {
  const { folder, task, take, load } = setup(t);
  task("Use recovered points", { fiveHour: 65 });
  assert.ok(take().reason);
  const near = reading();
  near.windows.fiveHour.reset = now + 60000;
  const tight = structuredClone(near);
  tight.windows.weekly.used = 75;
  assert.ok(take(tight).reason);
  const { id } = take(near);
  recordResult(id, true, "Finished", folder);
  const after = reading(1,12);
  after.checked += 61000;
  finishTask(id,after,folder);
  const [entry] = load().journal;
  const balances = transact(l => l.balances,folder);
  assert.equal(entry.fiveHour,65);
  assert.equal(entry.fiveHour,balances.fiveHour.charged);
  assert.equal(entry.weekly,balances.weekly.charged);
});
