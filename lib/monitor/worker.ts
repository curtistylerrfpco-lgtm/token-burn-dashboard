import type { DatabaseSync } from "node:sqlite";
import type { Ledger, Status } from "../budget/policy.ts";
import { monthlyLimit, reservation } from "../genealogy/gemini.ts";

const localDate=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"});
export function workerDays(db:DatabaseSync,now:number) {
  const daily:Record<string,number>={};
  const rows=db.prepare(`SELECT started, input+output AS tokens FROM family.extractions
    WHERE started>=? AND started<=? AND input IS NOT NULL AND output IS NOT NULL`).all(now-40*86400000,now);
  for (const row of rows) {
    const date=localDate.format(Number(row.started));
    daily[date]=(daily[date]??0)+Number(row.tokens);
  }
  return daily;
}

type Schedule = { last:number; next:number; running:boolean; disabled:boolean; failed:boolean };
const failures = {
  limits:"Allowance check failed", archive:"Archive request failed", provider:"OpenClaw unavailable",
  extraction:"Extraction needs review", startup:"Startup failed", unknown:"Last check failed",
};

export function workerStats(db:DatabaseSync, ledger:Ledger, status:Status|null, now:number, schedule:Schedule|null) {
  // No search terms, article text, source URLs or command output in this query.
  const month=new Date(now).toISOString().slice(0,7);
  const jobs = db.prepare(`SELECT
    count(*) FILTER (WHERE e.state='pending' AND (e.task IS NULL OR t.state='queued')) pending,
    count(*) FILTER (WHERE e.state='review') drafts, count(*) FILTER (WHERE e.state='failed') issues,
    count(*) FILTER (WHERE e.state='running') running,
    coalesce(sum(e.input+e.output) FILTER (WHERE e.month=?),0) tokens,
    coalesce(sum(e.micros) FILTER (WHERE e.month=?),0) micros
    FROM family.extractions e LEFT JOIN family.tasks t ON e.task=t.id`)
    .get(month,month) as Record<string,number>;
  const searches = db.prepare(`SELECT
    count(*) FILTER (WHERE a.state='pending' AND t.state='queued') pending,
    count(*) FILTER (WHERE a.state='complete') done,
    count(*) FILTER (WHERE a.state='failed') failed,
    count(*) FILTER (WHERE a.state='running') running
    FROM family.archive_searches a JOIN family.tasks t ON t.id=a.task`).get() as Record<string,number>;
  const check=db.prepare("SELECT checked,outcome FROM family.worker_check WHERE id=1").get();
  const last=Math.max(Number(check?.checked??0),schedule?.last??0);
  const failed = schedule?.failed || (check && check.outcome!=="ok" && Number(check.checked)>=last);
  const failure = check && Number(check.checked)>=last && Object.hasOwn(failures,String(check.outcome)) ?
    failures[check.outcome as keyof typeof failures] : failures.unknown;
  const enabled=db.prepare("SELECT enabled FROM family.gemini_settings").get()?.enabled===1;
  const state = ledger.geminiClaim ?
    !schedule?.running ? "Check worker lock" : jobs.running ? "Extracting record" : "Searching archive" :
    ledger.paused ? "Manually paused" : !enabled ? "Disabled" :
    jobs.issues ? "Review required" : schedule?.disabled ? "Scheduler disabled" :
    schedule?.running ? "Checking queue" : failed ? failure :
    !schedule ? "Schedule unavailable" : !jobs.pending && !searches.pending ? "Idle" :
    ledger.active ? "Waiting for Codex" :
    !status || status.reason && !["Weekly budget exhausted","Five-hour budget exhausted"].includes(status.reason)
      ? "Waiting for fresh limits" :
    jobs.micros+reservation>monthlyLimit ? "Monthly limit" : "Scheduled";
  const fits = status && !status.reason && !!db.prepare(`SELECT 1 FROM family.tasks
    WHERE state='queued' AND fiveHour<=? AND weekly<=? LIMIT 1`)
    .get(status.windows.fiveHour.available,status.windows.weekly.available);
  return { state, last, next:schedule?.next??0, daily:workerDays(db,now), searches:searches.pending, completed:searches.done,
    failed:searches.failed, pending:jobs.pending, drafts:jobs.drafts, tokens:jobs.tokens, micros:jobs.micros,
    limit:monthlyLimit, waiting:!!status && !status.reason && !fits &&
      !!db.prepare("SELECT 1 FROM family.tasks WHERE state='queued' LIMIT 1").get() };
}
