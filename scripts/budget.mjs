import { spawn } from "node:child_process";
import "./codex-path.mjs";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { readLimits } from "../lib/budget/codex.ts";
import { admit, checkEstimate, enableCredits, evaluate, settle } from "../lib/budget/policy.ts";
import { transact } from "../lib/budget/store.ts";
import { finishTask, recordResult, takeNext } from "../lib/genealogy/queue.ts";

const [action = "status", ...args] = process.argv.slice(2);

function execute([file, ...argv]) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, argv, { stdio: "inherit", windowsHide: true, shell: false });
    child.on("error", reject);
    child.on("close", code => resolve(code ?? 1));
  });
}

// Only the local CLI supplies an executable. Private records travel through
// stdin, never through a shell, command arguments or dashboard URLs.
function worker([file, ...argv], payload) {
  return new Promise(resolve => {
    const child = spawn(file, argv, { stdio: ["pipe", "pipe", "ignore"], windowsHide: true, shell: false });
    let output = "";
    let error = "";
    child.once("error", () => { error = "Worker could not start."; });
    child.stdin.on("error", () => { error = "Worker input failed."; });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", text => {
      if (output.length + text.length > 100000) error = "Worker response too large.";
      else if (!error) output += text;
    });
    child.on("close", code => {
      if (code !== 0) error ||= "Worker exited unsuccessfully.";
      if (!error) {
        try {
          const summary = JSON.parse(output).summary;
          if (typeof summary === "string" && summary.trim() && summary.length <= 16000)
            return resolve({ success: true, summary });
        } catch { /* Never save arbitrary output or exception text as evidence. */ }
      }
      resolve({ success: false, summary: error || "Worker did not return a valid summary." });
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

async function dispatch(command, wait) {
  for (;;) {
    const before = await readLimits().catch(() => null);
    const job = before ? takeNext(before) : { reason: "Waiting for a verified Codex Plus reading" };
    if (!job.payload) {
      console.error(job.reason);
      if (job.empty) return 0;
      if (!wait) return 75;
      await sleep(60000);
      continue;
    }
    try {
      const result = await worker(command, job.payload);
      recordResult(job.id, result.success, result.summary);
      finishTask(job.id, await readLimits());
      console.log("Task #" + job.payload.taskId + (result.success ? " completed." : " failed. See journal."));
      return result.success ? 0 : 1;
    } catch {
      throw Error("Queue locked. Verify the worker has stopped, then run pnpm budget recover --job-ended.");
    }
  }
}

async function main() {
  if (action === "pause" || action === "resume") {
    transact(ledger => { ledger.paused = action === "pause"; });
    console.log(action === "pause" ? "New jobs paused." : "Automatic checks enabled.");
    return 0;
  }
  if (action === "credits-disable") {
    transact(ledger => { if (ledger.pool) ledger.pool.enabled = false; });
    console.log("Purchased credits disabled for new jobs.");
    return 0;
  }
  if (action === "status" || action === "credits-enable") {
    const snapshot = await readLimits();
    console.log(JSON.stringify(transact(ledger => {
      if (action === "credits-enable") enableCredits(snapshot, ledger, Date.now());
      return evaluate(snapshot, ledger, Date.now());
    }), null, 2));
    return 0;
  }
  if (action === "recover" && args[0] === "--job-ended") {
    const id = transact(ledger => ledger.active?.id);
    if (!id) throw Error("No outstanding job");
    const after = await readLimits();
    if (id.startsWith("queue:")) finishTask(id, after);
    else transact(ledger => settle(ledger, id, after));
    console.log("Outstanding job reconciled.");
    return 0;
  }
  const [fiveHour, weekly, ...flags] = args.slice(0, args.indexOf("--"));
  const command = args.slice(args.indexOf("--") + 1);
  if (action === "next" && command.length && (args[0] === "--" || (args[0] === "--wait" && args[1] === "--")))
    return dispatch(command, args[0] === "--wait");
  if (action !== "run" || !args.includes("--") || !command.length || flags.some(f => f !== "--wait")) {
    throw Error("Use status | pause | resume | credits-enable | credits-disable | recover --job-ended | next [--wait] -- PROGRAM [ARGS...] | run FIVE_HOUR_POINTS WEEKLY_POINTS [--wait] -- PROGRAM [ARGS...]");
  }
  const estimate = { fiveHour: Number(fiveHour), weekly: Number(weekly) };
  checkEstimate(estimate);
  const id = randomUUID();
  for (;;) {
    const before = await readLimits().catch(() => null);
    const reason = before
      ? transact(ledger => admit(before, ledger, Date.now(), estimate, id))
      : "Waiting for a verified Codex Plus reading";
    if (!reason) break;
    console.error(reason);
    if (!flags.includes("--wait")) return 75;
    // Recheck both windows before dispatch, including in the last 30 minutes.
    await sleep(60_000);
  }
  try {
    return await execute(command);
  } finally {
    // A failed or partially completed job can still consume allowance.
    try {
      const after = await readLimits();
      transact(ledger => settle(ledger, id, after));
    } catch {
      throw Error("Job ended without reconciliation. New jobs blocked. Run budget recover --job-ended after checking the job has stopped.");
    }
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
