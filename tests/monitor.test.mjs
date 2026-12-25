import test from "node:test";
import assert from "node:assert/strict";
import { snapshot, isStale } from "../lib/monitor/snapshot.ts";
import { allowed, isLocalHost } from "../lib/local-access.ts";
import { workerStats } from "../lib/monitor/worker.ts";
import { readMonitor } from "../lib/monitor/read.ts";
import { monthlyLimit, reservation } from "../lib/genealogy/gemini.ts";
import { mergeWorkerDays, normalizeRows, openClawSplit } from "../lib/burn-data.ts";
import { getWindowRows } from "../lib/date-windows.ts";
import { weeklyTotals } from "../lib/token-math.ts";
import { family, change } from "../lib/genealogy/database.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const now = Date.now();
const counts = { people: 1, records: 2, queued: 3, held: 1, running: 0, completed: 0, failed: 0 };
const w = { used: 8, charged: 1, reset: now+600000, available: 59, recovery: false };
const status = { checked: now, windows: { fiveHour: w, weekly: w }, reason: "" };

test("both dashboards retain Gemini totals without a Codex reading and never expose task details", t => {
  const folder=mkdtempSync(join(tmpdir(),"monitor-gemini-"));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const schedule={next:now+600000,last:now-1000,failed:false,running:false,disabled:false};
  family(db=>{
    change(db,{action:"person",name:"Private Name"});
    change(db,{action:"task",question:"Private lookup",person:1,priority:"Normal",fiveHour:15,weekly:3});
    change(db,{action:"geminiSwitch",enabled:true});
    for(const year of [1870,1880]) change(db,{action:"excerpt",task:1,confirmed:true,
      source:"https://example.org/private"+year,excerpt:"Private entry from the census in "+year});
    db.prepare("UPDATE family.extractions SET state='review',input=1200,output=34,started=?,month=?,micros=? WHERE id=1")
      .run(now,new Date(now).toISOString().slice(0,7),monthlyLimit - reservation/2);
  },folder);
  const missing=readMonitor(null,schedule,folder);
  assert.equal(missing.status,null);
  assert.equal(missing.monitor.windows,null);
  assert.equal(missing.monitor.worker.tokens,1234);
  assert.equal(missing.monitor.worker.micros,monthlyLimit - reservation/2);
  assert.equal(missing.monitor.worker.pending,1);
  const live=readMonitor({...status,restricted:false},schedule,folder).monitor;
  assert.equal(live.worker.state,"Monthly limit");
  assert.equal(live.worker.tokens,1234);
  assert.equal(live.worker.limit-live.worker.micros,reservation/2);
  assert.equal(live.worker.reservation,reservation);
  assert.equal(live.counts.queued,1);
  assert.doesNotMatch(JSON.stringify(live),/private|https:/i);
});

test("live exact tokens include session counts once, survive refresh and do not round",()=>{
  const history=normalizeRows([{date:"2026-12-19",driver:"test",gemini_openclaw_tokens:412,
    gemini_worker_tokens:300,codex_tokens:50}]);
  const current={"2026-12-19":501,"2026-12-20":1784};
  const rows=mergeWorkerDays(history,current);
  assert.equal(rows[0].gemini_openclaw_tokens,613);
  assert.equal(rows[0].total,663);
  assert.equal(rows[1].total,1784);
  assert.deepEqual(mergeWorkerDays(rows,current),rows);
  assert.deepEqual(mergeWorkerDays(rows,{"2026-12-20":1100}),rows);
});

test("session and worker counts reconcile over different date ranges and weekly boundaries",()=>{
  const saved = normalizeRows([
    {date:"2026-03-31",driver:"test",gemini_openclaw_tokens:254992},
    {date:"2026-05-20",driver:"test",gemini_openclaw_tokens:115733},
    {date:"2026-12-21",driver:"test",gemini_openclaw_tokens:1784,gemini_worker_tokens:1784},
  ]);
  const rows = mergeWorkerDays(saved,{"2026-12-21":31048,"2026-12-22":12758,"2026-12-23":146179});
  assert.deepEqual(openClawSplit(rows),{sessions:370725,worker:189985,total:560710});
  assert.deepEqual(openClawSplit(getWindowRows(rows,"180")),{sessions:0,worker:189985,total:189985});
  assert.deepEqual(weeklyTotals(rows).at(-1),{week:"2026-12-21",total:189985});
  assert.equal(weeklyTotals(rows).reduce((sum,w)=>sum+w.total,0),560710);
});
test("remote worker reports the scheduler and budget hold using aggregate fields only", t=>{
  const folder=mkdtempSync(join(tmpdir(),"monitor-check-"));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  family((db,l)=>{
    change(db,{action:"person",name:"Private Name"});
    change(db,{action:"task",question:"Private question",person:1,priority:"Normal",fiveHour:12,weekly:3});
    change(db,{action:"geminiSwitch",enabled:true});
    change(db,{action:"excerpt",task:1,confirmed:true,source:"https://example.org/private",excerpt:"Private test name in 1885"});
    const schedule={next:now+600000,last:now-4000,failed:false,running:false,disabled:false};
    assert.equal(workerStats(db,l,status,now,schedule).waiting,false);
    const limited={...status,windows:{fiveHour:w,weekly:{...w,available:2}}};
    const worker=workerStats(db,l,limited,now,schedule);
    assert.equal(worker.pending,1);
    assert.equal(worker.state,"Scheduled");
    assert.equal(worker.waiting,true);
    const view=snapshot(limited,counts,false,false,now,{...worker,notes:"Private excerpt"});
    assert.equal(view.state,"On hold");
    assert.equal(view.worker.next,schedule.next);
    assert.doesNotMatch(JSON.stringify(view),/private|https:/i);
    assert.ok(Buffer.byteLength(JSON.stringify(view))<4096);
    assert.equal(workerStats(db,l,status,now,{...schedule,failed:true}).state,"Last check failed");
    assert.equal(workerStats(db,l,status,now,{...schedule,running:true}).state,"Checking queue");
    l.paused=true;
    assert.equal(workerStats(db,l,status,now,schedule).state,"Manually paused");
  },folder);
});

test("monitor exports only the explicit aggregate fields", () => {
  const privateValue = "private family data";
  const input = { ...status, reason: privateValue, windows: { fiveHour: { ...w, notes: privateValue }, weekly: w } };
  const result = snapshot(input, { ...counts, names: privateValue }, false, false, now);
  assert.deepEqual(result.counts, counts);
  assert.deepEqual(result.windows, status.windows);
  assert.equal(result.state,"On hold");
  assert.ok(!JSON.stringify(result).includes(privateValue));
});

test("missing or expired readings cannot show ready and old snapshots are marked stale", () => {
  assert.equal(snapshot(null,counts,false,false,now).state,"No reading");
  assert.equal(snapshot(status,counts,false,false,now+60001).windows,null);
  const current = snapshot(status,counts,false,false,now);
  assert.equal(current.state,"Ready");
  assert.equal(isStale(current,now+299999),false);
  assert.equal(isStale(current,now+300001),true);
  assert.equal(isStale({ ...current, windows:{...current.windows,weekly:{...w,reset:now}} },now),true);
  assert.equal(snapshot(status,counts,true,false,now).state,"Paused");
  assert.equal(snapshot(status,counts,false,true,now).state,"Occupied");
});

test("remote origins and Vercel cannot reach local APIs even with dashboard headers", () => {
  process.env.TOKEN_BURN_LOCAL_PORT = "3000";
  delete process.env.VERCEL;
  const host = "127.0.0.1:3000";
  const headers = { host, "x-token-burn": "dashboard" };
  assert.ok(allowed(new Request("http://"+host, { headers })));
  assert.equal(allowed(new Request("http://"+host, { headers: {...headers, origin:"https://example.org"} })),false);
  assert.equal(isLocalHost("example.org"),false);
  process.env.VERCEL="1";
  assert.equal(allowed(new Request("http://"+host, { headers })),false);
});
