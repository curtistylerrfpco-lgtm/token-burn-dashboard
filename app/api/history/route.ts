import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { allowed, headers, hidden, unavailable } from "../../../lib/local-access";
import { normalizeRows, type RawBurnRow } from "../../../lib/burn-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function collect() {
  const bundled = join(homedir(), ".cache", "codex-runtimes", "codex-primary-runtime", "dependencies", "python", "python.exe");
  const python = existsSync(bundled) ? bundled : process.platform === "win32" ? "python.exe" : "python3";
  const { stdout } = await promisify(execFile)(python, ["scripts/refresh-dashboard.py", "--local-json"],
    { windowsHide: true, timeout: 45_000, maxBuffer: 8 * 1024 * 1024 });
  const result: { rows: RawBurnRow[]; updated: string } = JSON.parse(stdout);
  if (!result.rows.length || !Number.isFinite(Date.parse(result.updated))) throw Error("History unavailable");
  return { rows: normalizeRows(result.rows), updated: result.updated };
}

let pending: ReturnType<typeof collect> | undefined;
let cached: Awaited<ReturnType<typeof collect>> | undefined;

export async function GET(request: Request) {
  if (!allowed(request)) return hidden();
  try {
    // Share a single read across tabs. The faster allowance poll merges worker increments.
    if (!cached || Date.now() - Date.parse(cached.updated) >= 14 * 60_000) {
      pending ??= collect().finally(() => { pending = undefined; });
      cached = await pending;
    }
    return Response.json(cached, { headers });
  } catch {
    return unavailable();
  }
}
