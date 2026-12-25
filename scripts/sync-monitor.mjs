import "./codex-path.mjs";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readLimits } from "../lib/budget/codex.ts";
import { endpoint, apikey } from "../lib/monitor/config.ts";
import { readMonitor, readSchedule } from "../lib/monitor/read.ts";
import { syncWorkspace } from "./workspace-sync.mjs";

async function sync() {
  const device = readFileSync(join(homedir(), ".token-burn-dashboard", "monitor-device.key"), "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(device)) throw Error("Invalid local device credential");
  const [limits,schedule] = await Promise.all([readLimits().catch(() => null),readSchedule()]);
  const {monitor:data} = readMonitor(limits,schedule);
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
