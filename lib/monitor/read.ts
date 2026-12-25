import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { evaluate, type Snapshot } from "../budget/policy.ts";
import { family } from "../genealogy/database.ts";
import { snapshot, type Counts } from "./snapshot.ts";
import { workerStats } from "./worker.ts";

async function scheduleInfo(): Promise<Parameters<typeof workerStats>[4]> {
  if (process.platform !== "win32") return null;
  const script = `
    $ErrorActionPreference='Stop'
    $task=Get-ScheduledTask -TaskName 'Token Burn Gemini Excerpts'
    $info=$task | Get-ScheduledTaskInfo
    [pscustomobject]@{
      last=([DateTimeOffset]$info.LastRunTime).ToUnixTimeMilliseconds()
      next=if ($info.NextRunTime) { ([DateTimeOffset]$info.NextRunTime).ToUnixTimeMilliseconds() } else { 0 }
      running=($task.State -eq 'Running')
      disabled=($task.State -eq 'Disabled')
      failed=($info.LastTaskResult -notin 0,267009,267011)
    } | ConvertTo-Json -Compress`;
  const {stdout}=await promisify(execFile)("powershell.exe",["-NoProfile","-NonInteractive","-Command",script],
    {windowsHide:true,timeout:10000});
  return JSON.parse(stdout);
}

// Read schedule metadata only. Share one hidden lookup across local browser tabs.
let cached: { until: number; result: ReturnType<typeof scheduleInfo> } | undefined;
export function readSchedule() {
  if (!cached || cached.until <= Date.now()) {
    cached = { until: Date.now() + 120000, result: scheduleInfo().catch(() => null) };
  }
  return cached.result;
}

export function readMonitor(limits: Snapshot | null, schedule: Awaited<ReturnType<typeof scheduleInfo>>, folder?: string) {
  return family((db, ledger) => {
    const now = Date.now();
    const counts = db.prepare(`SELECT
      (SELECT count(*) FROM family.people) AS people,
      (SELECT count(*) FROM family.evidence) AS records,
      count(*) FILTER (WHERE state='queued') AS queued,
      count(*) FILTER (WHERE state='held') AS held,
      count(*) FILTER (WHERE state='running') AS running,
      count(*) FILTER (WHERE state='completed') AS completed,
      count(*) FILTER (WHERE state='failed') AS failed FROM family.tasks`).get() as Counts;
    const status = limits ? evaluate(limits, ledger, now) : null;
    const monitor = snapshot(status, counts, ledger.paused, !!(ledger.active || ledger.geminiClaim), now,
      workerStats(db,ledger,status,now,schedule));
    return { status, monitor };
  }, folder);
}
