import "./codex-path.mjs";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readLimits } from "../lib/budget/codex.ts";
import { evaluate } from "../lib/budget/policy.ts";
import { family } from "../lib/genealogy/database.ts";
import { endpoint, apikey } from "../lib/monitor/config.ts";
import { snapshot } from "../lib/monitor/snapshot.ts";
import { workerStats } from "../lib/monitor/worker.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { syncWorkspace } from "./workspace-sync.mjs";

async function scheduleInfo() {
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

async function sync() {
  const device = readFileSync(join(homedir(), ".token-burn-dashboard", "monitor-device.key"), "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(device)) throw Error("Invalid local device credential");
  const [limits,schedule] = await Promise.all([readLimits().catch(() => null),scheduleInfo().catch(() => null)]);
  const data = family((db, ledger) => {
    const now = Date.now();
    const counts = db.prepare(`SELECT
      (SELECT count(*) FROM family.people) AS people,
      (SELECT count(*) FROM family.evidence) AS records,
      count(*) FILTER (WHERE state='queued') AS queued,
      count(*) FILTER (WHERE state='held') AS held,
      count(*) FILTER (WHERE state='running') AS running,
      count(*) FILTER (WHERE state='completed') AS completed,
      count(*) FILTER (WHERE state='failed') AS failed FROM family.tasks`).get();
    const status = limits ? evaluate(limits, ledger, now) : null;
    return snapshot(status, counts, ledger.paused, !!(ledger.active || ledger.geminiClaim), now,
      workerStats(db,ledger,status,now,schedule));
  });
  const response = await fetch(endpoint + "/rest/v1/token_burn_monitor?singleton=eq.true&select=singleton", {
    method: "PATCH", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { apikey, "x-monitor-device": device, Prefer: "return=representation", "Content-Type": "application/json" },
    body: JSON.stringify({ snapshot: data }),
  });
  if (!response.ok || (await response.json())[0]?.singleton !== true)
    throw Error("Upload refused (" + response.status + ")");
  console.log("Monitor synced at " + new Date(data.synced).toISOString() + (data.windows ? "" : " without an allowance reading"));
  await syncWorkspace(device);
}
sync().catch(error => {
  console.error(error.message.startsWith("Upload refused") ? error.message : "Monitor sync failed. Check device setup and connectivity.");
  process.exitCode = 1;
});
