import "./codex-path.mjs";
import {readLimits} from "../lib/budget/codex.ts";
import {family} from "../lib/genealogy/database.ts";
import {approve,finish,geminiSummary,nextExtraction,recheck,reserve,sample} from "../lib/genealogy/gemini.ts";
import {loadProvider} from "./gemini-provider.mjs";
import {nextSearch,claimSearch,checkSearch,endSearch} from "../lib/genealogy/archives.ts";
import {collect} from "./public-archives.mjs";
import {setTimeout as delay} from "node:timers/promises";

let phase="startup";
async function freshLimits() {
  phase="limits";
  // Only retry the read-only allowance query, never a search or a paid request.
  try { return await readLimits(); }
  catch { await delay(1500); return await readLimits(); }
}

async function search() {
  const before=await freshLimits();
  const job=family((db,l)=>claimSearch(db,l,before,Date.now()));
  if (!job) return false;
  const authorize=()=>family((db,l)=>checkSearch(db,l,job.claim,before,Date.now()));
  let results;
  try {
    phase="archive";
    const records=await collect(job.search,authorize);
    authorize();
    results=records;
  } finally {
    family((db,l)=>endSearch(db,l,job.claim,results));
  }
  return true;
}

async function tick() {
  const ready=()=>family((db,l)=>!l.paused && !l.active && !l.geminiClaim &&
    (nextExtraction(db) ? "extract" : nextSearch(db) ? "search" : false));
  const mode=ready();
  if (!mode) return "Idle";
  if (mode==="search" && (!await search() || ready()!=="extract")) return "No eligible extraction";
  phase="provider";
  const send=await loadProvider();
  const before=await freshLimits();
  const job=family((db,l)=>reserve(db,l,before,Date.now()));
  if (!job) return "Idle";
  let reply;
  try {
    // Do not send if a pause or source hold intervened.
    family((db,l)=>recheck(db,l,before,Date.now(),job.claim));
    phase="extraction";
    reply=await send(job.excerpt);
  } finally {
    const state=family((db,l)=>finish(db,l,job.claim,reply));
    if (state==="failed") throw Error("Review required");
  }
  return "Completed #"+job.id;
}

async function main(action) {
  switch (action) {
    case "status": return family((db,l)=>{
      const {jobs,searches,...summary}=geminiSummary(db);
      return {...summary, paused:l.paused, active:!!l.geminiClaim,
        searches:Object.fromEntries(["pending","running","failed","complete","cancelled"].map(
          state=>[state,searches.filter(s=>s.state===state).length])),
        counts:Object.fromEntries(["pending","running","failed","review","reviewed","cancelled"].map(
          state=>[state,jobs.filter(j=>j.state===state).length]))};
    });
    case "enable": case "disable":
      family(db=>db.prepare("UPDATE family.gemini_settings SET enabled=?").run(Number(action==="enable")));
      return action==="enable"?"Enabled":"Disabled";
    case "sample":
      return family(db=>approve(db,null,"Fictional test",sample,true));
    case "tick": {
      let ok=false;
      try {
        const result=await tick();
        ok=true;
        return result;
      } finally {
        family(db=>db.prepare("INSERT OR REPLACE INTO family.worker_check VALUES(1,?,?)")
          .run(Date.now(),ok?"ok":phase));
      }
    }
    case "recover":
      return family((db,l)=>{
        const claim=l.geminiClaim;
        if (claim?.startsWith("archive:") && db.prepare("SELECT 1 FROM family.archive_searches WHERE claim=? AND started<?")
          .get(claim,Date.now()-10*60_000)) {
          endSearch(db,l,claim);
          return "Archive claim closed without a retry";
        }
        if (!claim || !db.prepare("SELECT 1 FROM family.extractions WHERE claim=? AND started<?")
          .get(claim,Date.now()-10*60_000)) throw Error("No interrupted job");
        return finish(db,l,claim);
      });
    default: throw Error("Unknown command");
  }
}

try { console.log(await main(process.argv[2] || "status")); }
catch (error) {
  // Never echo provider errors, private content or credentials to task logs.
  const known=["Monthly Gemini ceiling","Manually paused","Waiting for fresh limits",
    "Waiting for the next UTC month","One job is running or awaiting reconciliation",
    "Review required","No interrupted job","That excerpt was already submitted."];
  console.error(known.includes(error.message) ? error.message : "Gemini unavailable. Check local settings and usage.");
  process.exitCode=1;
}
