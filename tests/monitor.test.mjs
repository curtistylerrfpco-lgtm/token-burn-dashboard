import test from "node:test";
import assert from "node:assert/strict";
import { snapshot, isStale } from "../lib/monitor/snapshot.ts";
import { allowed, isLocalHost } from "../lib/local-access.ts";

const now = Date.now();
const counts = { people: 1, records: 2, queued: 3, held: 1, running: 0, completed: 0, failed: 0 };
const w = { used: 8, charged: 1, reset: now+600000, available: 59, recovery: false };
const status = { checked: now, windows: { fiveHour: w, weekly: w }, reason: "" };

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
