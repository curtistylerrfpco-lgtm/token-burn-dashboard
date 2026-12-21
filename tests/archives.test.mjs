import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {change,family,workspace} from "../lib/genealogy/database.ts";
import {takeNext} from "../lib/genealogy/queue.ts";
import {claimSearch,endSearch,checkSearch} from "../lib/genealogy/archives.ts";
import {collect,parseNova} from "../scripts/public-archives.mjs";

const now=Date.UTC(2026,10,21,16);
const snap={checked:now,restricted:false,windows:{fiveHour:{used:92,reset:now+3600000},weekly:{used:98,reset:now+86400000}}};
const ns={action:"archiveSearch",archive:"ns",kind:"birth",region:"Victoria",task:1,first:"Mira",
  last:"Sample",start:1896,end:1905,confirmed:true};
const nl={...ns,archive:"nl",region:"Netherlands"};
const row=(id,date,person="Mira Sample")=>`<tr>
<td data-title="Name"><a href="/vital-statistics/birth/?ID=${id}">${person}</a></td>
<td data-title="Place"><a>Village, Victoria County</a></td>
<td data-title="Date">${date}</td></tr>`;
const index="Results 1 to 4 of 4"+row(1,"1905-01-03")+row(2,"1906")+row(3,"1899","Other Sample")+row(4,"1900","Mira Sample https://other.example");
function setup(t){
  const folder=mkdtempSync(join(tmpdir(),"archive-"));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const run=fn=>family(fn,folder);
  const save=o=>run(db=>change(db,o));
  save({action:"person",name:"Private Name"});
  save({action:"task",question:"Private question",priority:"High",person:1,fiveHour:15,weekly:3});
  save({action:"geminiSwitch",enabled:true});
  return {run,save,folder};
}

test("Nova Scotia sends only bounded public fields and filters unrelated, private and recent rows",async()=>{
  const result=await collect(ns,()=>{},async url=>{
    const u=new URL(url);
    assert.equal(u.origin,"https://archives.novascotia.ca");
    assert.equal(u.searchParams.get("eYear"),"1905");
    assert.equal(u.searchParams.get("B"),"birth");
    assert.ok(!url.includes("task"));
    return index;
  });
  assert.equal(result.candidates.length,1);
  assert.equal(result.candidates[0].source,"https://archives.novascotia.ca/vital-statistics/birth/?ID=1");
  assert.throws(()=>parseNova(ns,"Security check"));
  assert.equal(parseNova(ns,"No records found - Please try another search").found,0);
});
test("Dutch birth details use role IDs and discard off-site links, later events and wrong roles",async()=>{
  const doc={archive_code:"frl",identifier:"11111111-aaaa-bbbb-cccc-111111111111",eventplace:["Example"],
    personname:"Mira Sample",archive_org:"Sample archive",_relationtype:"Kind",_eventtype:"Geboorte",
    eventdate:{year:1899},url:"https://other.example"};
  let requests=0,checks=0;
  const result=await collect(nl,()=>checks++,async url=>{
    assert.equal(new URL(url).hostname,"api.openarchieven.nl");
    if(!requests++)return JSON.stringify({response:{number_found:3,docs:[doc,{...doc,_relationtype:"Vader"},{...doc,eventdate:{year:2000}}]}});
    return JSON.stringify({Event:{"@eid":"a",EventDate:{Year:"1899"},EventType:"Geboorte"},
      Person:[{"@pid":"person",PersonName:{PersonNameFirstName:"Mira",PersonNameLastName:"Sample"}}],
      RelationEP:[{EventKeyRef:"a",PersonKeyRef:"person",RelationType:"Kind"}]});
  });
  assert.equal(checks,2);
  assert.equal(requests,2);
  assert.match(result.candidates[0].source,/^https:\/\/www\.openarchieven\.nl\/frl:/);
  assert.match(result.candidates[0].excerpt,/Child: Mira Sample/);
});
test("only explicit historical searches, one lock, no duplicate records or automatic evidence",t=>{
  const {save,run,folder}=setup(t);
  for(const invalid of [{confirmed:false},{end:1906},{start:1800},{region:"Other"},{first:"private@a.com"},{archive:"other"}])
    assert.throws(()=>save({...ns,...invalid}));
  save(ns);
  assert.throws(()=>save(ns));
  const claim=()=>run((db,l)=>claimSearch(db,l,snap,now));
  save({action:"state",id:1,state:"held"});
  assert.equal(claim(),undefined);
  save({action:"state",id:1,state:"queued"});
  assert.throws(()=>run((db,l)=>claimSearch(db,l,snap,now+60001)));
  const {claim:id}=claim();
  assert.throws(()=>claim());
  assert.match(takeNext(snap,now,folder).reason,/running/);
  run((_,l)=>{l.paused=true});
  assert.throws(()=>run((db,l)=>checkSearch(db,l,id,snap,now)));
  run((_,l)=>{l.paused=false});
  const result=parseNova(ns,index);
  assert.equal(run((db,l)=>endSearch(db,l,id,result)),1);
  save({...ns,start:1897});
  const second=claim();
  assert.equal(run((db,l)=>endSearch(db,l,second.claim,result)),0);
  assert.equal(run(workspace).gemini.jobs.length,1);
  assert.equal(run(workspace).evidence.length,0);
  assert.equal(run(workspace).tasks[0].state,"queued");
  assert.equal(run((_,l)=>l.geminiClaim),undefined);
});
test("source failures do not loop or retain locks",t=>{
  const {run,save}=setup(t);
  save(ns);
  const job=run((db,l)=>claimSearch(db,l,snap,now));
  run((db,l)=>endSearch(db,l,job.claim));
  assert.equal(run(workspace).gemini.searches[0].state,"failed");
  assert.equal(run((db,l)=>claimSearch(db,l,snap,now)),undefined);
});
