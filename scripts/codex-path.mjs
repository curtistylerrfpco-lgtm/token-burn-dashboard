import { execFileSync } from "node:child_process";
import { dirname, isAbsolute, join } from "node:path";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";

// Keep temporary work for the local server, scheduled workers and their
// children in private storage. Leave system-wide Windows settings alone.
const pointer = join(homedir(), ".token-burn-dashboard", "storage-root.txt");
if (existsSync(pointer)) {
  const root = readFileSync(pointer, "utf8").trim();
  const working = join(root, "Working");
  if (!isAbsolute(root) || !statSync(working).isDirectory()) throw Error("Private working folder unavailable");
  for (const name of ["TMPDIR", "TEMP", "TMP"]) process.env[name] = working;
}

// Normal Windows terminals may not inherit the desktop app's executable path.
if (process.platform === "win32") {
  let cli = process.env.CODEX_APP_RUNTIME_CLI_PATH;
  if (!cli || !existsSync(cli)) {
    try {
      const root = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
        "(Get-AppxPackage OpenAI.Codex | Select-Object -First 1).InstallLocation"],
        { encoding: "utf8", timeout: 5000, windowsHide: true }).trim();
      if (root) cli = join(root, "app", "resources", "codex.exe");
    } catch { /* Fall back to PATH. */ }
  }
  if (cli && existsSync(cli)) process.env.PATH = dirname(cli) + ";" + process.env.PATH;
}
