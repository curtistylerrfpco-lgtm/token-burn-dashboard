import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { existsSync } from "node:fs";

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
