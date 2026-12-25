import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { admit, emptyLedger, enableCredits, evaluate, parseLimits, settle, units } from "../lib/budget/policy.ts";
import { family, change } from "../lib/genealogy/database.ts";
import { takeNext, finishTask } from "../lib/genealogy/queue.ts";
import { snapshot } from "../lib/monitor/snapshot.ts";

const now = 1800000000000;
const estimate = { fiveHour: 15, weekly: 3 };
const reading = (balance = "400.0000000000", hour = 0, week = 100, extra = {}) => parseLimits({
  limitId: "codex", planType: "plus", spendControlReached: false, rateLimitReachedType: "rate_limit_reached",
  primary: { usedPercent: hour, windowDurationMins: 300, resetsAt: now / 1000 + 6000 },
  secondary: { usedPercent: week, windowDurationMins: 10080, resetsAt: now / 1000 + 240000 },
  credits: { balance, hasCredits: Number(balance)>0, unlimited:false }, ...extra
}, now);
function setup() {
  const l = emptyLedger();
  enableCredits(reading(), l, now);
  return l;
}
const attempt = (l, s=reading(), t=now) => admit(s,l,t,estimate,"queue:test");

test("only confirmed plan exhaustion with explicit credit opt-in can cover a full window", () => {
  assert.ok(attempt(emptyLedger()));
  for (const s of [reading("0"),reading("NaN"),reading("-10"),reading("1e3"),reading(300),reading("400",0,99),
    ...[{spendControlReached:true},{spendControlReached:undefined},{rateLimitReachedType:"other"},
      {credits:undefined},{credits:{balance:"400",hasCredits:false,unlimited:false}},
      {credits:{balance:"400",hasCredits:true,unlimited:true}}].map(x=>reading("400",0,100,x))]) {
    assert.ok(attempt(setup(),s));
  }
  assert.throws(()=>enableCredits(reading(),emptyLedger(),now+61000));
  assert.ok(attempt({...setup(),paused:true}));
  assert.ok(attempt({...setup(),geminiClaim:"busy"}));
  assert.ok(attempt(setup(),reading(),now+61000));
  assert.ok(attempt(setup(),reading("400",61)));
  assert.ok(attempt(setup(),reading("400",100,73)));
  assert.equal(attempt(setup(),reading("400",100,100)),"");
  assert.ok(admit(reading(),setup(),now,estimate,"arbitrary"));
  assert.ok(admit(reading(),setup(),now,{...estimate,weekly:4},"queue:big"));
});

test("65/15/20 with five points held back, live balance floor and no replenishment", () => {
  const l = setup();
  const state = evaluate(reading(),l,now);
  const c = state.credits;
  assert.deepEqual([c.genealogy,c.projects,c.reserve,c.margin,c.available],[260,60,80,20,240]);
  const view = snapshot(state,{},false,false,now);
  assert.deepEqual(view.credits,c);
  const withPrivate = {...state,credits:{...c,balance:322.123456,accountId:"private",claims:["secret"]}};
  const summary = snapshot(withPrivate,{},false,false,now).credits;
  assert.equal(summary.balance,322.12);
  assert.doesNotMatch(JSON.stringify(summary),/private|secret|123456/);
  assert.equal(snapshot(withPrivate,{},false,false,now+60001).credits,undefined);
  assert.equal(snapshot({...state,credits:{...c,balance:null}},{},false,false,now).credits,undefined);
  assert.ok(attempt(l,reading("179.9999999")));
  assert.equal(attempt(l,reading("180")),"");
  assert.ok(attempt(l));
  assert.equal(evaluate(reading("180"),l,now).credits.pending,20);
  assert.throws(()=>settle(l,"queue:test",reading("invalid")));
  assert.ok(l.active);
  settle(l,"queue:test",reading("155"));
  assert.equal(l.pool.charged,25*units);
  assert.equal(l.balances.weekly.charged,0);
  assert.equal(l.balances.fiveHour.charged,0);
  l.pool.enabled=false;
  assert.ok(attempt(l));
  enableCredits(reading("850"),l,now);
  assert.equal(evaluate(reading("850"),l,now).credits.available,215);
  for(let i=0;i<10;i++){
    assert.equal(attempt(l),"");
    settle(l,"queue:test",reading());
  }
  assert.match(attempt(l),/credit budget exhausted/);
  const included=reading("850",0,0,{rateLimitReachedType:null});
  included.checked += 240001000;
  for (const w of Object.values(included.windows)) w.reset+=240001000;
  assert.equal(attempt(l,included,included.checked),"");
  assert.equal(l.active.reserved,undefined);
  settle(l,"queue:test",included);
  assert.equal(l.pool.charged,225*units);
  assert.equal(l.balances.weekly.charged,3);
});

test("interrupted paid queue work holds its reservation across restarts and cannot settle twice", t => {
  const dir=mkdtempSync(join(tmpdir(),"credit-test-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  family((db,l)=>{
    enableCredits(reading(),l,now);
    change(db,{action:"person",name:"Sample"});
    change(db,{action:"task",person:1,priority:"Normal",question:"Find a record",...estimate});
  },dir);
  const job=takeNext(reading(),now,dir);
  assert.ok(job.id);
  assert.throws(()=>finishTask(job.id,reading("bad"),dir));
  family((_,l)=>assert.equal(l.active.reserved,20*units),dir);
  finishTask(job.id,reading("399"),dir);
  assert.throws(()=>finishTask(job.id,reading(),dir));
  family((db,l)=>{
    assert.equal(l.pool.charged,20*units);
    assert.equal(db.prepare("SELECT charged FROM main.credit_usage").get().charged,20*units);
    assert.equal(db.prepare("SELECT state FROM family.tasks").get().state,"failed");
  },dir);
});
