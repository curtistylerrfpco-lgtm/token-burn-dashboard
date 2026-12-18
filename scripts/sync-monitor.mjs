import "./codex-path.mjs";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readLimits } from "../lib/budget/codex.ts";
import { evaluate } from "../lib/budget/policy.ts";
import { family } from "../lib/genealogy/database.ts";
import { endpoint, apikey } from "../lib/monitor/config.ts";
import { snapshot } from "../lib/monitor/snapshot.ts";

async function sync() {
  const device = readFileSync(join(homedir(), ".token-burn-dashboard", "monitor-device.key"), "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(device)) throw Error("Invalid local device credential");
  const limits = await readLimits().catch(() => null);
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
    return snapshot(limits ? evaluate(limits, ledger, now) : null, counts, ledger.paused, !!ledger.active, now);
  });
  const response = await fetch(endpoint + "/rest/v1/token_burn_monitor?singleton=eq.true&select=singleton", {
    method: "PATCH", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { apikey, "x-monitor-device": device, Prefer: "return=representation", "Content-Type": "application/json" },
    body: JSON.stringify({ snapshot: data }),
  });
  if (!response.ok || (await response.json())[0]?.singleton !== true)
    throw Error("Upload refused (" + response.status + ")");
  console.log("Monitor synced at " + new Date(data.synced).toISOString() + (data.windows ? "" : " without an allowance reading"));
}
sync().catch(error => {
  console.error(error.message.startsWith("Upload refused") ? error.message : "Monitor sync failed. Check device setup and connectivity.");
  process.exitCode = 1;
});
