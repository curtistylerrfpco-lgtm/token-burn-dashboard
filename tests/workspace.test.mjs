import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { packWorkspace } from "../scripts/workspace-sync.mjs";
import { matchesTerms, unpackWorkspace } from "../lib/monitor/workspace.ts";

const workspace={
  people:[{id:1,name:"Sam Éxample",notes:"Sailor",internal:"excluded"}],
  tasks:[{id:4,person:1,question:"Who were the parents?",priority:"Normal",state:"queued",weekly:3,fiveHour:15,claim:"excluded"}],
  evidence:[{id:8,person:1,relative:null,details:"Register",citation:"Example parish",date:"1870",kind:"Birth",place:"Example",confidence:"Possible"}],
  journal:[{id:9,person:1,task:4,question:"Who were the parents?",summary:"Read the index",created:1234,outcome:"Note",weekly:null,fiveHour:null}],
  gemini:{draft:"excluded"},ledger:"excluded",
};

test("workspace payload for Vault has only the four read-only collections and selected columns",async()=>{
  const packed=packWorkspace(workspace);
  const {data,published}=await unpackWorkspace({published:1200,packed});
  assert.equal(published,1200);
  assert.deepEqual(Object.keys(data),["people","tasks","evidence","journal"]);
  assert.equal(data.people[0].name,"Sam Éxample");
  assert.equal(data.tasks[0].state,"queued");
  assert.equal(data.evidence[0].citation,"Example parish");
  assert.equal(data.journal[0].summary,"Read the index");
  assert.doesNotMatch(JSON.stringify(data),/excluded/);
});
test("search combines words across fields and ignores case, accents and apostrophes",()=>{
  assert.ok(matchesTerms("1870 example ONeil","Éxample","O’Neil","1870"));
  assert.equal(matchesTerms("1870 missing","Éxample","1870"),false);
});
test("rejects missing copies, invalid compressed data and unsupported versions",async()=>{
  for(const raw of [null,{published:42,packed:"bad"},
    {published:42,packed:gzipSync(JSON.stringify({version:2,...workspace})).toString("base64")}])
    await assert.rejects(unpackWorkspace(raw));
});
