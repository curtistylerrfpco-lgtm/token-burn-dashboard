import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import type { Snapshot, Ledger } from "../budget/policy.ts";
import type { ArchiveSearch } from "./model.ts";
import { approve, checkGemini, geminiSummary, reservation } from "./gemini.ts";

export type Candidate = { source: string; excerpt: string };
export type Results = { candidates: Candidate[]; found: number; limited: boolean };

export function addSearch(db:DatabaseSync, input:Record<string,unknown>) {
  const { task,archive,kind,region,start,end,confirmed }=input;
  const clean = (x:unknown) => typeof x==="string" ? x.normalize("NFC").trim().replace(/ +/g," ") : "";
  const first=clean(input.first), last=clean(input.last);
  if (confirmed!==true || ![first,last].every(v=>/^[\p{L}][\p{L} '\u2019-]{1,45}$/u.test(v)) ||
      typeof task!=="number" || !db.prepare("SELECT 1 FROM family.tasks WHERE id=? AND state='queued'").get(task))
    throw Error("Choose a queued question and confirm two public historical name fields.");
  if (typeof start!=="number" || typeof end!=="number" || !Number.isInteger(start) || !Number.isInteger(end) ||
      start<1800 || end>1905 || end<start || end-start>9)
    throw Error("Search up to ten years between 1800 and 1905.");
  if (typeof region!=="string" || typeof kind!=="string" ||
      !(archive==="nl" && kind==="birth" && region==="Netherlands" ||
        archive==="ns" && ["birth","marriage","death"].includes(kind) && ["Victoria","Cape Breton"].includes(region)))
    throw Error("Unsupported public archive or record type.");
  if (!db.prepare(`INSERT OR IGNORE INTO family.archive_searches
    (task,archive,kind,first,last,region,start,end) VALUES(?,?,?,?,?,?,?,?)`)
    .run(task,archive,kind,first,last,region,start,end).changes)
    throw Error("This archive search is already on file.");
}

export function nextSearch(db:DatabaseSync) {
  return db.prepare(`SELECT a.* FROM family.archive_searches a JOIN family.tasks t ON t.id=a.task
    WHERE a.state='pending' AND t.state='queued' AND (SELECT enabled FROM family.gemini_settings)=1
    AND NOT EXISTS(SELECT 1 FROM family.extractions WHERE state IN ('failed','running'))
    AND NOT EXISTS(SELECT 1 FROM family.archive_searches WHERE state='running')
    ORDER BY a.id LIMIT 1`).get() as ArchiveSearch | undefined;
}
export function claimSearch(db:DatabaseSync,l:Ledger,snap:Snapshot,now:number) {
  checkGemini(l,snap,now);
  const search=nextSearch(db);
  if (!search) return;
  const {micros,limit}=geminiSummary(db,now);
  if (micros+reservation>limit) return;
  const claim="archive:"+randomUUID();
  l.geminiClaim=claim;
  db.prepare("UPDATE family.archive_searches SET state='running',claim=?,started=? WHERE id=?")
    .run(claim,now,search.id);
  return {search,claim};
}
export function checkSearch(db:DatabaseSync,l:Ledger,claim:string,snap:Snapshot,now:number) {
  if (l.geminiClaim!==claim || !db.prepare(`SELECT 1 FROM family.archive_searches a JOIN family.tasks t ON t.id=a.task
    WHERE a.claim=? AND a.state='running' AND t.state='queued' AND (SELECT enabled FROM family.gemini_settings)=1`).get(claim))
    throw Error("Archive search stopped");
  checkGemini({...l,geminiClaim:undefined},snap,now);
}
export function endSearch(db:DatabaseSync,l:Ledger,claim:string,results?:Results) {
  const job=db.prepare("SELECT task,archive FROM family.archive_searches WHERE claim=? AND state='running'").get(claim);
  if (!job || l.geminiClaim!==claim) throw Error("Missing archive claim");
  let added=0;
  if (results && !l.paused && db.prepare("SELECT enabled FROM family.gemini_settings").get()?.enabled===1) {
    for (const {source,excerpt} of results.candidates.slice(0,3)) {
      const permitted=job.archive==="nl" ? /^https:\/\/www\.openarchieven\.nl\/[a-z0-9]+:[\da-f-]{36}\/en$/ :
        /^https:\/\/archives\.novascotia\.ca\/vital-statistics\/(birth|marriage|death)\/\?ID=\d+$/;
      if (!permitted.test(source) || db.prepare(`SELECT 1 FROM family.extractions WHERE source=? OR excerpt=?
        UNION ALL SELECT 1 FROM family.sources WHERE instr(citation,?)>0`).get(source,excerpt,source)) continue;
      try { approve(db,Number(job.task),source,excerpt,true); added++; }
      catch (err) {
        if (!(err instanceof Error && err.message.startsWith("Use a reviewed public excerpt"))) throw err;
      }
    }
  }
  const message=results ? (results.limited ? "Limited results. Narrow the dates or name for more." :
    "Search complete. Only new, eligible index entries are queued.") : "Search interrupted or source unavailable. No automatic retry.";
  db.prepare(`UPDATE family.archive_searches SET state=?,found=?,added=?,message=? WHERE claim=?`)
    .run(results?"complete":"failed",results?.found??0,added,message,claim);
  delete l.geminiClaim;
  return added;
}
